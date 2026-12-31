import 'package:attendance_core/attendance_core.dart';

import 'format.dart';
import 'local_db.dart';

/// One day of attendance as known on this device (server cache merged with
/// locally-recorded punches that may not have synced yet).
class LocalDayView {
  final DateTime date;
  final DayComputation computation;
  final DateTime? timeIn;
  final DateTime? timeOut;
  final bool hasUnsyncedPunch;
  final bool recordedOffline;

  const LocalDayView({
    required this.date,
    required this.computation,
    this.timeIn,
    this.timeOut,
    this.hasUnsyncedPunch = false,
    this.recordedOffline = false,
  });
}

/// The employee's cached shift (defaults to 09:00–18:00 before first sync).
Future<ShiftInput> cachedShift(LocalDatabase db) async {
  final row = await db.getSchedule();
  if (row == null) {
    return const ShiftInput(startMinutes: 9 * 60, endMinutes: 18 * 60);
  }
  final offRaw = (row['weekly_off'] as String? ?? '')
      .split(',')
      .where((s) => s.trim().isNotEmpty)
      .map((s) => int.parse(s.trim()))
      .toSet();
  return ShiftInput(
    startMinutes: timeToMinutes(row['shift_start']?.toString() ?? '09:00'),
    endMinutes: timeToMinutes(row['shift_end']?.toString() ?? '18:00'),
    graceMinutes: (row['grace_minutes'] as int?) ?? 0,
    weeklyOffDays: offRaw,
  );
}

Future<bool> cachedIsHoliday(LocalDatabase db, DateTime day) async {
  final rows = await db.getHolidays();
  final key = dateKey(day);
  for (final r in rows) {
    final d = r['holiday_date']?.toString() ?? '';
    if (r['is_recurring'] == 1) {
      // 'yyyy-MM-dd' — compare month-day suffix.
      if (d.length >= 10 && d.substring(5) == key.substring(5)) return true;
    } else if (d == key) {
      return true;
    }
  }
  return false;
}

/// Merges server-cached attendance with local punch events and computes
/// per-day status/late/early/working minutes using the cached shift.
///
/// Local events win for time_in/time_out (they are the device's record);
/// this is exactly what the server trigger materializes, so the two agree
/// once synced.
Future<List<LocalDayView>> loadLocalHistory(
  LocalDatabase db,
  String employeeId, {
  bool includeToday = true,
}) async {
  final shift = await cachedShift(db);
  final cacheRows = await db.attendanceCache(employeeId);
  final events = await db.allEvents(employeeId);
  final holidays = await db.getHolidays();

  bool isHoliday(DateTime day) {
    final key = dateKey(day);
    for (final r in holidays) {
      final d = r['holiday_date']?.toString() ?? '';
      if (r['is_recurring'] == 1) {
        if (d.length >= 10 && d.substring(5) == key.substring(5)) return true;
      } else if (d == key) {
        return true;
      }
    }
    return false;
  }

  final byDate = <String, _DayAccumulator>{};
  _DayAccumulator acc(String key) =>
      byDate.putIfAbsent(key, () => _DayAccumulator());

  for (final r in cacheRows) {
    final key = r['attendance_date']?.toString() ?? '';
    if (key.isEmpty) continue;
    final a = acc(key);
    if (r['time_in'] != null) {
      a.timeIn = DateTime.parse(r['time_in'].toString()).toLocal();
    }
    if (r['time_out'] != null) {
      a.timeOut = DateTime.parse(r['time_out'].toString()).toLocal();
    }
    a.recordedOffline = r['is_offline_recorded'] == 1;
  }

  for (final e in events) {
    final key = e['attendance_date']?.toString() ?? '';
    if (key.isEmpty) continue;
    final a = acc(key);
    final ts = DateTime.parse(e['device_timestamp'].toString()).toLocal();
    if (e['event_type'] == 'time_in') {
      a.timeIn ??= ts;
    } else if (e['event_type'] == 'time_out') {
      a.timeOut ??= ts;
    }
    if (e['is_offline'] == 1) a.recordedOffline = true;
    if (e['sync_status'] != 'synced') a.hasUnsyncedPunch = true;
  }

  final today = DateTime(
      DateTime.now().year, DateTime.now().month, DateTime.now().day);
  if (includeToday) {
    acc(dateKey(today));
  }

  final keys = byDate.keys.toList()
    ..sort((a, b) => b.compareTo(a)); // newest first, yyyy-MM-dd lexical

  return keys.map((key) {
    final parts = key.split('-');
    final date = DateTime(
        int.parse(parts[0]), int.parse(parts[1]), int.parse(parts[2]));
    final a = byDate[key]!;
    final computation = computeDay(
      date: date,
      shift: shift,
      isHoliday: isHoliday(date),
      timeIn: a.timeIn,
      timeOut: a.timeOut,
    );
    return LocalDayView(
      date: date,
      computation: computation,
      timeIn: a.timeIn,
      timeOut: a.timeOut,
      hasUnsyncedPunch: a.hasUnsyncedPunch,
      recordedOffline: a.recordedOffline,
    );
  }).toList();
}

class _DayAccumulator {
  DateTime? timeIn;
  DateTime? timeOut;
  bool hasUnsyncedPunch = false;
  bool recordedOffline = false;
}
