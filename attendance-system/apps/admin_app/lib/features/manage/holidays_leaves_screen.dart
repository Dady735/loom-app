import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/format.dart';
import '../../providers.dart';

/// Holidays (org-wide or per-employee, one-time or yearly) and leave
/// requests with approve/reject. Weekly offs are configured per employee in
/// the employee form's schedule section.
class HolidaysLeavesScreen extends ConsumerStatefulWidget {
  const HolidaysLeavesScreen({super.key});

  @override
  ConsumerState<HolidaysLeavesScreen> createState() =>
      _HolidaysLeavesScreenState();
}

class _HolidaysLeavesScreenState extends ConsumerState<HolidaysLeavesScreen>
    with SingleTickerProviderStateMixin {
  late final TabController _tabs =
      TabController(length: 2, vsync: this);

  @override
  void dispose() {
    _tabs.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('Holidays & Leaves'),
        bottom: TabBar(
          controller: _tabs,
          tabs: const [
            Tab(icon: Icon(Icons.celebration_outlined), text: 'Holidays'),
            Tab(icon: Icon(Icons.event_note_outlined), text: 'Leaves'),
          ],
        ),
      ),
      body: TabBarView(
        controller: _tabs,
        children: const [_HolidaysTab(), _LeavesTab()],
      ),
    );
  }
}

class _HolidaysTab extends ConsumerWidget {
  const _HolidaysTab();

  Future<void> _addDialog(BuildContext context, WidgetRef ref) async {
    final session = ref.read(sessionProvider).asData?.value;
    if (session == null) return;
    final employees = await ref
        .read(adminServiceProvider)
        .listEmployees(session.organizationId);
    if (!context.mounted) return;

    final nameController = TextEditingController();
    DateTime date = DateTime.now();
    String? employeeId; // null = all employees
    bool recurring = false;

    final saved = await showDialog<bool>(
      context: context,
      builder: (dialogContext) {
        return StatefulBuilder(
          builder: (context, setDialogState) {
            return AlertDialog(
              title: const Text('Add holiday'),
              content: SingleChildScrollView(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    TextField(
                      controller: nameController,
                      decoration: const InputDecoration(
                          labelText: 'Holiday name *'),
                    ),
                    ListTile(
                      contentPadding: EdgeInsets.zero,
                      title: Text(fmtDate(date)),
                      subtitle: const Text('Date'),
                      trailing: const Icon(Icons.calendar_today_outlined),
                      onTap: () async {
                        final picked = await showDatePicker(
                          context: context,
                          initialDate: date,
                          firstDate: DateTime(2020),
                          lastDate: DateTime(2100),
                        );
                        if (picked != null) {
                          setDialogState(() => date = picked);
                        }
                      },
                    ),
                    DropdownButtonFormField<String?>(
                      value: employeeId,
                      decoration: const InputDecoration(
                          labelText: 'Applies to'),
                      items: [
                        const DropdownMenuItem(
                            value: null, child: Text('All employees')),
                        ...employees.map((e) => DropdownMenuItem(
                            value: e.id,
                            child: Text('${e.fullName} (${e.employeeCode})'))),
                      ],
                      onChanged: (v) =>
                          setDialogState(() => employeeId = v),
                    ),
                    SwitchListTile(
                      contentPadding: EdgeInsets.zero,
                      title: const Text('Repeat every year'),
                      value: recurring,
                      onChanged: (v) =>
                          setDialogState(() => recurring = v),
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
                  onPressed: () {
                    if (nameController.text.trim().isEmpty) return;
                    Navigator.pop(dialogContext, true);
                  },
                  child: const Text('Add Holiday'),
                ),
              ],
            );
          },
        );
      },
    );
    if (saved != true || !mounted(context)) return;
    try {
      await ref.read(adminServiceProvider).addHoliday(
            organizationId: session.organizationId,
            actorId: session.profileId,
            date: date,
            name: nameController.text,
            employeeId: employeeId,
            recurringYearly: recurring,
          );
      bumpRefresh(ref);
      if (!context.mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
            content: Text(
                'Holiday added. It will not count as absence and will not '
                'generate absent deductions.')),
      );
    } catch (e) {
      if (!context.mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Failed: $e')),
      );
    }
  }

  bool mounted(BuildContext context) => context.mounted;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    ref.watch(refreshTickProvider);
    final session = ref.watch(sessionProvider).asData?.value;
    if (session == null) return const Center(child: Text('Not signed in.'));
    final service = ref.read(adminServiceProvider);

    return FutureBuilder(
      future: () async {
        final holidays = await service.listHolidays(session.organizationId);
        final employees = await service.listEmployees(session.organizationId);
        return (holidays, {for (final e in employees) e.id: e});
      }(),
      builder: (context, snapshot) {
        if (snapshot.connectionState == ConnectionState.waiting) {
          return const Center(child: CircularProgressIndicator());
        }
        if (snapshot.hasError) {
          return Center(
              child: Text('Could not load holidays:\n${snapshot.error}'));
        }
        final (holidays, byId) = snapshot.data!;
        return Scaffold(
          floatingActionButton: FloatingActionButton.extended(
            onPressed: () => _addDialog(context, ref),
            icon: const Icon(Icons.add),
            label: const Text('Add Holiday'),
          ),
          body: holidays.isEmpty
              ? const Center(
                  child: Padding(
                    padding: EdgeInsets.all(24),
                    child: Text(
                      'No holidays configured yet.\n\n'
                      'Weekly offs are set per employee (Employee form → '
                      'Work schedule). Use this screen for date-specific '
                      'holidays for everyone or for one employee.',
                      textAlign: TextAlign.center,
                    ),
                  ),
                )
              : ListView.separated(
                  padding: const EdgeInsets.all(16),
                  itemCount: holidays.length,
                  separatorBuilder: (_, __) => const SizedBox(height: 8),
                  itemBuilder: (context, index) {
                    final h = holidays[index];
                    final emp = h.employeeId == null
                        ? 'All employees'
                        : (byId[h.employeeId]?.fullName ?? 'Employee');
                    return Card(
                      child: ListTile(
                        leading: const Icon(Icons.celebration_outlined),
                        title: Text(h.name),
                        subtitle: Text(
                            '${fmtDate(h.date)} · $emp${h.isRecurringYearly ? ' · Yearly' : ''}'),
                        trailing: IconButton(
                          icon: const Icon(Icons.delete_outline),
                          tooltip: 'Delete holiday',
                          onPressed: () async {
                            final confirmed = await showDialog<bool>(
                              context: context,
                              builder: (context) => AlertDialog(
                                title: const Text('Delete holiday?'),
                                content: Text(
                                    '"${h.name}" on ${fmtDateShort(h.date)} will be removed. '
                                    'Affected days may become absences in payroll.'),
                                actions: [
                                  TextButton(
                                    onPressed: () =>
                                        Navigator.pop(context, false),
                                    child: const Text('Cancel'),
                                  ),
                                  FilledButton(
                                    onPressed: () =>
                                        Navigator.pop(context, true),
                                    child: const Text('Delete'),
                                  ),
                                ],
                              ),
                            );
                            if (confirmed != true || !context.mounted) return;
                            await service.deleteHoliday(
                              organizationId: session.organizationId,
                              actorId: session.profileId,
                              holiday: h,
                            );
                            bumpRefresh(ref);
                          },
                        ),
                      ),
                    );
                  },
                ),
        );
      },
    );
  }
}

