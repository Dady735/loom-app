import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/format.dart';
import '../../core/local_attendance.dart';
import '../../core/session.dart';
import '../../providers.dart';

/// Employee dashboard: identity, live clock, today's status, the two punch
/// buttons, today's + monthly working hours, and sync status.
class TodayScreen extends ConsumerStatefulWidget {
  const TodayScreen({super.key});

  @override
  ConsumerState<TodayScreen> createState() => _TodayScreenState();
}

class _TodayScreenState extends ConsumerState<TodayScreen> {
  Timer? _clock;
  DateTime _now = DateTime.now();

  @override
  void initState() {
    super.initState();
    _clock = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted) setState(() => _now = DateTime.now());
    });
  }

  @override
  void dispose() {
    _clock?.cancel();
    super.dispose();
  }

  Future<void> _punch(String eventType) async {
    final label = eventType == 'time_in' ? 'Time In' : 'Time Out';
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text('Mark $label?'),
        content: Text(
            'Current time: ${fmtTime(DateTime.now())}. Punches cannot be '
            'edited from this app.'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: Text('Mark $label'),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;
    final error = await recordPunch(ref, eventType);
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(error ?? '$label marked at ${fmtClock(DateTime.now())}.'),
        backgroundColor: error != null
            ? Theme.of(context).colorScheme.error
            : null,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final session =
        ref.watch(sessionProvider).asData?.value ?? const EmployeeSession(
              profileId: '',
              employeeId: '',
              organizationId: '',
              orgCode: '',
              fullName: '',
              employeeCode: '',
              isOfflineMode: true,
            );
    final todayAsync = ref.watch(todayProvider);
    final sync = ref.watch(syncStateProvider);
    final scheme = Theme.of(context).colorScheme;

    return RefreshIndicator(
      onRefresh: () async {
        await ref.read(syncStateProvider.notifier).syncNow();
        ref.read(refreshTickProvider.notifier).state++;
      },
      child: ListView(
        padding: const EdgeInsets.all(20),
        children: [
          Text('Hello, ${session.fullName}',
              style: Theme.of(context)
                  .textTheme
                  .headlineSmall
                  ?.copyWith(fontWeight: FontWeight.bold)),
          const SizedBox(height: 4),
          Text('${session.employeeCode}  ·  ${session.orgCode}',
              style: TextStyle(color: scheme.onSurfaceVariant)),
          if (session.isOfflineMode) ...[
            const SizedBox(height: 8),
            Chip(
              avatar: const Icon(Icons.cloud_off_outlined, size: 18),
              label: const Text('Offline mode — punches save on this device'),
              backgroundColor: scheme.tertiaryContainer,
            ),
          ],
          const SizedBox(height: 20),

          // Live clock card
          Card(
            child: Padding(
              padding: const EdgeInsets.all(20),
              child: Column(
                children: [
                  Text(fmtDate(_now),
                      style: Theme.of(context).textTheme.titleMedium),
                  const SizedBox(height: 4),
                  Text(fmtClock(_now),
                      style: Theme.of(context)
                          .textTheme
                          .displaySmall
                          ?.copyWith(fontWeight: FontWeight.bold)),
                  const SizedBox(height: 12),
                  todayAsync.when(
                    loading: () => const LinearProgressIndicator(),
                    error: (e, _) => Text('Could not load today: $e'),
                    data: (today) {
                      final status = today?.computation.status ?? 'absent';
                      return Chip(
                        label: Text('Status: ${statusLabel(status)}'),
                        backgroundColor: scheme.primaryContainer,
                      );
                    },
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 16),

          // Punch buttons
          todayAsync.when(
            loading: () => const Center(child: CircularProgressIndicator()),
            error: (e, _) => Text('Error: $e'),
            data: (today) {
              final hasIn = today?.timeIn != null;
              final hasOut = today?.timeOut != null;
              return Row(
                children: [
                  Expanded(
                    child: FilledButton.icon(
                      onPressed: hasIn ? null : () => _punch('time_in'),
                      icon: const Icon(Icons.login),
                      label: Text(hasIn
                          ? 'In ${fmtTime(today?.timeIn)}'
                          : 'TIME IN'),
                      style: FilledButton.styleFrom(
                        minimumSize: const Size.fromHeight(64),
                        backgroundColor: scheme.primary,
                      ),
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: FilledButton.icon(
                      onPressed: (!hasIn || hasOut)
                          ? null
                          : () => _punch('time_out'),
                      icon: const Icon(Icons.logout),
                      label: Text(
                          hasOut ? 'Out ${fmtTime(today?.timeOut)}' : 'TIME OUT'),
                      style: FilledButton.styleFrom(
                        minimumSize: const Size.fromHeight(64),
                        backgroundColor: scheme.secondary,
                      ),
                    ),
                  ),
                ],
              );
            },
          ),
          const SizedBox(height: 8),
          Text(
            'Time In is disabled after you have punched in; Time Out is '
            'disabled until you punch in. Duplicate punches are prevented.',
            style: Theme.of(context)
                .textTheme
                .bodySmall
                ?.copyWith(color: scheme.onSurfaceVariant),
          ),
          const SizedBox(height: 20),

          // Today + monthly summary
          todayAsync.when(
            loading: () => const SizedBox.shrink(),
            error: (_, __) => const SizedBox.shrink(),
            data: (today) => Card(
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text("Today's working hours",
                        style: Theme.of(context).textTheme.titleMedium),
                    const SizedBox(height: 8),
                    _InfoRow('Time In', fmtTime(today?.timeIn)),
                    _InfoRow('Time Out', fmtTime(today?.timeOut)),
                    _InfoRow('Working hours',
                        fmtDuration(today?.computation.workingMinutes ?? 0)),
                    _InfoRow('Late by',
                        fmtDuration(today?.computation.lateMinutes ?? 0)),
                    _InfoRow(
                        'Early departure',
                        fmtDuration(
                            today?.computation.earlyDepartureMinutes ?? 0)),
                  ],
                ),
              ),
            ),
          ),
          const SizedBox(height: 12),
          _MonthlySummaryCard(session: session),

          // Sync status
          const SizedBox(height: 12),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Icon(
                        sync.pendingCount > 0
                            ? Icons.sync_problem_outlined
                            : Icons.cloud_done_outlined,
                        color: sync.pendingCount > 0
                            ? scheme.tertiary
                            : scheme.primary,
                      ),
                      const SizedBox(width: 8),
                      Text('Sync status',
                          style: Theme.of(context).textTheme.titleMedium),
                      const Spacer(),
                      if (sync.isSyncing)
                        const SizedBox(
                          width: 18,
                          height: 18,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        )
                      else
                        TextButton.icon(
                          onPressed: session.isOfflineMode
                              ? null
                              : () =>
                                  ref.read(syncStateProvider.notifier).syncNow(),
                          icon: const Icon(Icons.sync),
                          label: const Text('Sync now'),
                        ),
                    ],
                  ),
                  const SizedBox(height: 8),
                  Text(sync.pendingCount == 0
                      ? 'All punches are synced.'
                      : '${sync.pendingCount} punch(es) waiting to sync. '
                          'They are stored safely on this device and will '
                          'sync automatically when internet returns.'),
                  if (sync.lastSyncAt != null)
                    Text('Last sync: ${fmtClock(sync.lastSyncAt!)}',
                        style: Theme.of(context).textTheme.bodySmall),
                  if (sync.lastError != null) ...[
                    const SizedBox(height: 6),
                    Text(sync.lastError!,
                        style: TextStyle(color: scheme.error)),
                  ],
                ],
              ),
            ),
          ),
          const SizedBox(height: 80),
        ],
      ),
    );
  }
}

