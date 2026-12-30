import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/format.dart';
import '../../core/local_attendance.dart';
import '../../providers.dart';

/// Attendance history from the local store (works fully offline).
/// Salary information is intentionally absent — employees have no access
/// to it (RLS also denies it server-side).
class HistoryScreen extends ConsumerWidget {
  const HistoryScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    ref.watch(refreshTickProvider);
    final session = ref.watch(sessionProvider).asData?.value;
    if (session == null) {
      return const Center(child: Text('Not signed in.'));
    }
    return FutureBuilder<List<LocalDayView>>(
      future: loadLocalHistory(ref.read(localDbProvider), session.employeeId),
      builder: (context, snapshot) {
        if (snapshot.connectionState == ConnectionState.waiting) {
          return const Center(child: CircularProgressIndicator());
        }
        if (snapshot.hasError) {
          return Center(child: Text('Could not load history:\n${snapshot.error}'));
        }
        final days = snapshot.data ?? const <LocalDayView>[];
        if (days.isEmpty) {
          return const _EmptyState(
            icon: Icons.event_busy_outlined,
            title: 'No attendance yet',
            message: 'Your punches will appear here.\n'
                'Tap TIME IN on the Today tab to get started.',
          );
        }
        return RefreshIndicator(
          onRefresh: () async {
            await ref.read(syncStateProvider.notifier).syncNow();
            ref.read(refreshTickProvider.notifier).state++;
          },
          child: ListView.separated(
            padding: const EdgeInsets.all(16),
            itemCount: days.length,
            separatorBuilder: (_, __) => const SizedBox(height: 8),
            itemBuilder: (context, index) {
              final day = days[index];
              final c = day.computation;
              final scheme = Theme.of(context).colorScheme;
              final tags = <String>[
                if (c.isHoliday) 'Holiday',
                if (c.isWeeklyOff) 'Weekly Off',
                if (day.hasUnsyncedPunch) 'Pending sync',
                if (day.recordedOffline) 'Offline punch',
              ];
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
                              fmtDateShort(day.date),
                              style: const TextStyle(
                                  fontWeight: FontWeight.w700),
                            ),
                          ),
                          Chip(
                            label: Text(statusLabel(c.status)),
                            visualDensity: VisualDensity.compact,
                            backgroundColor: _statusColor(scheme, c.status),
                          ),
                        ],
                      ),
                      const SizedBox(height: 6),
                      Text(
                          'In: ${fmtTime(day.timeIn)}   ·   Out: ${fmtTime(day.timeOut)}   ·   '
                          '${fmtDuration(c.workingMinutes)}'),
                      if (c.lateMinutes > 0 ||
                          c.earlyDepartureMinutes > 0) ...[
                        const SizedBox(height: 4),
                        Text(
                          [
                            if (c.lateMinutes > 0)
                              'Late ${fmtDuration(c.lateMinutes)}',
                            if (c.earlyDepartureMinutes > 0)
                              'Early out ${fmtDuration(c.earlyDepartureMinutes)}',
                          ].join('  ·  '),
                          style: TextStyle(color: scheme.error),
                        ),
                      ],
                      if (tags.isNotEmpty) ...[
                        const SizedBox(height: 6),
                        Wrap(
                          spacing: 6,
                          children: tags
                              .map((t) => Chip(
                                    label: Text(t,
                                        style: const TextStyle(fontSize: 11)),
                                    visualDensity: VisualDensity.compact,
                                  ))
                              .toList(),
                        ),
                      ],
                    ],
                  ),
                ),
              );
            },
          ),
        );
      },
    );
  }

  Color _statusColor(ColorScheme scheme, String status) => switch (status) {
        'present' => scheme.primaryContainer,
        'late' => scheme.errorContainer,
        'absent' => scheme.errorContainer,
        'incomplete' => scheme.tertiaryContainer,
        'holiday' || 'weekly_off' => scheme.surfaceContainerHighest,
        _ => scheme.surfaceContainerHighest,
      };
}

class _EmptyState extends StatelessWidget {
  final IconData icon;
  final String title;
  final String message;
  const _EmptyState(
      {required this.icon, required this.title, required this.message});

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(32),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(icon, size: 56, color: Theme.of(context).colorScheme.outline),
            const SizedBox(height: 12),
            Text(title, style: Theme.of(context).textTheme.titleMedium),
            const SizedBox(height: 6),
            Text(message,
                textAlign: TextAlign.center,
                style: TextStyle(
                    color: Theme.of(context).colorScheme.onSurfaceVariant)),
          ],
        ),
      ),
    );
  }
}
