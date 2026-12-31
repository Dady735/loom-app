import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:path_provider/path_provider.dart';
import 'package:share_plus/share_plus.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../app/config.dart';
import '../../providers.dart';
import '../audit/audit_screen.dart';
import '../manage/holidays_leaves_screen.dart';

const _defaultTimezones = [
  'Asia/Karachi',
  'Asia/Kolkata',
  'Asia/Dhaka',
  'Asia/Dubai',
  'Asia/Riyadh',
  'UTC',
];

/// Organization settings: currency, timezone, Employee APK distribution,
/// plus shortcuts to Holidays/Leaves and the Audit Log.
class SettingsScreen extends ConsumerStatefulWidget {
  const SettingsScreen({super.key});

  @override
  ConsumerState<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends ConsumerState<SettingsScreen> {
  final _currency = TextEditingController(text: 'PKR');
  final _apkUrl = TextEditingController();
  String _timezone = 'Asia/Karachi';
  List<String> _tzOptions = List.of(_defaultTimezones);
  bool _loaded = false;
  bool _saving = false;
  String? _error;

  @override
  void dispose() {
    _currency.dispose();
    _apkUrl.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    final session = ref.read(sessionProvider).asData?.value;
    if (session == null) return;
    final settings = await ref
        .read(adminServiceProvider)
        .getOrgSettings(session.organizationId);
    if (!mounted) return;
    setState(() {
      _loaded = true;
      if (settings != null) {
        _currency.text = (settings['currency'] ?? 'PKR').toString();
        _timezone = (settings['timezone'] ?? 'Asia/Karachi').toString();
        if (!_tzOptions.contains(_timezone)) _tzOptions.add(_timezone);
        _apkUrl.text = (settings['employee_apk_url'] ?? '').toString();
      }
    });
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _load());
  }

  String get _effectiveApkUrl =>
      _apkUrl.text.trim().isNotEmpty ? _apkUrl.text.trim() : appConfig.employeeApkUrl;

