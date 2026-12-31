import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import 'package:uuid/uuid.dart';

import 'local_db.dart';

/// True when any network interface is up. (Connectivity is a hint, not a
/// guarantee — actual sync success/failure is always handled per-event.)
Future<bool> deviceIsOnline() async {
  try {
    final results = await Connectivity().checkConnectivity();
    return results.any((r) => r != ConnectivityResult.none);
  } catch (_) {
    return true; // assume online; the push attempt will fail visibly if not
  }
}

/// Pushes locally-recorded punches to Supabase and pulls the latest server
/// state (attendance, schedule, holidays) into the local cache.
///
/// Idempotency: every punch event carries a device-generated UUID primary
/// key. Pushing uses `upsert(..., onConflict: 'id', ignoreDuplicates: true)`,
/// so retrying after a failure can never create a duplicate, and the server
/// trigger materializes `attendance` exactly once. Original device
/// timestamps are preserved; the server stamps `server_timestamp` itself.
class SyncService {
  final SupabaseClient client;
  final LocalDatabase db;

  SyncService({required this.client, required this.db});

  static const _deviceIdKey = 'attendance_device_id';

  Future<String> deviceId() async {
    const storage = FlutterSecureStorage();
    final existing = await storage.read(key: _deviceIdKey);
    if (existing != null && existing.isNotEmpty) return existing;
    final fresh = const Uuid().v4();
    await storage.write(key: _deviceIdKey, value: fresh);
    return fresh;
  }

  /// Push every unsynced event for [employeeId]. Returns (pushed, failed).
  Future<({int pushed, int failed, String? firstError})> pushPending(
      String employeeId) async {
    final pending = await db.unsyncedEvents(employeeId);
    var pushed = 0;
    var failed = 0;
    String? firstError;
    final deviceIdValue = await deviceId();

    for (final row in pending) {
      final eventId = row['event_id'] as String;
      try {
        await client.from('attendance_events').upsert(
          {
            'id': eventId,
            'organization_id': row['organization_id'],
            'employee_id': row['employee_id'],
            'attendance_date': row['attendance_date'],
            'event_type': row['event_type'],
            'device_timestamp': row['device_timestamp'],
            'is_offline': (row['is_offline'] as int) == 1,
            'device_id': deviceIdValue,
          },
          onConflict: 'id',
          ignoreDuplicates: true,
        );
        await db.markEventSynced(eventId);
        pushed++;
      } catch (e) {
        failed++;
        firstError ??= e.toString();
        await db.markEventFailed(eventId, e.toString());
      }
    }
    return (pushed: pushed, failed: failed, firstError: firstError);
  }

  /// Pull attendance (last 500 rows), the employee's schedule, and holidays
  /// applicable to the employee into the local caches.
  Future<void> pullRemote(String employeeId) async {
    final attendanceRows = await client
        .from('attendance')
        .select('employee_id, attendance_date, time_in, time_out, status, '
            'is_offline_recorded, source')
        .eq('employee_id', employeeId)
        .order('attendance_date', ascending: false)
        .limit(500);
    await db.replaceAttendanceCache(
      employeeId,
      attendanceRows.map<Map<String, Object?>>((r) {
        return {
          'cache_key': '$employeeId|${r['attendance_date']}',
          'employee_id': r['employee_id']?.toString(),
          'attendance_date': r['attendance_date']?.toString(),
          'time_in': r['time_in']?.toString(),
          'time_out': r['time_out']?.toString(),
          'status': (r['status'] ?? 'present').toString(),
          'is_offline_recorded': r['is_offline_recorded'] == true ? 1 : 0,
          'source': (r['source'] ?? 'device').toString(),
        };
      }).toList(),
    );

    final schedule = await client
        .from('work_schedules')
        .select('shift_start, shift_end, grace_period_minutes, weekly_off_days')
        .eq('employee_id', employeeId)
        .maybeSingle();
    if (schedule != null) {
      final off = (schedule['weekly_off_days'] as List<dynamic>? ?? const [])
          .map((v) => (v as num).toInt())
          .join(',');
      await db.saveSchedule({
        'cache_key': 'me',
        'shift_start': schedule['shift_start']?.toString(),
        'shift_end': schedule['shift_end']?.toString(),
        'grace_minutes': (schedule['grace_period_minutes'] as num?)?.toInt() ?? 0,
        'weekly_off': off,
      });
    }

    final holidays = await client
        .from('holidays')
        .select('holiday_date, holiday_name, is_recurring_yearly, employee_id')
        .or('employee_id.is.null,employee_id.eq.$employeeId')
        .order('holiday_date', ascending: false)
        .limit(500);
    await db.replaceHolidays(
      holidays.map<Map<String, Object?>>((r) {
        return {
          'holiday_date': r['holiday_date']?.toString(),
          'holiday_name': (r['holiday_name'] ?? 'Holiday').toString(),
          'is_recurring': r['is_recurring_yearly'] == true ? 1 : 0,
        };
      }).toList(),
    );
  }

  /// Full sync: push pending punches first, then pull fresh server state.
  Future<({int pushed, int failed, String? error})> syncNow(
      String employeeId) async {
    final push = await pushPending(employeeId);
    String? error = push.firstError;
    try {
      await pullRemote(employeeId);
    } catch (e) {
      error ??= e.toString();
    }
    return (pushed: push.pushed, failed: push.failed, error: error);
  }
}
