import 'package:attendance_core/attendance_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/format.dart';
import '../../providers.dart';
import '../attendance/attendance_screen.dart';
import 'employee_form_screen.dart';
import 'policy_fields.dart';

class EmployeeDetailScreen extends ConsumerStatefulWidget {
  final String employeeId;
  const EmployeeDetailScreen({super.key, required this.employeeId});

  @override
  ConsumerState<EmployeeDetailScreen> createState() =>
      _EmployeeDetailScreenState();
}

class _EmployeeDetailScreenState extends ConsumerState<EmployeeDetailScreen> {
  Future<void> _toggleActive(EmployeeRecord employee) async {
    final session = ref.read(sessionProvider).asData?.value;
    if (session == null) return;
    final activating = !employee.isActive;
    final reasonController = TextEditingController();
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(activating ? 'Activate employee?' : 'Deactivate employee?'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(activating
                ? '${employee.fullName} will be able to sign in again with the same Employee ID and password.'
                : '${employee.fullName} will no longer be able to sign in or access any data. History is preserved and this can be undone.'),
            const SizedBox(height: 12),
            TextField(
              controller: reasonController,
              decoration: const InputDecoration(
                  labelText: 'Reason (for audit log)'),
            ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: Text(activating ? 'Activate' : 'Deactivate'),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;
    try {
      await ref.read(adminServiceProvider).setEmployeeActive(
            organizationId: session.organizationId,
            actorId: session.profileId,
            employee: employee,
            active: activating,
            reason: reasonController.text.trim().isEmpty
                ? null
                : reasonController.text.trim(),
          );
      if (!mounted) return;
      bumpRefresh(ref);
      setState(() {});
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
            content: Text(
                activating ? 'Employee activated.' : 'Employee deactivated.')),
      );
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Failed: $e')),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    ref.watch(refreshTickProvider);
    final service = ref.read(adminServiceProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('Employee Profile')),
      body: FutureBuilder(
        future: () async {
          final employee = await service.getEmployee(widget.employeeId);
          final schedule = await service.getSchedule(widget.employeeId);
          final salary = await service.getSalarySetting(widget.employeeId);
          return (employee, schedule, salary);
        }(),
        builder: (context, snapshot) {
          if (snapshot.connectionState == ConnectionState.waiting) {
            return const Center(child: CircularProgressIndicator());
          }
          if (snapshot.hasError || snapshot.data?.$1 == null) {
            return Center(
                child: Text('Could not load employee:\n${snapshot.error ?? 'not found'}'));
          }
          final (employee, schedule, salary) = snapshot.data!;
          final e = employee!;
          final scheme = Theme.of(context).colorScheme;
          return ListView(
            padding: const EdgeInsets.all(16),
            children: [
              Row(
                children: [
                  CircleAvatar(
                    radius: 30,
                    child: Text(e.fullName.isEmpty
                        ? '?'
                        : e.fullName.characters.first.toUpperCase()),
                  ),
                  const SizedBox(width: 16),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(e.fullName,
                            style: Theme.of(context)
                                .textTheme
                                .titleLarge
                                ?.copyWith(fontWeight: FontWeight.bold)),
                        Text('${e.employeeCode} · ${e.employmentStatus}'),
                      ],
                    ),
                  ),
                  Chip(
                      label: Text(
                          e.isActive ? 'Active' : 'Inactive')),
                ],
              ),
              const SizedBox(height: 20),
              _Card('Details', [
                _Row('Employee ID', e.employeeCode),
                _Row('Phone', e.phone ?? '—'),
                _Row(
                    'Joining date',
                    e.joiningDate == null
                        ? '—'
                        : fmtDateShort(e.joiningDate!)),
                _Row('Employment status', e.employmentStatus),
              ]),
              const SizedBox(height: 12),
              _Card('Work schedule', [
                if (schedule == null)
                  const Text('No schedule configured.')
                else ...[
                  _Row(
                      'Shift',
                      '${fmtShiftTime(schedule.startMinutes)} – ${fmtShiftTime(schedule.endMinutes)}'),
                  _Row('Grace period', '${schedule.graceMinutes} min'),
                  _Row(
                      'Weekly off',
                      schedule.weeklyOffDays.isEmpty
                          ? 'None'
                          : (schedule.weeklyOffDays.toList()..sort())
                              .map((d) => weekDayNames[d])
                              .join(', ')),
                ],
              ]),
              const SizedBox(height: 12),
              _Card('Salary settings (admin only)', [
                if (salary == null)
                  const Text('No salary settings configured.')
                else ...[
                  _Row('Type', _salaryTypeLabel(salary.settings.salaryType)),
                  if (salary.settings.salaryType == SalaryType.monthly)
                    _Row('Monthly salary',
                        fmtMoney(salary.settings.monthlySalary)),
                  if (salary.settings.salaryType == SalaryType.daily)
                    _Row('Daily wage', fmtMoney(salary.settings.dailyWage)),
                  if (salary.settings.salaryType == SalaryType.hourly)
                    _Row('Hourly wage', fmtMoney(salary.settings.hourlyWage)),
                  _Row('Late policy',
                      '${policyLabels[salary.settings.latePolicy]} (${fmtMoney(salary.settings.latePenaltyAmount)})'),
                  _Row('Early departure policy',
                      '${policyLabels[salary.settings.earlyDeparturePolicy]} (${fmtMoney(salary.settings.earlyDeparturePenaltyAmount)})'),
                  _Row('Approved leave rule',
                      _leaveRuleLabel(salary.settings.leaveRule)),
                  _Row('Overtime',
                      salary.settings.enableOvertime ? 'Enabled ×${salary.settings.overtimeMultiplier}' : 'Disabled'),
                ],
                const SizedBox(height: 4),
                Text('Employees cannot see any of this (RLS-enforced).',
                    style: TextStyle(
                        color: scheme.onSurfaceVariant, fontSize: 12)),
              ]),
              const SizedBox(height: 20),
              FilledButton.icon(
                onPressed: () async {
                  await Navigator.push(
                    context,
                    MaterialPageRoute(
                      builder: (_) =>
                          EmployeeFormScreen(employeeId: e.id),
                    ),
                  );
                  if (!mounted) return;
                  bumpRefresh(ref);
                  setState(() {});
                },
                icon: const Icon(Icons.edit_outlined),
                label: const Text('Edit Employee'),
              ),
              const SizedBox(height: 10),
              OutlinedButton.icon(
                onPressed: () => Navigator.push(
                  context,
                  MaterialPageRoute(
                    builder: (_) => AttendanceManagementScreen(
                      initialEmployeeId: e.id,
                      initialEmployeeName: e.fullName,
                    ),
                  ),
                ),
                icon: const Icon(Icons.calendar_month_outlined),
                label: const Text('View Attendance'),
              ),
              const SizedBox(height: 10),
              OutlinedButton.icon(
                onPressed: () => _toggleActive(e),
                icon: Icon(e.isActive
                    ? Icons.block_outlined
                    : Icons.check_circle_outline),
                label: Text(
                    e.isActive ? 'Deactivate Employee' : 'Activate Employee'),
                style: OutlinedButton.styleFrom(
                    foregroundColor: scheme.error),
              ),
              const SizedBox(height: 32),
            ],
          );
        },
      ),
    );
  }

  String _salaryTypeLabel(SalaryType t) => switch (t) {
        SalaryType.monthly => 'Monthly fixed salary',
        SalaryType.daily => 'Daily wage',
        SalaryType.hourly => 'Hourly wage',
      };

  String _leaveRuleLabel(LeaveDeductionRule r) => switch (r) {
        LeaveDeductionRule.paid => 'Paid (no deduction)',
        LeaveDeductionRule.unpaid => 'Unpaid (full day deducted)',
        LeaveDeductionRule.half => 'Half pay',
      };
}

class _Card extends StatelessWidget {
  final String title;
  final List<Widget> children;
  const _Card(this.title, this.children);

  @override
  Widget build(BuildContext context) {
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(title, style: Theme.of(context).textTheme.titleMedium),
            const SizedBox(height: 10),
            ...children,
          ],
        ),
      ),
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
          Flexible(
              child: Text(value,
                  textAlign: TextAlign.end,
                  style: const TextStyle(fontWeight: FontWeight.w600))),
        ],
      ),
    );
  }
}
