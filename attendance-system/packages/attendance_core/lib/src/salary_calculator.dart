/// Monthly payroll calculation — the single source of truth for salary
/// rules. Both the Admin app (payroll preview + saving salary records) and
/// the unit tests call [calculateMonthlyPayroll]; nothing else may recompute
/// salaries.
///
/// ## Documented rules (change only here, and update the tests)
///
/// Caller supplies one [PayrollDayInput] for *every* calendar day of the
/// month (worked, off, holiday, leave, or absent).
///
/// Base payable
/// * monthly — the fixed monthly salary.
///   Daily rate used for deductions = monthlySalary / calendarDaysInMonth.
/// * daily — dailyWage × payableDays. Payable days = worked days + paid /
///   half-paid leave days + holidays/weekly-offs **only if worked**
///   (an unworked weekly-off/holiday is unpaid on daily wage).
/// * hourly — hourlyWage × paidMinutes/60. Paid minutes = worked minutes +
///   scheduled shift minutes credited for paid (or half, at 50%) leave days.
///
/// Absent deduction
/// * monthly — one daily rate per absent *working* day (weekly-offs,
///   holidays and approved leave are never absent).
/// * daily/hourly — no separate absent line (the day is simply unpaid);
///   the report still counts absent days.
///
/// Leave deduction (approved leave only) follows the per-employee
/// `leaveDeductionRule`: `paid` = no deduction, `unpaid` = one daily rate
/// (monthly) / simply unpaid (daily, hourly), `half` = 50% of a daily rate
/// (monthly) or half a day's wage / half scheduled hours (daily/hourly).
/// Leave on a weekly-off/holiday is never deducted.
///
/// Late / early-departure deductions use the per-employee configurable
/// policy (see [DeductionPolicy]). Worked holidays/weekly-offs still incur
/// late/early deductions like any worked day.
///
/// Overtime (only when `enableOvertime`): overtimeMinutes × hourlyRate ×
/// multiplier (default 1.5). For hourly employees those minutes are paid
/// through this line only (not also as straight time). HourlyRate is derived
/// from the salary
/// type (monthly: monthlySalary / scheduledMonthlyHours; daily:
/// dailyWage / scheduledShiftHours; hourly: hourlyWage). Scheduled hours
/// use the employee's shift length × scheduled working days in the month.
///
/// Final = base − absent − leave − late − early + overtime + adjustments,
/// floored at 0. Money is rounded to 2 decimals.
library;

import 'attendance_calculator.dart';

enum SalaryType {
  monthly,
  daily,
  hourly;

  static SalaryType fromValue(String? v) => switch (v) {
        'daily' => SalaryType.daily,
        'hourly' => SalaryType.hourly,
        _ => SalaryType.monthly,
      };

  String get value => name;
}

enum DeductionPolicy {
  /// No deduction.
  none,

  /// Flat amount if late / early at all.
  fixed,

  /// penaltyAmount × minutes.
  perMinute,

  /// penaltyAmount × minutes × 2 (explicit opt-in, never automatic).
  doublePerMinute,

  /// penaltyAmount × ceil(minutes / 60).

  perHour;

  static DeductionPolicy fromValue(String? v) => switch (v) {
        'fixed' => DeductionPolicy.fixed,
        'per_minute' => DeductionPolicy.perMinute,
        'double_per_minute' => DeductionPolicy.doublePerMinute,
        'per_hour' => DeductionPolicy.perHour,
        _ => DeductionPolicy.none,
      };

  String get dbValue => switch (this) {
        DeductionPolicy.none => 'none',
        DeductionPolicy.fixed => 'fixed',
        DeductionPolicy.perMinute => 'per_minute',
        DeductionPolicy.doublePerMinute => 'double_per_minute',
        DeductionPolicy.perHour => 'per_hour',
      };
}

enum LeaveDeductionRule {
  paid,
  unpaid,
  half;

