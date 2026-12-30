import 'dart:async';

import 'package:attendance_core/attendance_core.dart';
import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import 'package:uuid/uuid.dart';

import 'app/config.dart';
import 'core/format.dart';
import 'core/local_attendance.dart';
import 'core/local_db.dart';
import 'core/session.dart';
import 'core/sync_service.dart';

final supabaseProvider = Provider<SupabaseClient>(
  (_) => Supabase.instance.client,
);

final localDbProvider = Provider<LocalDatabase>((_) => LocalDatabase());

final syncServiceProvider = Provider<SyncService>((ref) {
  return SyncService(
    client: ref.read(supabaseProvider),
    db: ref.read(localDbProvider),
  );
});

/// Bumped whenever local attendance data changes; screens rebuild from it.
final refreshTickProvider = StateProvider<int>((_) => 0);

void bumpRefresh(WidgetRef ref) =>
    ref.read(refreshTickProvider.notifier).state++;

// ---------------------------------------------------------------------------
// Session
// ---------------------------------------------------------------------------

class SessionNotifier extends StateNotifier<AsyncValue<EmployeeSession?>> {
  final Ref _ref;
  StreamSubscription<List<ConnectivityResult>>? _connectivitySub;

  SessionNotifier(this._ref) : super(const AsyncLoading()) {
    unawaited(_restore());
    // When connectivity returns, try an automatic sync (online sessions).
    _connectivitySub = Connectivity().onConnectivityChanged.listen((results) {
      if (results.any((r) => r != ConnectivityResult.none)) {
        unawaited(_ref.read(syncStateProvider.notifier).syncNow());
      }
    });
  }

  SupabaseClient get _client => _ref.read(supabaseProvider);
  LocalDatabase get _db => _ref.read(localDbProvider);

  EmployeeSession? get current => state.asData?.value;

  Future<void> _restore() async {
    try {
      final user = _client.auth.currentUser;
      if (user != null) {
        final session = await _loadSessionForUser(user.id);
        if (session != null) {
          state = AsyncData(session);
          return;
        }
      }
      // No live session: restore the cached employee (offline mode) so the
      // app still opens without internet after a previous online login.
      final cached = await _db.getProfile();
      if (cached != null && cached['employee_id'] != null) {
        state = AsyncData(_sessionFromCache(cached, offline: true));
        return;
      }
      state = const AsyncData(null);
    } catch (_) {
      state = const AsyncData(null);
    }
  }

  EmployeeSession _sessionFromCache(Map<String, Object?> row,
          {required bool offline}) =>
      EmployeeSession(
        profileId: row['profile_id']?.toString() ?? '',
        employeeId: row['employee_id']?.toString() ?? '',
        organizationId: row['organization_id']?.toString() ?? '',
        orgCode: row['org_code']?.toString() ?? '',
        fullName: row['full_name']?.toString() ?? '',
        employeeCode: row['employee_code']?.toString() ?? '',
        phone: row['phone']?.toString(),
        isOfflineMode: offline,
      );

  /// Loads profile+employee rows for an authenticated Auth user and caches
  /// them locally. Returns null when the account is not an active employee.
  Future<EmployeeSession?> _loadSessionForUser(
      String userId, {String orgCodeHint = ''}) async {
    final profile = await _client
        .from('profiles')
        .select('id, organization_id, role, is_active, employee_id, full_name')
        .eq('id', userId)
        .maybeSingle();
    if (profile == null) return null;
    if (profile['role'] != 'employee') return null;
    if (profile['is_active'] != true) return null;
    final employeeId = profile['employee_id']?.toString();
    if (employeeId == null) return null;

    final employee = await _client
        .from('employees')
        .select('employee_code, full_name, phone, employment_status')
        .eq('id', employeeId)
        .maybeSingle();
    if (employee == null || employee['employment_status'] != 'active') {
      return null;
    }

    final org = await _client
        .from('organizations')
        .select('code')
        .eq('id', profile['organization_id'].toString())
        .maybeSingle();
    final orgCode = (org?['code']?.toString() ?? orgCodeHint).toUpperCase();

    final session = EmployeeSession(
      profileId: userId,
      employeeId: employeeId,
      organizationId: profile['organization_id'].toString(),
      orgCode: orgCode,
      fullName: (employee['full_name'] ?? profile['full_name'] ?? '').toString(),
      employeeCode: (employee['employee_code'] ?? '').toString(),
      phone: employee['phone']?.toString(),
    );

    await _db.saveProfile({
      'cache_key': 'me',
      'profile_id': session.profileId,
      'employee_id': session.employeeId,
      'organization_id': session.organizationId,
      'org_code': session.orgCode,
      'full_name': session.fullName,
      'employee_code': session.employeeCode,
      'phone': session.phone,
      'timezone': null,
    });
    return session;
  }

