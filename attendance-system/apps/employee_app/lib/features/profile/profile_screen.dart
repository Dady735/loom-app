import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/format.dart';
import '../../core/local_attendance.dart';
import '../../providers.dart';

/// Employee profile + assigned shift + sign-out. Deliberately contains NO
/// salary information.
class ProfileScreen extends ConsumerWidget {
  const ProfileScreen({super.key});

  Future<void> _requestLeave(BuildContext context, WidgetRef ref) async {
    final session = ref.read(sessionProvider).asData?.value;
    if (session == null) return;
    DateTime start = DateTime.now();
    DateTime end = DateTime.now();
    String leaveType = 'Casual';
    final reasonController = TextEditingController();

    final saved = await showDialog<bool>(
      context: context,
      builder: (dialogContext) {
        return StatefulBuilder(
          builder: (context, setDialogState) {
            return AlertDialog(
              title: const Text('Request Leave'),
              content: SingleChildScrollView(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    ListTile(
                      contentPadding: EdgeInsets.zero,
                      title: Text('From: ${fmtDateShort(start)}'),
                      trailing: const Icon(Icons.calendar_today_outlined),
                      onTap: () async {
                        final picked = await showDatePicker(
                          context: context,
                          initialDate: start,
                          firstDate: DateTime.now(),
                          lastDate: DateTime(2100),
                        );
                        if (picked != null) {
                          setDialogState(() {
                            start = picked;
                            if (end.isBefore(start)) end = start;
                          });
                        }
                      },
                    ),
                    ListTile(
                      contentPadding: EdgeInsets.zero,
                      title: Text('To: ${fmtDateShort(end)}'),
                      trailing: const Icon(Icons.calendar_today_outlined),
                      onTap: () async {
                        final picked = await showDatePicker(
                          context: context,
                          initialDate: end,
                          firstDate: start,
                          lastDate: DateTime(2100),
                        );
                        if (picked != null) {
                          setDialogState(() => end = picked);
                        }
                      },
                    ),
                    DropdownButtonFormField<String>(
                      value: leaveType,
                      decoration: const InputDecoration(labelText: 'Type'),
                      items: const ['Casual', 'Sick', 'Annual', 'Other']
                          .map((t) => DropdownMenuItem(value: t, child: Text(t)))
                          .toList(),
                      onChanged: (v) {
                        if (v != null) setDialogState(() => leaveType = v);
                      },
                    ),
                    const SizedBox(height: 12),
                    TextField(
                      controller: reasonController,
                      decoration: const InputDecoration(
                          labelText: 'Reason (optional)'),
                    ),
                  ],
                ),
              ),
              actions: [
                TextButton(
                  onPressed: () => Navigator.pop(dialogContext, false),
                  child: const Text('Cancel'),
                ),
                FilledButton(
                  onPressed: () => Navigator.pop(dialogContext, true),
                  child: const Text('Send Request'),
                ),
              ],
            );
          },
        );
      },
    );
    if (saved != true || !context.mounted) return;
    try {
      await ref.read(supabaseProvider).from('leaves').insert({
        'organization_id': session.organizationId,
        'employee_id': session.employeeId,
        'start_date': dateKey(start),
        'end_date': dateKey(end),
        'leave_type': leaveType,
        'status': 'pending',
        'reason': reasonController.text.trim().isEmpty
            ? null
            : reasonController.text.trim(),
      });
      if (!context.mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
            content: Text('Leave request sent to your administrator.')),
      );
    } catch (e) {
      if (!context.mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Could not send request: $e')),
      );
    }
  }

  Future<void> _confirmSignOut(BuildContext context, WidgetRef ref) async {
    final pending =
        await ref.read(localDbProvider).pendingCount(
              ref.read(sessionProvider).asData?.value?.employeeId ?? '',
            );
    if (!context.mounted) return;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Sign out?'),
        content: Text(pending > 0
            ? 'You have $pending punch(es) not yet synced. They stay saved '
                'on this device and will sync after you sign in again with '
                'internet access. Sign out anyway?'
            : 'You will be signed out of the attendance app.'),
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
  Widget build(BuildContext context, WidgetRef ref) {
    ref.watch(refreshTickProvider);
    final session = ref.watch(sessionProvider).asData?.value;
    if (session == null) return const Center(child: Text('Not signed in.'));
    final scheme = Theme.of(context).colorScheme;

    return ListView(
      padding: const EdgeInsets.all(20),
      children: [
        Center(
          child: CircleAvatar(
            radius: 36,
            backgroundColor: scheme.primaryContainer,
            child: Text(
              session.fullName.isEmpty
                  ? '?'
                  : session.fullName.characters.first.toUpperCase(),
              style: Theme.of(context).textTheme.headlineMedium,
            ),
          ),
        ),
        const SizedBox(height: 12),
        Center(
          child: Text(session.fullName,
              style: Theme.of(context)
                  .textTheme
                  .titleLarge
                  ?.copyWith(fontWeight: FontWeight.bold)),
        ),
        Center(
          child: Text('${session.employeeCode} · ${session.orgCode}',
              style: TextStyle(color: scheme.onSurfaceVariant)),
        ),
        if (session.isOfflineMode) ...[
          const SizedBox(height: 8),
          const Center(
            child: Chip(
              avatar: Icon(Icons.cloud_off_outlined, size: 18),
              label: Text('Offline mode'),
            ),
          ),
        ],
        const SizedBox(height: 24),
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('My shift',
                    style: Theme.of(context).textTheme.titleMedium),
                const SizedBox(height: 10),
                FutureBuilder(
                  future: cachedShift(ref.read(localDbProvider)),
                  builder: (context, snapshot) {
                    final shift = snapshot.data;
                    if (shift == null) {
                      return const Text('Loading shift…');
                    }
                    final off = shift.weeklyOffDays.isEmpty
                        ? 'None'
                        : (shift.weeklyOffDays.toList()..sort())
                            .map((d) => weekDayNames[d])
                            .join(', ');
                    return Column(
                      children: [
                        _Row('Shift',
                            '${fmtShiftTime(shift.startMinutes)} – ${fmtShiftTime(shift.endMinutes)}'),
                        _Row('Grace period', '${shift.graceMinutes} min'),
                        _Row('Weekly off', off),
                      ],
                    );
                  },
                ),
                const SizedBox(height: 6),
                Text(
                  'Your shift is set by your administrator. Punches outside '
                  'this shift are still recorded; late/early minutes are '
                  'calculated against it.',
                  style: TextStyle(color: scheme.onSurfaceVariant),
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 16),
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text('Leave',
                    style: Theme.of(context).textTheme.titleMedium),
                const SizedBox(height: 6),
                const Text(
                    'Request leave for approval by your administrator. '
                    'Approved leave follows the salary rule set by your '
                    'admin (paid / unpaid / half — visible only to them).'),
                const SizedBox(height: 12),
                OutlinedButton.icon(
                  onPressed: session.isOfflineMode
                      ? null
                      : () => _requestLeave(context, ref),
                  icon: const Icon(Icons.event_available_outlined),
                  label: const Text('Request Leave'),
                ),
                if (session.isOfflineMode)
                  const Padding(
                    padding: EdgeInsets.only(top: 8),
                    child: Text(
                        'Leave requests need an internet connection.'),
                  ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 24),
        OutlinedButton.icon(
          onPressed: () => _confirmSignOut(context, ref),
          icon: const Icon(Icons.logout),
          label: const Text('Sign Out'),
          style: OutlinedButton.styleFrom(
            foregroundColor: scheme.error,
            minimumSize: const Size.fromHeight(52),
          ),
        ),
        const SizedBox(height: 12),
        Text(
          'Salary details are visible only to administrators in the '
          'Admin app.',
          textAlign: TextAlign.center,
          style: Theme.of(context)
              .textTheme
              .bodySmall
              ?.copyWith(color: scheme.onSurfaceVariant),
        ),
      ],
    );
  }
}

class _Row extends StatelessWidget {
  final String label;
  final String value;
  const _Row(this.label, this.value);

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Text(label,
              style: TextStyle(
                  color: Theme.of(context).colorScheme.onSurfaceVariant)),
          Text(value, style: const TextStyle(fontWeight: FontWeight.w600)),
        ],
      ),
    );
  }
}
