/// Runtime configuration injected at build time via `--dart-define`.
/// No credentials are hardcoded in source:
///
///   flutter run --dart-define=SUPABASE_URL=https://<ref>.supabase.co \
///               --dart-define=SUPABASE_ANON_KEY=<anon public key> \
///               --dart-define=EMPLOYEE_APK_URL=https://example.com/employee.apk \
///               --dart-define=USE_EDGE_FUNCTION=true
///
/// The anon key is safe to ship: Row Level Security protects the data. The
/// service-role key must NEVER be added here (it exists only in the
/// optional Supabase Edge Function on the server).
library;

class AppConfig {
  final String supabaseUrl;
  final String supabaseAnonKey;

  /// Fallback public URL of the common Employee APK, used when the
  /// organization setting `employee_apk_url` is empty. May be empty.
  final String employeeApkUrl;

  /// When true, employee Auth users are created via the `create-employee`
  /// Edge Function (service role stays server-side). When false (default),
  /// a throwaway secondary Supabase client creates the user with the anon
  /// key — see docs/SETUP_SUPABASE.md for the trade-off.
  final bool useEdgeFunction;

  const AppConfig({
    required this.supabaseUrl,
    required this.supabaseAnonKey,
    this.employeeApkUrl = '',
    this.useEdgeFunction = false,
  });

  factory AppConfig.fromEnvironment() {
    const url = String.fromEnvironment('SUPABASE_URL');
    const anonKey = String.fromEnvironment('SUPABASE_ANON_KEY');
    if (url.isEmpty || anonKey.isEmpty) {
      throw StateError(
        'Missing SUPABASE_URL / SUPABASE_ANON_KEY. Run with:\n'
        'flutter run --dart-define=SUPABASE_URL=https://<project>.supabase.co '
        '--dart-define=SUPABASE_ANON_KEY=<anon-key>\n'
        'See attendance-system/docs/CONFIGURATION.md.',
      );
    }
    return AppConfig(
      supabaseUrl: url,
      supabaseAnonKey: anonKey,
      employeeApkUrl: const String.fromEnvironment('EMPLOYEE_APK_URL'),
      useEdgeFunction: const bool.fromEnvironment('USE_EDGE_FUNCTION'),
    );
  }
}

/// Set once in main() before runApp.
late final AppConfig appConfig;