  /// Returns null on success, otherwise a user-facing error message.
  Future<String?> signIn({
    required String orgCode,
    required String employeeId,
    required String password,
  }) async {
    final org = normalizeCode(orgCode);
    final emp = normalizeCode(employeeId);
    final email = employeeAuthEmail(org, emp);

    try {
      await _client.auth.signInWithPassword(email: email, password: password);
    } catch (e) {
      // Wrong password must never open offline mode.
      if (e.toString().toLowerCase().contains('invalid login credentials')) {
        return 'Invalid Employee ID or password.';
      }
      // Offline (or unreachable server): allow entering with the cached
      // profile for exactly this org+employee. Punches stay local+flagged.
      final cached = await _db.getProfile();
      if (cached != null &&
          (cached['org_code']?.toString() ?? '').toUpperCase() == org &&
          (cached['employee_code']?.toString() ?? '').toUpperCase() == emp) {
        state = AsyncData(_sessionFromCache(cached, offline: true));
        return null;
      }
      final msg = e.toString();
      if (msg.contains('SocketException') ||
          msg.contains('Failed host lookup') ||
          msg.contains('Network is unreachable')) {
        return 'No internet connection, and no saved login for this '
            'employee on this device. Connect once to sign in.';
      }
      return 'Invalid Employee ID or password.';
    }

    final user = _client.auth.currentUser;
    if (user == null) {
      return 'Sign-in did not complete. Please try again.';
    }
    final session = await _loadSessionForUser(user.id, orgCodeHint: org);
    if (session == null) {
      await _client.auth.signOut();
      return 'This account is not an active employee account. '
          'If this is an Admin account, use the Admin app.';
    }
    state = AsyncData(session);
    // First sync in the background: schedule, holidays, server attendance.
    unawaited(_ref.read(syncStateProvider.notifier).syncNow());
    return null;
  }

  Future<void> signOut() async {
    try {
      await _client.auth.signOut();
    } catch (_) {
      // Offline sign-out must still work locally.
    }
    await _db.clearProfileAndSchedule();
    state = const AsyncData(null);
  }

  @override
  void dispose() {
    _connectivitySub?.cancel();
    super.dispose();
  }
}

final sessionProvider =
    StateNotifierProvider<SessionNotifier, AsyncValue<EmployeeSession?>>(
  (ref) => SessionNotifier(ref),
);

// ---------------------------------------------------------------------------
// Sync state
// ---------------------------------------------------------------------------

class SyncState {
  final bool isSyncing;
  final int pendingCount;
  final DateTime? lastSyncAt;
  final String? lastError;

  const SyncState({
    this.isSyncing = false,
    this.pendingCount = 0,
    this.lastSyncAt,
    this.lastError,
  });

  SyncState copyWith({
    bool? isSyncing,
    int? pendingCount,
    DateTime? lastSyncAt,
    String? lastError,
    bool clearError = false,
  }) =>
      SyncState(
        isSyncing: isSyncing ?? this.isSyncing,
        pendingCount: pendingCount ?? this.pendingCount,
        lastSyncAt: lastSyncAt ?? this.lastSyncAt,
        lastError: clearError ? null : (lastError ?? this.lastError),
      );
}

