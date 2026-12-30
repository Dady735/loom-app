import 'package:attendance_core/attendance_core.dart';
import 'package:test/test.dart';

void main() {
  group('computeDay', () {
    // 09:00–18:00 shift, 15 min grace. 2026-01-05 is a Monday.
    const shift = ShiftInput(
      startMinutes: 9 * 60,
      endMinutes: 18 * 60,
      graceMinutes: 15,
    );
    final monday = DateTime(2026, 1, 5);
    DateTime at(int h, int m) => DateTime(2026, 1, 5, h, m);

    test('on-time day: present, no late, correct working minutes', () {
      final r = computeDay(
          date: monday, shift: shift, isHoliday: false,
          timeIn: at(9, 0), timeOut: at(18, 0));
      expect(r.status, 'present');
      expect(r.lateMinutes, 0);
      expect(r.earlyDepartureMinutes, 0);
      expect(r.workingMinutes, 540);
    });

    test('within grace period is not late', () {
      final r = computeDay(
          date: monday, shift: shift, isHoliday: false,
          timeIn: at(9, 15), timeOut: at(18, 0));
      expect(r.lateMinutes, 0);
      expect(r.status, 'present');
    });

    test('20 minutes beyond grace is late by 20', () {
      final r = computeDay(
          date: monday, shift: shift, isHoliday: false,
          timeIn: at(9, 35), timeOut: at(18, 0));
      expect(r.lateMinutes, 20);
      expect(r.status, 'late');
    });

    test('early departure and overtime are computed', () {
      final early = computeDay(
          date: monday, shift: shift, isHoliday: false,
          timeIn: at(9, 0), timeOut: at(17, 0));
      expect(early.earlyDepartureMinutes, 60);
      expect(early.overtimeMinutes, 0);

      final over = computeDay(
          date: monday, shift: shift, isHoliday: false,
          timeIn: at(9, 0), timeOut: at(19, 30));
      expect(over.overtimeMinutes, 90);
      expect(over.workingMinutes, 630);
    });

    test('time-in without time-out is incomplete', () {
      final r = computeDay(
          date: monday, shift: shift, isHoliday: false, timeIn: at(9, 0));
      expect(r.status, 'incomplete');
      expect(r.workingMinutes, 0);
    });

    test('absent on a working day', () {
      final r = computeDay(date: monday, shift: shift, isHoliday: false);
      expect(r.status, 'absent');
    });

    test('holiday is never absent', () {
      final r = computeDay(date: monday, shift: shift, isHoliday: true);
      expect(r.status, 'holiday');
    });

    test('weekly off (Sunday=0) is never absent; working it is flagged', () {
      const sunOff = ShiftInput(
        startMinutes: 9 * 60,
        endMinutes: 18 * 60,
        weeklyOffDays: {0},
      );
      final sunday = DateTime(2026, 1, 4); // Sunday
      final off = computeDay(date: sunday, shift: sunOff, isHoliday: false);
      expect(off.isWeeklyOff, isTrue);
      expect(off.status, 'weekly_off');

      final worked = computeDay(
          date: sunday,
          shift: sunOff,
          isHoliday: false,
          timeIn: DateTime(2026, 1, 4, 9, 0),
          timeOut: DateTime(2026, 1, 4, 18, 0));
      expect(worked.worked, isTrue);
      expect(worked.isWeeklyOff, isTrue);
      expect(worked.status, 'present');
    });
  });

  group('deductionFor', () {
    test('spec example: 20 min × Rs2 × double = Rs80', () {
      expect(
          deductionFor(DeductionPolicy.doublePerMinute, 2, 20), 80);
    });
    test('per-minute', () {
      expect(deductionFor(DeductionPolicy.perMinute, 2, 20), 40);
    });
    test('fixed applies once', () {
      expect(deductionFor(DeductionPolicy.fixed, 500, 1), 500);
      expect(deductionFor(DeductionPolicy.fixed, 500, 0), 0);
    });
    test('per-hour rounds up partial hours', () {
      expect(deductionFor(DeductionPolicy.perHour, 100, 61), 200);
      expect(deductionFor(DeductionPolicy.perHour, 100, 60), 100);
    });
    test('none is zero', () {
      expect(deductionFor(DeductionPolicy.none, 999, 999), 0);
    });
  });

  group('auth ids', () {
    test('synthetic email is deterministic and case-insensitive', () {
      expect(employeeAuthEmail('Acme', 'emp-001'),
          'emp.acme.emp001@attend.local');
      expect(employeeAuthEmail('ACME ', ' EMP-001 '),
          employeeAuthEmail('acme', 'emp001'));
    });
    test('postgres dow: Sunday=0, Monday=1, Saturday=6', () {
      expect(postgresDow(DateTime(2026, 1, 4)), 0);
      expect(postgresDow(DateTime(2026, 1, 5)), 1);
      expect(postgresDow(DateTime(2026, 1, 10)), 6);
    });
  });
}
