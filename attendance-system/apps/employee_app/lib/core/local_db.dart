import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';
import 'package:sqflite/sqflite.dart';

/// Offline SQLite store for the Employee app.
///
/// Source-of-truth split:
/// * `pending_events` — punches recorded on this device, each with a
///   client-generated UUID. Rows stay here after sync (marked `synced`) so
///   today's history is correct even before the server row is pulled back.
/// * `attendance_cache` — attendance rows pulled from Supabase (last sync).
/// * `schedule_cache` / `profile_cache` / `holidays_cache` — last known
///   server data, enabling fully offline Time In / Time Out and history.
///
/// Salary data is NEVER stored here (and RLS denies it server-side).
class LocalDatabase {
  Database? _db;

  Future<Database> get db async {
    if (_db != null) return _db!;
    final dir = await getApplicationDocumentsDirectory();
    final path = p.join(dir.path, 'attendance_employee.db');
    _db = await openDatabase(
      path,
      version: 1,
      onCreate: (database, version) async {
        await database.execute('''
          CREATE TABLE pending_events (
            event_id TEXT PRIMARY KEY,
            employee_id TEXT NOT NULL,
            organization_id TEXT NOT NULL,
            attendance_date TEXT NOT NULL,
            event_type TEXT NOT NULL,
            device_timestamp TEXT NOT NULL,
            is_offline INTEGER NOT NULL DEFAULT 0,
            sync_status TEXT NOT NULL DEFAULT 'pending',
            retry_count INTEGER NOT NULL DEFAULT 0,
            last_error TEXT,
            created_at TEXT NOT NULL
          )''');
        await database.execute('''
          CREATE TABLE attendance_cache (
            cache_key TEXT PRIMARY KEY,
            employee_id TEXT NOT NULL,
            attendance_date TEXT NOT NULL,
            time_in TEXT,
            time_out TEXT,
            status TEXT NOT NULL DEFAULT 'present',
            is_offline_recorded INTEGER NOT NULL DEFAULT 0,
            source TEXT NOT NULL DEFAULT 'device'
          )''');
        await database.execute('''
          CREATE TABLE schedule_cache (
            cache_key TEXT PRIMARY KEY,
            shift_start TEXT NOT NULL,
            shift_end TEXT NOT NULL,
            grace_minutes INTEGER NOT NULL DEFAULT 0,
            weekly_off TEXT NOT NULL DEFAULT ''
          )''');
        await database.execute('''
          CREATE TABLE profile_cache (
            cache_key TEXT PRIMARY KEY,
            profile_id TEXT,
            employee_id TEXT,
            organization_id TEXT,
            org_code TEXT,
            full_name TEXT,
            employee_code TEXT,
            phone TEXT,
            timezone TEXT
          )''');
        await database.execute('''
          CREATE TABLE holidays_cache (
            holiday_date TEXT NOT NULL,
            holiday_name TEXT NOT NULL,
            is_recurring INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (holiday_date, holiday_name)
          )''');
      },
    );
    return _db!;
  }

  // ---- pending events -------------------------------------------------------

  Future<void> insertEvent(Map<String, Object?> row) async {
    final database = await db;
    await database.insert('pending_events', row,
        conflictAlgorithm: ConflictAlgorithm.replace);
  }

  Future<List<Map<String, Object?>>> eventsForDate(
      String employeeId, String date) async {
    final database = await db;
    return database.query(
      'pending_events',
      where: 'employee_id = ? AND attendance_date = ?',
      whereArgs: [employeeId, date],
      orderBy: 'device_timestamp ASC',
    );
  }

  Future<List<Map<String, Object?>>> allEvents(String employeeId) async {
    final database = await db;
    return database.query(
      'pending_events',
      where: 'employee_id = ?',
      whereArgs: [employeeId],
      orderBy: 'device_timestamp ASC',
    );
  }

  /// Events not yet acknowledged by the server (`pending` or `failed`).
  Future<List<Map<String, Object?>>> unsyncedEvents(String employeeId) async {
    final database = await db;
    return database.query(
      'pending_events',
      where: "employee_id = ? AND sync_status != 'synced'",
      whereArgs: [employeeId],
      orderBy: 'device_timestamp ASC',
    );
  }

  Future<int> pendingCount(String employeeId) async {
    final rows = await unsyncedEvents(employeeId);
    return rows.length;
  }

  Future<void> markEventSynced(String eventId) async {
    final database = await db;
    await database.update(
      'pending_events',
      {'sync_status': 'synced', 'last_error': null},
      where: 'event_id = ?',
      whereArgs: [eventId],
    );
  }

  Future<void> markEventFailed(String eventId, String error) async {
    final database = await db;
    await database.rawUpdate(
      "UPDATE pending_events SET sync_status = 'failed', "
      'retry_count = retry_count + 1, last_error = ? WHERE event_id = ?',
      [error, eventId],
    );
  }

  // ---- attendance cache -----------------------------------------------------

  Future<void> replaceAttendanceCache(
      String employeeId, List<Map<String, Object?>> rows) async {
    final database = await db;
    await database.transaction((txn) async {
      await txn.delete('attendance_cache',
          where: 'employee_id = ?', whereArgs: [employeeId]);
      for (final row in rows) {
        await txn.insert('attendance_cache', row,
            conflictAlgorithm: ConflictAlgorithm.replace);
      }
    });
  }

  Future<List<Map<String, Object?>>> attendanceCache(
      String employeeId) async {
    final database = await db;
    return database.query(
      'attendance_cache',
      where: 'employee_id = ?',
      whereArgs: [employeeId],
      orderBy: 'attendance_date DESC',
    );
  }

  // ---- schedule / profile / holidays cache ----------------------------------

  Future<void> saveSchedule(Map<String, Object?> row) async {
    final database = await db;
    await database.insert('schedule_cache', row,
        conflictAlgorithm: ConflictAlgorithm.replace);
  }

  Future<Map<String, Object?>?> getSchedule() async {
    final database = await db;
    final rows = await database.query('schedule_cache',
        where: 'cache_key = ?', whereArgs: ['me'], limit: 1);
    return rows.isEmpty ? null : rows.first;
  }

  Future<void> saveProfile(Map<String, Object?> row) async {
    final database = await db;
    await database.insert('profile_cache', row,
        conflictAlgorithm: ConflictAlgorithm.replace);
  }

  Future<Map<String, Object?>?> getProfile() async {
    final database = await db;
    final rows = await database.query('profile_cache',
        where: 'cache_key = ?', whereArgs: ['me'], limit: 1);
    return rows.isEmpty ? null : rows.first;
  }

  Future<void> clearProfileAndSchedule() async {
    final database = await db;
    await database.delete('profile_cache');
    await database.delete('schedule_cache');
    await database.delete('holidays_cache');
    // NOTE: pending_events and attendance_cache intentionally survive logout
    // so unsynced punches are never silently lost. They reappear for the
    // same employee on next login (rows are employee-scoped).
  }

  Future<void> replaceHolidays(List<Map<String, Object?>> rows) async {
    final database = await db;
    await database.transaction((txn) async {
      await txn.delete('holidays_cache');
      for (final row in rows) {
        await txn.insert('holidays_cache', row,
            conflictAlgorithm: ConflictAlgorithm.replace);
      }
    });
  }

  Future<List<Map<String, Object?>>> getHolidays() async {
    final database = await db;
    return database.query('holidays_cache');
  }
}