  static LeaveDeductionRule fromValue(String? v) => switch (v) {
        'paid' => LeaveDeductionRule.paid,
        'half' => LeaveDeductionRule.half,
        _ => LeaveDeductionRule.unpaid,
      };

  String get dbValue => name;

  /// Fraction of a day's pay notionally *lost* under this rule.
  double get lostFraction => switch (this) {
        LeaveDeductionRule.paid => 0,
        LeaveDeductionRule.half => 0.5,
        LeaveDeductionRule.unpaid => 1,
      };
}

/// Money deduction for [minutes] under [policy] with [penaltyAmount].
///
/// Example from the specification: 20 minutes late, Rs. 2/minute, double
/// policy → 20 × 2 × 2 = Rs. 80.
double deductionFor(DeductionPolicy policy, double penaltyAmount, int minutes) {
  if (minutes <= 0 || penaltyAmount <= 0) return 0;
  return switch (policy) {
    DeductionPolicy.none => 0,
    DeductionPolicy.fixed => penaltyAmount,
    DeductionPolicy.perMinute => penaltyAmount * minutes,
    DeductionPolicy.doublePerMinute => penaltyAmount * minutes * 2,
    DeductionPolicy.perHour =>
      penaltyAmount * (minutes / 60).ceil(),
  };
}

class SalarySettingsInput {
  final SalaryType salaryType;
  final double monthlySalary;
  final double dailyWage;
  final double hourlyWage;
  final DeductionPolicy latePolicy;
  final double latePenaltyAmount;
  final DeductionPolicy earlyDeparturePolicy;
  final double earlyDeparturePenaltyAmount;
  final LeaveDeductionRule leaveRule;
  final bool enableOvertime;
  final double overtimeMultiplier;

  const SalarySettingsInput({
    required this.salaryType,
    this.monthlySalary = 0,
    this.dailyWage = 0,
    this.hourlyWage = 0,
    this.latePolicy = DeductionPolicy.none,
    this.latePenaltyAmount = 0,
    this.earlyDeparturePolicy = DeductionPolicy.none,
    this.earlyDeparturePenaltyAmount = 0,
    this.leaveRule = LeaveDeductionRule.unpaid,
    this.enableOvertime = false,
    this.overtimeMultiplier = 1.5,
  });
}

/// One calendar day's payroll inputs. [leave] is null when the employee was
/// not on approved leave that day; otherwise the configured rule applies.
class PayrollDayInput {
  final DayComputation computation;
  final LeaveDeductionRule? leave;

  const PayrollDayInput({required this.computation, this.leave});
}

class MonthlyPayrollResult {
  final double basePayable;
  final double absentDeduction;
  final double leaveDeduction;
  final double lateDeduction;
  final double earlyDepartureDeduction;
  final double overtimePay;
  final double otherAdjustments;
  final double finalSalary;
  final int presentDays;
  final int absentDays;
  final int leaveDays;
  final int holidayDays;
  final int weeklyOffDays;
  final int lateDays;
  final int earlyDepartureDays;
  final int totalLateMinutes;
  final int totalEarlyDepartureMinutes;
  final int totalWorkingMinutes;
  final int totalOvertimeMinutes;

  const MonthlyPayrollResult({
    required this.basePayable,
    required this.absentDeduction,
    required this.leaveDeduction,
    required this.lateDeduction,
    required this.earlyDepartureDeduction,
    required this.overtimePay,
    required this.otherAdjustments,
    required this.finalSalary,
    required this.presentDays,
    required this.absentDays,
    required this.leaveDays,
    required this.holidayDays,
    required this.weeklyOffDays,
    required this.lateDays,
    required this.earlyDepartureDays,
    required this.totalLateMinutes,
    required this.totalEarlyDepartureMinutes,
    required this.totalWorkingMinutes,
    required this.totalOvertimeMinutes,
  });

