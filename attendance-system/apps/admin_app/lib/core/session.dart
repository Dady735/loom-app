/// Signed-in administrator session.
class AdminSession {
  final String profileId;
  final String organizationId;
  final String orgCode;
  final String orgName;
  final String fullName;
  final String email;

  const AdminSession({
    required this.profileId,
    required this.organizationId,
    required this.orgCode,
    required this.orgName,
    required this.fullName,
    required this.email,
  });
}
