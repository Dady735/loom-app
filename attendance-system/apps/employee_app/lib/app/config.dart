/// Runtime configuration injected at build time via `--dart-define`.
/// No credentials are hardcoded in source:
///
///   flutter run --dart-define=SUPABASE_URL=https://<ref>.supabase.co \
///               --dart-define=SUPABASE_ANON_KEY=<anon public key>
///
/// The anon key is safe to ship in an app: Row Level Security (002 SQL) is
/// what actually protects the data. The service-role key must NEVER appear
/// here.
library;

class AppConfig {
  final String supabaseUrl;
  final String supabaseAnonKey;

  const AppConfig({required this.supabaseUrl, required this.supabaseAnonKey});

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
    return AppConfig(supabaseUrl: url, supabaseAnonKey: anonKey);
  }
}

/// Set once in main() before runApp.
late final AppConfig appConfig;