  Map<String, dynamic> toDetailsJson() => {
        'base_payable': basePayable,
        'absent_deduction': absentDeduction,
        'leave_deduction': leaveDeduction,
        'late_deduction': lateDeduction,
        'early_departure_deduction': earlyDepartureDeduction,
        'overtime_pay': overtimePay,
        'other_adjustments': otherAdjustments,
        'final_salary': finalSalary,
        'present_days': presentDays,
        'absent_days': absentDays,
        'leave_days': leaveDays,
        'holiday_days': holidayDays,
        'weekly_off_days': weeklyOffDays,
        'late_days': lateDays,
        'early_departure_days': earlyDepartureDays,
        'total_late_minutes': totalLateMinutes,
        'total_early_departure_minutes': totalEarlyDepartureMinutes,
        'total_working_minutes': totalWorkingMinutes,
        'total_overtime_minutes': totalOvertimeMinutes,
      };
}

double _round2(double v) => (v * 100).round() / 100;

/// Computes monthly payroll. [days] must contain every calendar day of the
/// month (the Admin app builds it that way). [shift] is needed to credit
/// paid leave / overtime for daily & hourly employees.
MonthlyPayrollResult calculateMonthlyPayroll({
  required int calendarDaysInMonth,
  required SalarySettingsInput settings,
  required ShiftInput shift,
  required List<PayrollDayInput> days,
  double otherAdjustments = 0,
}) {
  if (calendarDaysInMonth <= 0) {
    throw ArgumentError('calendarDaysInMonth must be positive');
  }
  final shiftMinutes = shift.endMinutes - shift.startMinutes;
  final scheduledShiftHours = shiftMinutes > 0 ? shiftMinutes / 60 : 0.0;

  var scheduledWorkingDays = 0;
  for (final d in days) {
    if (!d.computation.isHoliday && !d.computation.isWeeklyOff) {
      scheduledWorkingDays++;
    }
  }

  final dailyRateMonthly =
      settings.salaryType == SalaryType.monthly && calendarDaysInMonth > 0
          ? settings.monthlySalary / calendarDaysInMonth
          : 0.0;

  final double overtimeHourlyRate = switch (settings.salaryType) {
    SalaryType.hourly => settings.hourlyWage,
    SalaryType.daily => scheduledShiftHours > 0
        ? settings.dailyWage / scheduledShiftHours
        : 0,
    SalaryType.monthly => (scheduledWorkingDays > 0 &&
            scheduledShiftHours > 0)
        ? settings.monthlySalary /
            (scheduledWorkingDays * scheduledShiftHours)
        : 0,
  };

  var payableDailyDays = 0.0; // for daily wage
  var paidMinutes = 0.0; // for hourly wage
  var absentDeduction = 0.0;
  var leaveDeduction = 0.0;
  var lateDeduction = 0.0;
  var earlyDeduction = 0.0;
  var overtimePayRaw = 0.0;

  var presentDays = 0;
  var absentDays = 0;
  var leaveDays = 0;
  var holidayDays = 0;
  var weeklyOffDays = 0;
  var lateDays = 0;
  var earlyDays = 0;
  var totalLate = 0;
  var totalEarly = 0;
  var totalWorking = 0;
  var totalOvertime = 0;

  for (final day in days) {
    final c = day.computation;
    if (c.isHoliday && !c.worked) {
      holidayDays++;
    }
    if (c.isWeeklyOff && !c.worked) {
      weeklyOffDays++;
    }

    // Approved leave on a working day (leave never applies on off days;
    // if it does, it costs nothing).
    final onLeaveWorkingDay =
        day.leave != null && !c.isHoliday && !c.isWeeklyOff && !c.worked;
    if (onLeaveWorkingDay) {
      leaveDays++;
      final lost = day.leave!.lostFraction;
      final paidFraction = 1 - lost;
      switch (settings.salaryType) {
        case SalaryType.monthly:
          leaveDeduction += dailyRateMonthly * lost;
        case SalaryType.daily:
          payableDailyDays += paidFraction;
          // No separate leave line: unpaid leave is simply not payable.
          // For transparency we still record the lost amount.
          leaveDeduction += settings.dailyWage * lost;
        case SalaryType.hourly:
          paidMinutes += shiftMinutes * paidFraction;
          leaveDeduction += settings.hourlyWage *
              (shiftMinutes / 60) *
              lost;
      }
      continue;
    }

    if (!c.worked) {
      if (c.isHoliday || c.isWeeklyOff) {
        continue; // never an absence, never deducted
      }
      absentDays++;
      if (settings.salaryType == SalaryType.monthly) {
        absentDeduction += dailyRateMonthly;
      }
      continue;
    }

    // Worked day.
    presentDays++;
    totalWorking += c.workingMinutes;
    totalLate += c.lateMinutes;
    totalEarly += c.earlyDepartureMinutes;
    totalOvertime += c.overtimeMinutes;
    if (c.lateMinutes > 0) lateDays++;
    if (c.earlyDepartureMinutes > 0) earlyDays++;

    payableDailyDays += 1;
    // Hourly: overtime minutes are paid via the overtime line (at the
    // multiplier rate) instead of straight time, to avoid double-paying.
    // When overtime is disabled they remain straight-time paid minutes.
    paidMinutes += c.workingMinutes -
        (settings.enableOvertime && settings.salaryType == SalaryType.hourly
            ? c.overtimeMinutes
            : 0);

    lateDeduction += deductionFor(
        settings.latePolicy, settings.latePenaltyAmount, c.lateMinutes);
    earlyDeduction += deductionFor(settings.earlyDeparturePolicy,
        settings.earlyDeparturePenaltyAmount, c.earlyDepartureMinutes);

    if (settings.enableOvertime && c.overtimeMinutes > 0) {
      overtimePayRaw += (c.overtimeMinutes / 60) *
          overtimeHourlyRate *
          settings.overtimeMultiplier;
    }
  }

  final double basePayable = switch (settings.salaryType) {
    SalaryType.monthly => settings.monthlySalary,
    SalaryType.daily => settings.dailyWage * payableDailyDays,
    SalaryType.hourly => settings.hourlyWage * (paidMinutes / 60),
  };

  // For daily/hourly the "leave deduction" is informational (already
  // excluded from base payable); only monthly leave reduces the final.
  final effectiveLeaveDeduction =
      settings.salaryType == SalaryType.monthly ? leaveDeduction : 0.0;
  final effectiveAbsentDeduction =
      settings.salaryType == SalaryType.monthly ? absentDeduction : 0.0;

  var finalSalary = basePayable -
      effectiveAbsentDeduction -
      effectiveLeaveDeduction -
      lateDeduction -
      earlyDeduction +
      overtimePayRaw +
      otherAdjustments;
  if (finalSalary < 0) finalSalary = 0;

  return MonthlyPayrollResult(
    basePayable: _round2(basePayable),
    absentDeduction: _round2(effectiveAbsentDeduction),
    leaveDeduction: _round2(
        settings.salaryType == SalaryType.monthly
            ? effectiveLeaveDeduction
            : leaveDeduction),
    lateDeduction: _round2(lateDeduction),
    earlyDepartureDeduction: _round2(earlyDeduction),
    overtimePay: _round2(overtimePayRaw),
    otherAdjustments: _round2(otherAdjustments),
    finalSalary: _round2(finalSalary),
    presentDays: presentDays,
    absentDays: absentDays,
    leaveDays: leaveDays,
    holidayDays: holidayDays,
    weeklyOffDays: weeklyOffDays,
    lateDays: lateDays,
    earlyDepartureDays: earlyDays,
    totalLateMinutes: totalLate,
    totalEarlyDepartureMinutes: totalEarly,
    totalWorkingMinutes: totalWorking,
    totalOvertimeMinutes: totalOvertime,
  );
}
