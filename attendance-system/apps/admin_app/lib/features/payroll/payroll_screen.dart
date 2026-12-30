import 'package:attendance_core/attendance_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/admin_service.dart';
import '../../core/export_utils.dart';
import '../../core/format.dart';
import '../../providers.dart';

/// Monthly payroll: pick a month (+ optional employee / other adjustments),
/// compute previews with the shared calculator, save results, and export
/// salary reports to CSV/PDF.
class PayrollScreen extends ConsumerStatefulWidget {
  const PayrollScreen({super.key});

  @override
  ConsumerState<PayrollScreen> createState() => _PayrollScreenState();
}

class _PayrollScreenState extends ConsumerState<PayrollScreen> {
  DateTime _month = DateTime(DateTime.now().year, DateTime.now().month, 1);
  String? _employeeId; // null = all
  final _adjustmentsController = TextEditingController(text: '0');
  List<PayrollComputation> _results = [];
  bool _computing = false;
  String? _error;
  final Set<String> _savedIds = {};

  @override
  void dispose() {
    _adjustmentsController.dispose();
    super.dispose();
  }

  Future<void> _pickMonth() async {
    final picked = await showDatePicker(
      context: context,
      initialDate: _month,
      firstDate: DateTime(2020),
      lastDate: DateTime(2100),
      initialDatePickerMode: DatePickerMode.year,
    );
    if (picked != null) {
      setState(() => _month = DateTime(picked.year, picked.month, 1));
    }
  }

  Future<void> _compute() async {
    final session = ref.read(sessionProvider).asData?.value;
    if (session == null) return;
    setState(() {
      _computing = true;
      _error = null;
    });
    try {
      final service = ref.read(adminServiceProvider);
      final employees = (_employeeId == null
          ? await service.listEmployees(session.organizationId, onlyActive: true)
          : [
              (await service.getEmployee(_employeeId!))!,
            ]);
      final adjustments =
          double.tryParse(_adjustmentsController.text.trim()) ?? 0;
      final results = <PayrollComputation>[];
      for (final e in employees) {
        results.add(await service.computePayroll(
          employee: e,
          year: _month.year,
          month: _month.month,
          otherAdjustments: adjustments,
        ));
      }
      if (!mounted) return;
      setState(() {
        _results = results;
        _savedIds.clear();
        _computing = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _computing = false;
        _error = '$e';
      });
    }
  }