class SyncNotifier extends StateNotifier<SyncState> {
  final Ref _ref;

  SyncNotifier(this._ref) : super(const SyncState());

  Future<void> refreshPendingCount() async {
    final session = _ref.read(sessionProvider).asData?.value;
    if (session == null) {
      state = state.copyWith(pendingCount: 0);
      return;
    }
    final count =
        await _ref.read(localDbProvider).pendingCount(session.employeeId);
    state = state.copyWith(pendingCount: count);
  }

  Future<void> syncNow() async {
    final session = _ref.read(sessionProvider).asData?.value;
    if (session == null || session.isOfflineMode || state.isSyncing) {
      await refreshPendingCount();
      return;
    }
    state = state.copyWith(isSyncing: true, clearError: true);
    try {
      final result = await _ref
          .read(syncServiceProvider)
          .syncNow(session.employeeId);
      state = state.copyWith(
        isSyncing: false,
        lastSyncAt: DateTime.now(),
        lastError: result.failed > 0
            ? '${result.failed} punch(es) failed to sync. Will retry '
                'automatically.'
            : result.error,
      );
    } catch (e) {
      state = state.copyWith(isSyncing: false, lastError: e.toString());
    }
    await refreshPendingCount();
    // Local history may have changed after pull.
    _ref.read(refreshTickProvider.notifier).state++;
  }
}

final syncStateProvider = StateNotifierProvider<SyncNotifier, SyncState>(
  (ref) => SyncNotifier(ref),
);

// ---------------------------------------------------------------------------
// Punch recording (Time In / Time Out) with anti-duplicate rules
// ---------------------------------------------------------------------------

/// Records a punch locally first (works offline), then attempts sync.
/// Returns null on success or a user-facing error (e.g. "Already timed in").
Future<String?> recordPunch(WidgetRef ref, String eventType) async {
  final session = ref.read(sessionProvider).asData?.value;
  if (session == null) return 'You are not signed in.';
  final db = ref.read(localDbProvider);
  final now = DateTime.now();
  final todayKey = dateKey(now);

  final todays = await db.eventsForDate(session.employeeId, todayKey);
  final hasIn = todays.any((e) => e['event_type'] == 'time_in');
  final hasOut = todays.any((e) => e['event_type'] == 'time_out');

  if (eventType == 'time_in' && hasIn) {
    return 'You have already marked Time In today. '
        'Duplicate punches are not allowed.';
  }
  if (eventType == 'time_out' && !hasIn) {
    return 'Please mark Time In first.';
  }
  if (eventType == 'time_out' && hasOut) {
    return 'You have already marked Time Out today.';
  }

  final online = await deviceIsOnline();
  final isOffline = !online || session.isOfflineMode;

  await db.insertEvent({
    'event_id': const Uuid().v4(),
    'employee_id': session.employeeId,
    'organization_id': session.organizationId,
    'attendance_date': todayKey,
    'event_type': eventType,
    'device_timestamp': now.toUtc().toIso8601String(),
    'is_offline': isOffline ? 1 : 0,
    'sync_status': 'pending',
    'retry_count': 0,
    'last_error': null,
    'created_at': now.toUtc().toIso8601String(),
  });

  bumpRefresh(ref);
  await ref.read(syncStateProvider.notifier).refreshPendingCount();
  if (!isOffline) {
    unawaited(ref.read(syncStateProvider.notifier).syncNow());
  }
  return null;
}

/// Today's merged view (server cache + local punches), or null if signed out.
final todayProvider = FutureProvider<LocalDayView?>((ref) async {
  ref.watch(refreshTickProvider);
  final session = ref.watch(sessionProvider).asData?.value;
  if (session == null) return null;
  final history = await loadLocalHistory(
      ref.read(localDbProvider), session.employeeId);
  final today = DateTime.now();
  for (final day in history) {
    if (day.date.year == today.year &&
        day.date.month == today.month &&
        day.date.day == today.day) {
      return day;
    }
  }
  return null;
});
