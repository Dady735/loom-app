/// Identity helpers shared by both apps.
///
/// Supabase Auth identifies users by email/password, but employees log in
/// with an Employee ID. We therefore derive a deterministic synthetic email
/// from (organization code, employee ID):
///
///     emp.<org_code>.<employee_id>@attend.local
///
/// * The mapping is deterministic, so the Employee app can compute the email
///   at login time without any pre-auth database query (which RLS forbids).
/// * The Admin app creates the Auth user with exactly this email when it
///   creates an employee.
/// * `employee_code` is therefore UNIQUE across the whole system (enforced
///   by a DB unique constraint), not merely within one organization. This is
///   a deliberate, documented trade-off of ID-based login: it makes the
///   login unambiguous. Organization isolation is still enforced by RLS and
///   by every query being scoped to the user's organization.
library;

/// Normalizes a code/ID for display & storage: trimmed and upper-cased.
String normalizeCode(String value) => value.trim().toUpperCase();

/// Characters allowed to survive into the synthetic email local-part.
String _emailSafe(String value) =>
    normalizeCode(value).toLowerCase().replaceAll(RegExp(r'[^a-z0-9]'), '');

/// Deterministic Supabase Auth email for an employee login.
String employeeAuthEmail(String organizationCode, String employeeId) {
  final org = _emailSafe(organizationCode);
  final emp = _emailSafe(employeeId);
  if (org.isEmpty || emp.isEmpty) {
    throw ArgumentError('Organization code and employee ID are required.');
  }
  return 'emp.$org.$emp@attend.local';
}

/// Employee IDs accepted by the Admin form: 2–20 chars, letters/digits/'-'.
bool isValidEmployeeId(String value) =>
    RegExp(r'^[A-Za-z0-9\-]{2,20}$').hasMatch(value.trim());

/// Organization codes accepted by the Admin form.
bool isValidOrgCode(String value) =>
    RegExp(r'^[A-Za-z0-9\-]{2,20}$').hasMatch(value.trim());

/// PostgreSQL day-of-week for a Dart [DateTime]: Sunday=0 … Saturday=6.
///
/// Dart uses Monday=1 … Sunday=7, so `weekday % 7` gives the Postgres
/// convention. `work_schedules.weekly_off_days` stores Postgres numbers
/// (e.g. Sunday off = `{0}`, Friday+Saturday off = `{5,6}`).
int postgresDow(DateTime date) => date.weekday % 7;
