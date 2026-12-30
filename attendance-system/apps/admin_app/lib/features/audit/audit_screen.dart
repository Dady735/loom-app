import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/format.dart';
import '../../providers.dart';

/// Read-only audit log viewer (latest 200 entries for this organization).
class AuditScreen extends ConsumerWidget {
  const AuditScreen({super.key});

  String _valueSummary(Object? v) {
    if (v == null) return '—';
    if (v is Map) {
      return v.entries.map((e) => '${e.key}: ${e.value}').join(' · ');
    }
    return v.toString();
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final session = ref.watch(sessionProvider).asData?.value;
    return Scaffold(
      appBar: AppBar(title: const Text('Audit Log')),
      body: session == null
          ? const Center(child: Text('Not signed in.'))
          : FutureBuilder<List<Map<String, dynamic>>>(
              future: ref
                  .read(adminServiceProvider)
                  .listAuditLogs(session.organizationId),
              builder: (context, snapshot) {
                if (snapshot.connectionState == ConnectionState.waiting) {
                  return const Center(child: CircularProgressIndicator());
                }
                if (snapshot.hasError) {
                  return Center(
                      child: Text(
                          'Could not load audit log:\n${snapshot.error}'));
                }
                final logs = snapshot.data ?? const [];
                if (logs.isEmpty) {
                  return const Center(
                      child: Text('No audit entries yet.'));
                }
                return ListView.separated(
                  padding: const EdgeInsets.all(16),
                  itemCount: logs.length,
                  separatorBuilder: (_, __) => const SizedBox(height: 8),
                  itemBuilder: (context, index) {
                    final log = logs[index];
                    final created =
                        DateTime.tryParse(log['created_at']?.toString() ?? '');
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
                                    '${log['entity_type'] ?? ''} · ${log['action'] ?? ''}',
                                    style: const TextStyle(
                                        fontWeight: FontWeight.w700),
                                  ),
                                ),
                                Text(
                                  created == null ? '' : fmtTime(created.toLocal()),
                                  style: TextStyle(
                                      color: Theme.of(context)
                                          .colorScheme
                                          .onSurfaceVariant),
                                ),
                              ],
                            ),
                            if (created != null)
                              Text(fmtDate(created.toLocal())),
                            const SizedBox(height: 6),
                            Text('Before: ${_valueSummary(log['previous_value'])}'),
                            Text('After:  ${_valueSummary(log['new_value'])}'),
                            if ((log['reason'] as String?)?.isNotEmpty == true) ...[
                              const SizedBox(height: 4),
                              Text('Reason: ${log['reason']}',
                                  style: const TextStyle(
                                      fontStyle: FontStyle.italic)),
                            ],
                            Text('Actor role: ${log['actor_role'] ?? 'admin'}',
                                style: Theme.of(context).textTheme.bodySmall),
                          ],
                        ),
                      ),
                    );
                  },
                );
              },
            ),
    );
  }
}
