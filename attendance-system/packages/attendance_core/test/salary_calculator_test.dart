import 'package:attendance_core/attendance_core.dart';
import 'package:test/test.dart';

/// Builds a full month of [PayrollDayInput]s for Jan 2026 (31 days,
/// Jan 1 2026 = Thursday). Sundays are weekly-off. [worked] maps day-of-month
/// to (inHour, inMin, outHour, outMin); [holidays] are day-of-month numbers;
/// [leaveDays] are day-of-month numbers with approved leave.
List<PayrollDayInput> jan2026({
  required Map<int, (int, int, int, int)> worked,
  Set<int> holidays = const {},
  Set<int> leaveDays = const {},
  LeaveDeductionRule leaveRule = LeaveDeductionRule.unpaid,
  Set<int> weeklyOffDows = const {0},
}) {
  final shift = ShiftInput(
    startMinutes: 9 * 60,
    endMinutes: 18 * 60,
    weeklyOffDays: weeklyOffDows,
  );
  final out = <PayrollDayInput>[];
  for (var d = 1; d <= 31; d++) {
    final date = DateTime(2026, 1, d);
    final w = worked[d];
    final c = computeDay(
      date: date,
      shift: shift,
      isHoliday: holidays.contains(d),
      timeIn: w == null ? null : DateTime(2026, 1, d, w.$1, w.$2),
      timeOut: w == null ? null : DateTime(2026, 1, d, w.$3, w.$4),
    );
    out.add(PayrollDayInput(
      computation: c,
      leave: leaveDays.contains(d) ? leaveRule : null,
    ));
  }
  return out;
}

const shift96 = ShiftInput(startMinutes: 9 * 60, endMinutes: 18 * 60);

void main() {
  group('monthly salary', () {
    // January 2026 Sundays: 4, 11, 18, 25 (weekly off).
    // Worked: all non-Sundays except day 15 (absent) and day 16 (leave).
    Map<int, (int, int, int, int)> allWorkingDays() {
      final m = <int, (int, int, int, int)>{};
      for (var d = 1; d <= 31; d++) {
        if (DateTime(2026, 1, d).weekday == 7) continue; // Sunday
        if (d == 15 || d == 16) continue;
        m[d] = (9, 0, 18, 0);
      }
      return m;
    }

    test('absent day deducts monthly/31; weekly-off and leave rules apply',
        () {
      final days = jan2026(
        worked: allWorkingDays(),
        leaveDays: {16},
        leaveRule: LeaveDeductionRule.unpaid,
      );
      const settings = SalarySettingsInput(
        salaryType: SalaryType.monthly,
        monthlySalary: 31000,
      );
      final r = calculateMonthlyPayroll(
        calendarDaysInMonth: 31,
        settings: settings,
        shift: shift96,
        days: days,
      );
      // daily rate = 1000. 1 absent (day15) + 1 unpaid leave (day16).
      expect(r.absentDays, 1);
      expect(r.leaveDays, 1);
      expect(r.absentDeduction, 1000);
      expect(r.leaveDeduction, 1000);
      expect(r.finalSalary, 29000);
    });

    test('holiday is not absent and not deducted', () {
      final worked = allWorkingDays();
      worked.remove(15);
      worked.remove(16);
      final days = jan2026(
        worked: worked,
        holidays: {15}, // day 15 is a holiday instead of an absence
        leaveDays: {16},
        leaveRule: LeaveDeductionRule.paid,
      );
      const settings = SalarySettingsInput(
        salaryType: SalaryType.monthly,
        monthlySalary: 31000,
      );
      final r = calculateMonthlyPayroll(
        calendarDaysInMonth: 31,
        settings: settings,
        shift: shift96,
        days: days,
      );
      expect(r.absentDays, 0);
      expect(r.holidayDays, 1);
      expect(r.leaveDeduction, 0); // paid leave
      expect(r.finalSalary, 31000);
    });

    test('double per-minute late deduction (spec example)', () {
      final worked = allWorkingDays();
      worked[2] = (9, 20, 18, 0); // 20 min late, no grace configured
      final days = jan2026(worked: worked, leaveDays: {16});
      const settings = SalarySettingsInput(
        salaryType: SalaryType.monthly,
        monthlySalary: 31000,
        latePolicy: DeductionPolicy.doublePerMinute,
        latePenaltyAmount: 2,
      );
      final r = calculateMonthlyPayroll(
        calendarDaysInMonth: 31,
        settings: settings,
        shift: shift96,
        days: days,
      );
      expect(r.totalLateMinutes, 20);
      expect(r.lateDeduction, 80);
    });

    test('half-paid leave deducts half a daily rate (monthly)', () {
      final days = jan2026(
        worked: allWorkingDays(),
        leaveDays: {16},
        leaveRule: LeaveDeductionRule.half,
      );
      const settings = SalarySettingsInput(
        salaryType: SalaryType.monthly,
        monthlySalary: 31000,
      );
      final r = calculateMonthlyPayroll(
        calendarDaysInMonth: 31,
        settings: settings,
        shift: shift96,
        days: days,
      );
      expect(r.leaveDeduction, 500);
    });
  });

  group('daily wage', () {
    test('payable only for worked days (+paid leave); absent is unpaid', () {
      final worked = <int, (int, int, int, int)>{};
      for (var d = 1; d <= 5; d++) {
        worked[d] = (9, 0, 18, 0);
      }
      // Jan 1-5 2026 = Thu..Mon — all working days (no Sunday).
      final days = jan2026(worked: worked); // rest absent
      const settings = SalarySettingsInput(
        salaryType: SalaryType.daily,
        dailyWage: 2000,
      );
      final r = calculateMonthlyPayroll(
        calendarDaysInMonth: 31,
        settings: settings,
        shift: shift96,
        days: days,
      );
      expect(r.presentDays, 5);
      expect(r.basePayable, 10000);
      expect(r.absentDeduction, 0); // unpaid, not double-deducted
      expect(r.finalSalary, 10000);
    });
  });

  group('hourly wage + overtime', () {
    test('hourly pay from working minutes; overtime at 1.5x when enabled', () {
      final days = jan2026(worked: {
        1: (9, 0, 18, 0), // 9h
        2: (9, 0, 20, 0), // 11h incl. 2h overtime
      });
      const settings = SalarySettingsInput(
        salaryType: SalaryType.hourly,
        hourlyWage: 500,
        enableOvertime: true,
        overtimeMultiplier: 1.5,
      );
      final r = calculateMonthlyPayroll(
        calendarDaysInMonth: 31,
        settings: settings,
        shift: shift96,
        days: days,
      );
      expect(r.totalWorkingMinutes, 20 * 60);
      expect(r.totalOvertimeMinutes, 120);
      // Straight time excludes the 2 OT hours: 18h × 500 = 9000.
      expect(r.basePayable, 9000);
      expect(r.overtimePay, 1500); // 2h × 500 × 1.5 (paid via OT line)
      expect(r.finalSalary, 10500);
    });
  });
}
