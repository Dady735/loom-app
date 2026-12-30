/// Shared pure-Dart domain logic used by both the Admin and Employee apps.
///
/// Keeping salary/attendance calculations here (and only here) guarantees the
/// two apps can never drift apart and lets the rules be unit-tested without
/// Flutter, Supabase, or a device.
library;

export 'src/attendance_calculator.dart';
export 'src/auth_ids.dart';
export 'src/models.dart';
export 'src/salary_calculator.dart';