  Future<void> _save() async {
    final session = ref.read(sessionProvider).asData?.value;
    if (session == null) return;
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      await ref.read(adminServiceProvider).saveOrgSettings(
            organizationId: session.organizationId,
            currency: _currency.text.trim().isEmpty
                ? 'PKR'
                : _currency.text.trim(),
            timezone: _timezone,
            employeeApkUrl: _apkUrl.text,
          );
      if (!mounted) return;
      setState(() => _saving = false);
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Organization settings saved.')),
      );
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _saving = false;
        _error = '$e';
      });
    }
  }

  /// "Download Employee APK": shares the bundled APK when the Admin build
  /// included assets/employee_app.apk (see scripts/build-apks.sh);
  /// otherwise opens the configured download URL.
  /// Exactly ONE common Employee APK exists for all employees — there is
  /// never a per-employee build.
  Future<void> _downloadEmployeeApk() async {
    // 1) Bundled asset (real APK copied in at build time).
    try {
      final data = await rootBundle.load('assets/employee_app.apk');
      final bytes = data.buffer.asUint8List();
      // Placeholder committed in git is tiny; only share a real APK.
      if (bytes.length > 100000) {
        final dir = await getTemporaryDirectory();
        final file = File('${dir.path}/employee_app.apk');
        await file.writeAsBytes(bytes, flush: true);
        await Share.shareXFiles(
          [XFile(file.path)],
          text: 'Employee Attendance app — install this APK, then sign in '
              'with your Organization Code and Employee ID.',
        );
        return;
      }
    } catch (_) {
      // No bundled APK — fall through to the URL.
    }

    // 2) Configured URL (org setting, else build-time define).
    final url = _effectiveApkUrl;
    if (url.isEmpty) {
      if (!mounted) return;
      await showDialog<void>(
        context: context,
        builder: (context) => AlertDialog(
          title: const Text('Employee APK not configured'),
          content: const Text(
            'Set a public Employee APK URL below (or build the Admin app '
            'with --dart-define=EMPLOYEE_APK_URL=...), or build the Admin '
            'APK with the Employee APK bundled (scripts/build-apks.sh '
            'does this automatically).\n\n'
            'There is one common Employee APK for all employees.',
          ),
          actions: [
            FilledButton(
              onPressed: () => Navigator.pop(context),
              child: const Text('OK'),
            ),
          ],
        ),
      );
      return;
    }
    final uri = Uri.tryParse(url);
    if (uri == null || !await launchUrl(uri, mode: LaunchMode.externalApplication)) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Could not open download URL: $url')),
      );
    }
  }

  Future<void> _confirmSignOut() async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Sign out?'),
        content: const Text('You will be signed out of the Admin app.'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('Sign Out'),
          ),
        ],
      ),
    );
    if (confirmed == true) {
      await ref.read(sessionProvider.notifier).signOut();
    }
  }

  @override
  Widget build(BuildContext context) {
    final session = ref.watch(sessionProvider).asData?.value;
    if (session == null) return const Center(child: Text('Not signed in.'));
    final scheme = Theme.of(context).colorScheme;

    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(session.orgName,
                    style: Theme.of(context).textTheme.titleMedium),
                const SizedBox(height: 4),
                Text('Organization code: ${session.orgCode}'),
                Text('Administrator: ${session.fullName} (${session.email})'),
                const SizedBox(height: 4),
                Text(
                  'Employees sign in with this Organization Code + their '
                  'Employee ID in the Employee app.',
                  style: TextStyle(color: scheme.onSurfaceVariant),
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 12),

        // Employee APK distribution
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    Icon(Icons.phone_android_outlined,
                        color: scheme.primary),
                    const SizedBox(width: 8),
                    Text('Employee App Distribution',
                        style: Theme.of(context).textTheme.titleMedium),
                  ],
                ),
                const SizedBox(height: 8),
                const Text(
                  'One common Employee APK works for every employee — it is '
                  'never rebuilt per employee. Download it here and share '
                  'via WhatsApp, Bluetooth, or any file-sharing method.',
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: _apkUrl,
                  decoration: const InputDecoration(
                    labelText: 'Employee APK download URL',
                    hintText: 'https://…/employee_app.apk',
                    helperText:
                        'Saved per organization. Overrides the build-time EMPLOYEE_APK_URL.',
                  ),
                ),
                const SizedBox(height: 12),
                FilledButton.icon(
                  onPressed: _loaded ? _downloadEmployeeApk : null,
                  icon: const Icon(Icons.download_outlined),
                  label: const Text('Download Employee APK'),
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 12),

        // Organization settings
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text('Organization settings',
                    style: Theme.of(context).textTheme.titleMedium),
                const SizedBox(height: 12),
                TextField(
                  controller: _currency,
                  decoration: const InputDecoration(
                      labelText: 'Currency label (e.g. PKR, Rs)'),
                ),
                const SizedBox(height: 12),
                DropdownButtonFormField<String>(
                  value: _timezone,
                  decoration: const InputDecoration(labelText: 'Timezone'),
                  items: _tzOptions
                      .map((tz) =>
                          DropdownMenuItem(value: tz, child: Text(tz)))
                      .toList(),
                  onChanged: (v) {
                    if (v != null) setState(() => _timezone = v);
                  },
                ),
                const SizedBox(height: 8),
                Text(
                  'The timezone defines which calendar day a punch belongs '
                  'to, especially for offline punches synced later.',
                  style: TextStyle(color: scheme.onSurfaceVariant),
                ),
                if (_error != null) ...[
                  const SizedBox(height: 12),
                  Text(_error!, style: TextStyle(color: scheme.error)),
                ],
                const SizedBox(height: 12),
                FilledButton(
                  onPressed: _saving ? null : _save,
                  child: _saving
                      ? const SizedBox(
                          width: 20,
                          height: 20,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        )
                      : const Text('Save Settings'),
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 12),

        // Management shortcuts
        Card(
          child: Column(
            children: [
              ListTile(
                leading: const Icon(Icons.celebration_outlined),
                title: const Text('Holidays & Leaves'),
                subtitle:
                    const Text('Date holidays and leave approvals'),
                trailing: const Icon(Icons.chevron_right),
                onTap: () => Navigator.push(
                  context,
                  MaterialPageRoute(
                      builder: (_) => const HolidaysLeavesScreen()),
                ),
              ),
              ListTile(
                leading: const Icon(Icons.fact_check_outlined),
                title: const Text('Audit Log'),
                subtitle: const Text(
                    'Who changed what, when, and why'),
                trailing: const Icon(Icons.chevron_right),
                onTap: () => Navigator.push(
                  context,
                  MaterialPageRoute(builder: (_) => const AuditScreen()),
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 20),
        OutlinedButton.icon(
          onPressed: _confirmSignOut,
          icon: const Icon(Icons.logout),
          label: const Text('Sign Out'),
          style: OutlinedButton.styleFrom(
            foregroundColor: scheme.error,
            minimumSize: const Size.fromHeight(52),
          ),
        ),
        const SizedBox(height: 32),
      ],
    );
  }
}