class _InfoRow extends StatelessWidget {
  final String label;
  final String value;
  const _InfoRow(this.label, this.value);

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 3),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Text(label, style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant)),
          Text(value, style: const TextStyle(fontWeight: FontWeight.w600)),
        ],
      ),
    );
  }
}

class _MonthlySummaryCard extends ConsumerWidget {
  final EmployeeSession session;
  const _MonthlySummaryCard({required this.session});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    ref.watch(refreshTickProvider);
    return FutureBuilder<List<LocalDayView>>(
      future: loadLocalHistory(ref.read(localDbProvider), session.employeeId),
      builder: (context, snapshot) {
        final now = DateTime.now();
        var present = 0;
        var absent = 0;
        var lateCount = 0;
        var minutes = 0;
        for (final day in (snapshot.data ?? const <LocalDayView>[])) {
          if (day.date.year != now.year || day.date.month != now.month) {
            continue;
          }
          final s = day.computation.status;
          if (s == 'present' || s == 'late' || s == 'incomplete') present++;
          if (s == 'absent') absent++;
          if (day.computation.lateMinutes > 0) lateCount++;
          minutes += day.computation.workingMinutes;
        }
        return Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('This month',
                    style: Theme.of(context).textTheme.titleMedium),
                const SizedBox(height: 8),
                _InfoRow('Days present', '$present'),
                _InfoRow('Days absent (recorded)', '$absent'),
                _InfoRow('Late arrivals', '$lateCount'),
                _InfoRow('Working hours', fmtDuration(minutes)),
              ],
            ),
          ),
        );
      },
    );
  }
}
