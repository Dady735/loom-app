/// Pure attendance-day computation: given a shift window and the punches for
/// one calendar day, derive status / late / early-departure / working /
/// overtime minutes.
///
/// Rules (documented, covered by unit tests — do not change silently):
/// * Shifts are within a single calendar day (no overnight shifts). If an
///   organization later needs night shifts, this file is the one place to
///   change.
/// * Late minutes = max(0, timeIn − (shiftStart + gracePeriod)).
/// * Early-departure minutes = max(0, shiftEnd − timeOut) when timeOut exists.
/// * Working minutes = timeOut − timeIn when both exist, else 0.
/// * Overtime minutes = max(0, timeOut − shiftEnd) when both exist.
/// * A holiday / weekly-off day with no punch is `holiday` / `weekly_off`
///   (never `absent`); with a punch it is worked (`present`/`late`) and the
///   flags record that it was an off day.
/// * A punch-in with no punch-out is `incomplete`.
library;

import 'auth_ids.dart';

/// Attendance status values stored in `attendance.status`.
abstract final class AttendanceStatus {
  static const present = 'present';
  static const late = 'late';
  static const absent = 'absent';
  static const incomplete = 'incomplete';
  static const leave = 'leave';
  static const holiday = 'holiday';
  static const weeklyOff = 'weekly_off';
}

/// Converts "HH:mm" (from Postgres `time` columns, serialized by PostgREST
/// as e.g. "09:00:00") to minutes since midnight.
int timeToMinutes(String value) {
  final m = RegExp(r'^(\d{1,2}):(\d{2})').firstMatch(value.trim());
  if (m == null) {
    throw FormatException('Expected HH:mm time, got: $value');
  }
  return int.parse(m.group(1)!) * 60 + int.parse(m.group(2)!);
}

/// Converts minutes since midnight to "HH:mm".
String minutesToTime(int minutes) {
  final h = (minutes ~/ 60).toString().padLeft(2, '0');
  final m = (minutes % 60).toString().padLeft(2, '0');
  return '$h:$m';
}

/// Inputs describing one employee's shift for a day.
class ShiftInput {
  final int startMinutes;
  final int endMinutes;
  final int graceMinutes;

  /// Postgres day-of-week numbers (Sunday=0 … Saturday=6).
  final Set<int> weeklyOffDays;

  const ShiftInput({
    required this.startMinutes,
    required this.endMinutes,
    this.graceMinutes = 0,
    this.weeklyOffDays = const <int>{},
  });

  bool isWeeklyOff(DateTime date) =>
      weeklyOffDays.contains(postgresDow(date));
}

/// Result of computing one day.
class DayComputation {
  final DateTime date;
  final String status;
  final int lateMinutes;
  final int earlyDepartureMinutes;
  final int workingMinutes;
  final int overtimeMinutes;
  final bool isHoliday;
  final bool isWeeklyOff;
  final bool worked;

  const DayComputation({
    required this.date,
    required this.status,
    required this.lateMinutes,
    required this.earlyDepartureMinutes,
    required this.workingMinutes,
    required this.overtimeMinutes,
    required this.isHoliday,
    required this.isWeeklyOff,
    required this.worked,
  });

  bool get isLate => lateMinutes > 0;
  bool get isEarlyDeparture => earlyDepartureMinutes > 0 && worked;
}

int _minutesOfDay(DateTime t) => t.hour * 60 + t.minute;

DayComputation computeDay({
  required DateTime date,
  required ShiftInput shift,
  required bool isHoliday,
  DateTime? timeIn,
  DateTime? timeOut,
}) {
  final weeklyOff = shift.isWeeklyOff(date);
  final worked = timeIn != null;

  if (!worked) {
    return DayComputation(
      date: date,
      status: isHoliday
          ? AttendanceStatus.holiday
          : weeklyOff
              ? AttendanceStatus.weeklyOff
              : AttendanceStatus.absent,
      lateMinutes: 0,
      earlyDepartureMinutes: 0,
      workingMinutes: 0,
      overtimeMinutes: 0,
      isHoliday: isHoliday,
      isWeeklyOff: weeklyOff,
      worked: false,
    );
  }

  final late = _minutesOfDay(timeIn!) - (shift.startMinutes + shift.graceMinutes);
  final lateMinutes = late > 0 ? late : 0;

  var working = 0;
  var early = 0;
  var overtime = 0;
  if (timeOut != null) {
    final inDt = timeIn;
    working =
        timeOut.difference(inDt).inMinutes.clamp(0, 24 * 60 - 1).toInt();
    final earlyRaw = shift.endMinutes - _minutesOfDay(timeOut);
    early = earlyRaw > 0 ? earlyRaw : 0;
    final overRaw = _minutesOfDay(timeOut) - shift.endMinutes;
    overtime = overRaw > 0 ? overRaw : 0;
  }

  final status = timeOut == null
      ? AttendanceStatus.incomplete
      : lateMinutes > 0
          ? AttendanceStatus.late
          : AttendanceStatus.present;

  return DayComputation(
    date: date,
    status: status,
    lateMinutes: lateMinutes,
    earlyDepartureMinutes: early,
    workingMinutes: working,
    overtimeMinutes: overtime,
    isHoliday: isHoliday,
    isWeeklyOff: weeklyOff,
    worked: true,
  );
}
