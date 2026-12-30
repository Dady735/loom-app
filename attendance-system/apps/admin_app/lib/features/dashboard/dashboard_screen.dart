import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/admin_service.dart';
import '../../core/format.dart';
import '../../providers.dart';

/// Admin dashboard: workforce counts for today, monthly payroll total
/// (from saved salary records), and this month's attendance summary.
class DashboardScreen extends ConsumerWidget {
  final void Function(int tabIndex) onNavigateTab;
  const DashboardScreen({super.key, required this.onNavigateTab});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    ref.watch(refreshTickProvider);
    final session = ref.watch(sessionProvider).asData?.value;
    if (session == null) return const Center(child: Text('Not signed in.'));

    return FutureBuilder<DashboardStats>(
      future: ref
          .read(adminServiceProvider)
          .dashboardStats(session.organizationId),
      builder: (context, snapshot) {
        if (snapshot.connectionState == ConnectionState.waiting) {
          return const Center(child: CircularProgressIndicator());
        }
        if (snapshot.hasError) {
          return _ErrorState(
            message: snapshot.error.toString(),
            onRetry: () => bumpRefresh(ref),
          );
        }
        final s = snapshot.data!;
        final scheme = Theme.of(context).colorScheme;
        return RefreshIndicator(
          onRefresh: () async => bumpRefresh(ref),
          child: ListView(
            padding: const EdgeInsets.all(16),
            children: [
              Text(
                'Welcome${session.fullName.isEmpty ? '' : ', ${session.fullName}'}',
                style: Theme.of(context)
                    .textTheme
                    .titleLarge
                    ?.copyWith(fontWeight: FontWeight.bold),
              ),
              Text(
                '${session.orgName} (${session.orgCode}) · ${fmtDate(DateTime.now())}',
                style: TextStyle(color: scheme.onSurfaceVariant),
              ),
              const SizedBox(height: 16),
              _StatGrid(stats: s, onNavigateTab: onNavigateTab),
              const SizedBox(height: 16),
              Card(
                child: Padding(
                  padding: const EdgeInsets.all(16),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text('Monthly payroll',
                          style: Theme.of(context).textTheme.titleMedium),
                      const SizedBox(height: 8),
                      Text(
                        s.monthlyPayrollSaved
                            ? fmtMoney(s.monthlyPayroll)
                            : 'Not calculated yet',
                        style: Theme.of(context)
                            .textTheme
                            .headlineSmall
                            ?.copyWith(fontWeight: FontWeight.bold),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        s.monthlyPayrollSaved
                            ? 'Total final salary from saved payroll records for ${fmtMonth(DateTime.now())}.'
                            : 'Open the Payroll tab, compute, and save this month\'s payroll.',
                        style: TextStyle(color: scheme.onSurfaceVariant),
                      ),
                      const SizedBox(height: 8),
                      FilledButton.tonal(
                        onPressed: () => onNavigateTab(3), // Payroll tab
                        child: const Text('Open Payroll'),
                      ),
                    ],
                  ),
                ),
              ),
              const SizedBox(height: 12),
              Card(
                child: Padding(
                  padding: const EdgeInsets.all(16),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text('Attendance summary — this month',
                          style: Theme.of(context).textTheme.titleMedium),
                      const SizedBox(height: 8),
                      _Row('Present records', '${s.monthPresentRecords}'),
                      _Row('Absent records', '${s.monthAbsentRecords}'),
                      _Row('Active employees', '${s.totalEmployees}'),
                    ],
                  ),
                ),
              ),
              const SizedBox(height: 24),
            ],
          ),
        );
      },
    );
  }
}

class _StatGrid extends StatelessWidget {
  final DashboardStats stats;
  final void Function(int tabIndex) onNavigateTab;
  const _StatGrid({required this.stats, required this.onNavigateTab});

  @override
  Widget build(BuildContext context) {
    final items = <(String, int, IconData, int)>[
      ('Total Employees', stats.totalEmployees, Icons.groups_outlined, 1),
      ('Present Today', stats.presentToday, Icons.check_circle_outline, 2),
      ('Absent Today', stats.absentToday, Icons.cancel_outlined, 2),
      ('On Leave Today', stats.onLeaveToday, Icons.event_busy_outlined, 2),
      ('Late Arrivals', stats.lateToday, Icons.schedule_outlined, 2),
      ('Early Departures', stats.earlyDeparturesToday, Icons.logout_outlined, 2),
    ];
    return GridView.count(
      crossAxisCount: 2,
      shrinkWrap: true,
      physics: const NeverScrollableScrollPhysics(),
      mainAxisSpacing: 12,
      crossAxisSpacing: 12,
      childAspectRatio: 1.55,
      children: items.map((item) {
        final (label, value, icon, tab) = item;
        return Card(
          child: InkWell(
            borderRadius: BorderRadius.circular(16),
            onTap: () => onNavigateTab(tab),
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Icon(icon, color: Theme.of(context).colorScheme.primary),
                  const SizedBox(height: 8),
                  Text('$value',
                      style: Theme.of(context)
                          .textTheme
                          .headlineMedium
                          ?.copyWith(fontWeight: FontWeight.bold)),
                  Text(label,
                      style: TextStyle(
                          color: Theme.of(context)
                              .colorScheme
                              .onSurfaceVariant)),
                ],
              ),
            ),
          ),
        );
      }).toList(),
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

class _ErrorState extends StatelessWidget {
  final String message;
  final VoidCallback onRetry;
  const _ErrorState({required this.message, required this.onRetry});

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Icon(Icons.error_outline, size: 48),
            const SizedBox(height: 12),
            Text('Could not load dashboard:\n$message',
                textAlign: TextAlign.center),
            const SizedBox(height: 16),
            FilledButton(onPressed: onRetry, child: const Text('Retry')),
          ],
        ),
      ),
    );
  }
}
