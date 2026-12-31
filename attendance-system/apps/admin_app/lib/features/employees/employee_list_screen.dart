import 'package:attendance_core/attendance_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../providers.dart';
import 'employee_detail_screen.dart';
import 'employee_form_screen.dart';

class EmployeeListScreen extends ConsumerStatefulWidget {
  const EmployeeListScreen({super.key});

  @override
  ConsumerState<EmployeeListScreen> createState() => _EmployeeListScreenState();
}

class _EmployeeListScreenState extends ConsumerState<EmployeeListScreen> {
  String _search = '';
  bool _onlyActive = false;

  @override
  Widget build(BuildContext context) {
    ref.watch(refreshTickProvider);
    final session = ref.watch(sessionProvider).asData?.value;
    if (session == null) return const Center(child: Text('Not signed in.'));

    return Scaffold(
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 16, 16, 8),
            child: TextField(
              decoration: const InputDecoration(
                hintText: 'Search by name or Employee ID…',
                prefixIcon: Icon(Icons.search),
              ),
              onChanged: (v) => setState(() => _search = v.trim().toLowerCase()),
            ),
          ),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16),
            child: Row(
              children: [
                const Text('Active only'),
                Switch(
                  value: _onlyActive,
                  onChanged: (v) => setState(() => _onlyActive = v),
                ),
              ],
            ),
          ),
          Expanded(
            child: FutureBuilder<List<EmployeeRecord>>(
              future: ref
                  .read(adminServiceProvider)
                  .listEmployees(session.organizationId, onlyActive: _onlyActive),
              builder: (context, snapshot) {
                if (snapshot.connectionState == ConnectionState.waiting) {
                  return const Center(child: CircularProgressIndicator());
                }
                if (snapshot.hasError) {
                  return Center(
                    child: Padding(
                      padding: const EdgeInsets.all(24),
                      child: Text('Could not load employees:\n${snapshot.error}',
                          textAlign: TextAlign.center),
                    ),
                  );
                }
                final all = snapshot.data ?? const <EmployeeRecord>[];
                final items = all.where((e) {
                  if (_search.isEmpty) return true;
                  return e.fullName.toLowerCase().contains(_search) ||
                      e.employeeCode.toLowerCase().contains(_search);
                }).toList();

                if (items.isEmpty) {
                  return Center(
                    child: Padding(
                      padding: const EdgeInsets.all(32),
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Icon(Icons.groups_outlined,
                              size: 56,
                              color: Theme.of(context).colorScheme.outline),
                          const SizedBox(height: 12),
                          const Text('No employees found',
                              style: TextStyle(fontWeight: FontWeight.w600)),
                          const SizedBox(height: 6),
                          const Text(
                            'Tap + to add your first employee. '
                            'Creating an employee also creates their login.',
                            textAlign: TextAlign.center,
                          ),
                        ],
                      ),
                    ),
                  );
                }
                return ListView.separated(
                  padding: const EdgeInsets.all(16),
                  itemCount: items.length,
                  separatorBuilder: (_, __) => const SizedBox(height: 8),
                  itemBuilder: (context, index) {
                    final e = items[index];
                    return Card(
                      child: ListTile(
                        leading: CircleAvatar(
                          child: Text(e.fullName.isEmpty
                              ? '?'
                              : e.fullName.characters.first.toUpperCase()),
                        ),
                        title: Text(e.fullName),
                        subtitle: Text(
                            '${e.employeeCode}${e.phone != null ? ' · ${e.phone}' : ''}'),
                        trailing: Chip(
                          label: Text(e.isActive ? 'Active' : e.employmentStatus),
                          visualDensity: VisualDensity.compact,
                        ),
                        onTap: () async {
                          await Navigator.push(
                            context,
                            MaterialPageRoute(
                              builder: (_) =>
                                  EmployeeDetailScreen(employeeId: e.id),
                            ),
                          );
                          if (!mounted) return;
                          bumpRefresh(ref);
                        },
                      ),
                    );
                  },
                );
              },
            ),
          ),
        ],
      ),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () async {
          final created = await Navigator.push<bool>(
            context,
            MaterialPageRoute(builder: (_) => const EmployeeFormScreen()),
          );
          if (!mounted) return;
          if (created == true) bumpRefresh(ref);
        },
        icon: const Icon(Icons.person_add_alt_1_outlined),
        label: const Text('Add Employee'),
      ),
    );
  }
}