class _LeavesTab extends ConsumerWidget {
  const _LeavesTab();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    ref.watch(refreshTickProvider);
    final session = ref.watch(sessionProvider).asData?.value;
    if (session == null) return const Center(child: Text('Not signed in.'));
    final service = ref.read(adminServiceProvider);

    return FutureBuilder(
      future: () async {
        final leaves = await service.listLeaves(session.organizationId);
        final employees = await service.listEmployees(session.organizationId);
        return (leaves, {for (final e in employees) e.id: e});
      }(),
      builder: (context, snapshot) {
        if (snapshot.connectionState == ConnectionState.waiting) {
          return const Center(child: CircularProgressIndicator());
        }
        if (snapshot.hasError) {
          return Center(
              child: Text('Could not load leaves:\n${snapshot.error}'));
        }
        final (leaves, byId) = snapshot.data!;
        if (leaves.isEmpty) {
          return const Center(
            child: Padding(
              padding: EdgeInsets.all(24),
              child: Text(
                'No leave requests yet.\n\n'
                'Employees can request leave from the Employee app, and you '
                'can also mark approved leave from Attendance → Mark Day.',
                textAlign: TextAlign.center,
              ),
            ),
          );
        }
        return ListView.separated(
          padding: const EdgeInsets.all(16),
          itemCount: leaves.length,
          separatorBuilder: (_, __) => const SizedBox(height: 8),
          itemBuilder: (context, index) {
            final leave = leaves[index];
            final emp = byId[leave.employeeId];
            final scheme = Theme.of(context).colorScheme;
            return Card(
              child: Padding(
                padding: const EdgeInsets.all(14),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Text(
                            emp?.fullName ?? 'Employee',
                            style: const TextStyle(
                                fontWeight: FontWeight.w700),
                          ),
                        ),
                        Chip(
                          label: Text(leave.status.toUpperCase()),
                          visualDensity: VisualDensity.compact,
                          backgroundColor: leave.status == 'approved'
                              ? scheme.primaryContainer
                              : leave.status == 'rejected'
                                  ? scheme.errorContainer
                                  : scheme.tertiaryContainer,
                        ),
                      ],
                    ),
                    const SizedBox(height: 4),
                    Text(
                        '${fmtDateShort(leave.startDate)} – ${fmtDateShort(leave.endDate)} · ${leave.leaveType}'),
                    if (leave.reason != null &&
                        leave.reason!.isNotEmpty) ...[
                      const SizedBox(height: 4),
                      Text(leave.reason!),
                    ],
                    if (leave.status == 'pending') ...[
                      const SizedBox(height: 10),
                      Row(
                        children: [
                          Expanded(
                            child: FilledButton(
                              onPressed: () async {
                                await service.setLeaveStatus(
                                  organizationId: session.organizationId,
                                  actorId: session.profileId,
                                  leave: leave,
                                  status: 'approved',
                                );
                                bumpRefresh(ref);
                              },
                              child: const Text('Approve'),
                            ),
                          ),
                          const SizedBox(width: 8),
                          Expanded(
                            child: OutlinedButton(
                              onPressed: () async {
                                await service.setLeaveStatus(
                                  organizationId: session.organizationId,
                                  actorId: session.profileId,
                                  leave: leave,
                                  status: 'rejected',
                                );
                                bumpRefresh(ref);
                              },
                              child: const Text('Reject'),
                            ),
                          ),
                        ],
                      ),
                    ],
                  ],
                ),
              ),
            );
          },
        );
      },
    );
  }
}