  Future<void> _saveOne(PayrollComputation computation) async {
    final session = ref.read(sessionProvider).asData?.value;
    if (session == null) return;
    try {
      await ref.read(adminServiceProvider).savePayroll(
          actorId: session.profileId, computation: computation);
      if (!mounted) return;
      setState(() => _savedIds.add(computation.employee.id));
      bumpRefresh(ref);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
            content: Text(
                'Payroll saved for ${computation.employee.fullName}.')),
      );
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Save failed: $e')),
      );
    }
  }

  Future<void> _saveAll() async {
    for (final r in _results.where((x) => !_savedIds.contains(x.employee.id))) {
      await _saveOne(r);
    }
  }

  List<List<Object?>> _rows() => _results.map((c) {
        final r = c.result;
        return <Object?>[
          c.employee.employeeCode,
          c.employee.fullName,
          c.salaryType.value,
          r.basePayable,
          r.absentDeduction,
          r.leaveDeduction,
          r.lateDeduction,
          r.earlyDepartureDeduction,
          r.overtimePay,
          r.otherAdjustments,
          r.finalSalary,
          r.presentDays,
          r.absentDays,
          r.leaveDays,
          r.totalLateMinutes,
          r.totalEarlyDepartureMinutes,
        ];
      }).toList();

  static const _headers = [
    'Employee ID', 'Name', 'Salary Type', 'Base Payable', 'Absent Deduction',
    'Leave Deduction', 'Late Deduction', 'Early Departure Deduction',
    'Overtime Pay', 'Other Adjustments', 'Final Salary', 'Present Days',
    'Absent Days', 'Leave Days', 'Late Minutes', 'Early Departure Minutes',
  ];

  Future<void> _exportCsv() async {
    final csv = buildCsv(_headers, _rows());
    await shareTextFile(
        'payroll_${dateKey(_month)}.csv', csv, 'Payroll ${fmtMonth(_month)}');
  }

  Future<void> _exportPdf() async {
    await sharePdfTable(
      title: 'Salary Report — ${fmtMonth(_month)}',
      filename: 'payroll_${dateKey(_month)}.pdf',
      headers: _headers,
      rows: _rows()
          .map((r) => r.map((c) => c?.toString() ?? '').toList())
          .toList(),
    );
  }

  @override
  Widget build(BuildContext context) {
    ref.watch(refreshTickProvider);
    final session = ref.watch(sessionProvider).asData?.value;
    if (session == null) return const Center(child: Text('Not signed in.'));
    final scheme = Theme.of(context).colorScheme;

    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Row(
          children: [
            Expanded(
              child: OutlinedButton.icon(
                onPressed: _pickMonth,
                icon: const Icon(Icons.calendar_month_outlined),
                label: Text(fmtMonth(_month)),
              ),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: FutureBuilder<List<EmployeeRecord>>(
                future: ref.read(adminServiceProvider).listEmployees(
                    session.organizationId,
                    onlyActive: true),
                builder: (context, snapshot) {
                  final employees =
                      snapshot.data ?? const <EmployeeRecord>[];
                  return DropdownButtonFormField<String?>(
                    value: employees.any((e) => e.id == _employeeId)
                        ? _employeeId
                        : null,
                    decoration:
                        const InputDecoration(labelText: 'Employee'),
                    items: [
                      const DropdownMenuItem(
                          value: null, child: Text('All employees')),
                      ...employees.map((e) => DropdownMenuItem(
                            value: e.id,
                            child: Text('${e.fullName} (${e.employeeCode})'),
                          )),
                    ],
                    onChanged: (v) => setState(() => _employeeId = v),
                  );
                },
              ),
            ),
          ],
        ),
        const SizedBox(height: 12),
        TextField(
          controller: _adjustmentsController,
          keyboardType: const TextInputType.numberWithOptions(
              decimal: true, signed: true),
          decoration: const InputDecoration(
            labelText: 'Other adjustments (per employee)',
            helperText:
                'Added to final salary (negative = deduction). Applied to everyone in this computation.',
          ),
        ),
        const SizedBox(height: 12),
        FilledButton.icon(
          onPressed: _computing ? null : _compute,
          icon: _computing
              ? const SizedBox(
                  width: 18,
                  height: 18,
                  child: CircularProgressIndicator(strokeWidth: 2),
                )
              : const Icon(Icons.calculate_outlined),
          label: Text(_computing
              ? 'Computing…'
              : 'Compute Payroll — ${fmtMonth(_month)}'),
        ),
        if (_error != null) ...[
          const SizedBox(height: 12),
          Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: scheme.errorContainer,
              borderRadius: BorderRadius.circular(12),
            ),
            child: Text(_error!,
                style: TextStyle(color: scheme.onErrorContainer)),
          ),
        ],
        if (_results.isNotEmpty) ...[
          const SizedBox(height: 16),
          Row(
            children: [
              Text('Results (${_results.length})',
                  style: Theme.of(context).textTheme.titleMedium),
              const Spacer(),
              TextButton.icon(
                onPressed: _exportCsv,
                icon: const Icon(Icons.table_view_outlined),
                label: const Text('CSV'),
              ),
              TextButton.icon(
                onPressed: _exportPdf,
                icon: const Icon(Icons.picture_as_pdf_outlined),
                label: const Text('PDF'),
              ),
            ],
          ),
          const SizedBox(height: 8),
          FilledButton.tonal(
            onPressed: _results.every((r) => _savedIds.contains(r.employee.id))
                ? null
                : _saveAll,
            child: const Text('Save All Payroll Records'),
          ),
          const SizedBox(height: 12),
          ..._results.map((c) => _resultCard(context, c)),
        ] else if (!_computing) ...[
          const SizedBox(height: 24),
          Center(
            child: Padding(
              padding: const EdgeInsets.all(24),
              child: Column(
                children: [
                  Icon(Icons.payments_outlined,
                      size: 56, color: scheme.outline),
                  const SizedBox(height: 12),
                  const Text(
                    'No payroll computed yet.\nChoose a month and tap '
                    'Compute Payroll.\n\n'
                    'Salary rules (late/early policies, leave rule, '
                    'overtime) come from each employee\'s salary settings. '
                    'Holidays and weekly offs never count as absences.',
                    textAlign: TextAlign.center,
                  ),
                ],
              ),
            ),
          ),
        ],
        const SizedBox(height: 32),
      ],
    );
  }

  Widget _resultCard(BuildContext context, PayrollComputation c) {
    final r = c.result;
    final saved = _savedIds.contains(c.employee.id);
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text(
                    '${c.employee.fullName} (${c.employee.employeeCode})',
                    style: const TextStyle(fontWeight: FontWeight.w700),
                  ),
                ),
                Chip(
                  label: Text(c.salaryType.value.toUpperCase()),
                  visualDensity: VisualDensity.compact,
                ),
              ],
            ),
            const SizedBox(height: 4),
            Text(
                'Present ${r.presentDays}d · Absent ${r.absentDays}d · Leave ${r.leaveDays}d · '
                'Holiday ${r.holidayDays}d · Weekly off ${r.weeklyOffDays}d'),
            const Divider(height: 20),
            _AmountRow('Base payable', r.basePayable),
            _AmountRow('Absent deduction', -r.absentDeduction,
                negative: r.absentDeduction > 0),
            _AmountRow('Leave deduction', -r.leaveDeduction,
                negative: r.leaveDeduction > 0),
            _AmountRow('Late deduction', -r.lateDeduction,
                negative: r.lateDeduction > 0),
            _AmountRow('Early departure deduction',
                -r.earlyDepartureDeduction,
                negative: r.earlyDepartureDeduction > 0),
            _AmountRow('Overtime pay', r.overtimePay, positive: r.overtimePay > 0),
            _AmountRow('Other adjustments', r.otherAdjustments,
                negative: r.otherAdjustments < 0,
                positive: r.otherAdjustments > 0),
            const Divider(height: 20),
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                const Text('FINAL SALARY',
                    style: TextStyle(fontWeight: FontWeight.bold)),
                Text(fmtMoney(r.finalSalary),
                    style: Theme.of(context)
                        .textTheme
                        .titleLarge
                        ?.copyWith(fontWeight: FontWeight.bold)),
              ],
            ),
            const SizedBox(height: 10),
            SizedBox(
              width: double.infinity,
              child: FilledButton.tonal(
                onPressed: saved ? null : () => _saveOne(c),
                child: Text(saved ? 'Saved ✓' : 'Save Record'),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _AmountRow extends StatelessWidget {
  final String label;
  final double amount;
  final bool negative;
  final bool positive;
  const _AmountRow(this.label, this.amount,
      {this.negative = false, this.positive = false});

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final color = negative
        ? scheme.error
        : positive
            ? scheme.primary
            : null;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 2),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Text(label),
          Text(fmtMoney(amount),
              style: TextStyle(
                  fontWeight: FontWeight.w600, color: color)),
        ],
      ),
    );
  }
}
