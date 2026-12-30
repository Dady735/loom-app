/// Signed-in employee session (online via Supabase, or offline-restored
/// from the local cache).
class EmployeeSession {
  final String profileId;
  final String employeeId;
  final String organizationId;
  final String orgCode;
  final String fullName;
  final String employeeCode;
  final String? phone;

  /// True when restored from cache without a live Supabase session (device
  /// offline). Punches recorded in this mode are flagged `is_offline` and
  /// synced when a real session is available again.
  final bool isOfflineMode;

  const EmployeeSession({
    required this.profileId,
    required this.employeeId,
    required this.organizationId,
    required this.orgCode,
    required this.fullName,
    required this.employeeCode,
    this.phone,
    this.isOfflineMode = false,
  });

  EmployeeSession copyWith({bool? isOfflineMode}) => EmployeeSession(
        profileId: profileId,
        employeeId: employeeId,
        organizationId: organizationId,
        orgCode: orgCode,
        fullName: fullName,
        employeeCode: employeeCode,
        phone: phone,
        isOfflineMode: isOfflineMode ?? this.isOfflineMode,
      );
}
