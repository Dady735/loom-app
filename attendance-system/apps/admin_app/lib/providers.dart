import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import 'core/admin_service.dart';
import 'core/session.dart';

final supabaseProvider = Provider<SupabaseClient>(
  (_) => Supabase.instance.client,
);

final adminServiceProvider = Provider<AdminService>((ref) {
  return AdminService(ref.read(supabaseProvider));
});

/// Bumped after any mutation; data screens rebuild from it.
final refreshTickProvider = StateProvider<int>((_) => 0);

void bumpRefresh(WidgetRef ref) =>
    ref.read(refreshTickProvider.notifier).state++;

class SessionNotifier extends StateNotifier<AsyncValue<AdminSession?>> {
  final Ref _ref;

  SessionNotifier(this._ref) : super(const AsyncLoading()) {
    unawaited(_restore());
  }

  SupabaseClient get _client => _ref.read(supabaseProvider);

  AdminSession? get current => state.asData?.value;

  Future<void> _restore() async {
    try {
      final user = _client.auth.currentUser;
      if (user != null) {
        final session = await _loadAdmin(user);
        state = AsyncData(session);
        return;
      }
      state = const AsyncData(null);
    } catch (_) {
      state = const AsyncData(null);
    }
  }

  Future<AdminSession?> _loadAdmin(User user) async {
    final profile = await _client
        .from('profiles')
        .select('id, organization_id, role, is_active, full_name, email')
        .eq('id', user.id)
        .maybeSingle();
    if (profile == null ||
        profile['role'] != 'admin' ||
        profile['is_active'] != true) {
      return null;
    }
    final org = await _client
        .from('organizations')
        .select('code, name')
        .eq('id', profile['organization_id'].toString())
        .maybeSingle();
    return AdminSession(
      profileId: user.id,
      organizationId: profile['organization_id'].toString(),
      orgCode: (org?['code'] ?? '').toString(),
      orgName: (org?['name'] ?? '').toString(),
      fullName: (profile['full_name'] ?? '').toString(),
      email: (profile['email'] ?? user.email ?? '').toString(),
    );
  }

  /// Returns null on success, otherwise a user-facing error.
  Future<String?> signIn(
      {required String email, required String password}) async {
    final User user;
    try {
      final response = await _client.auth.signInWithPassword(
        email: email.trim(),
        password: password,
      );
      user = response.user!;
    } on AuthException {
      return 'Invalid email or password.';
    } catch (e) {
      return 'Could not sign in: $e';
    }
    final session = await _loadAdmin(user);
    if (session == null) {
      await _client.auth.signOut();
      return 'This account is not an active administrator. '
          'Employees must use the Employee app.';
    }
    state = AsyncData(session);
    return null;
  }

  Future<void> signOut() async {
    try {
      await _client.auth.signOut();
    } catch (_) {}
    state = const AsyncData(null);
  }
}

final sessionProvider =
    StateNotifierProvider<SessionNotifier, AsyncValue<AdminSession?>>(
  (ref) => SessionNotifier(ref),
);
