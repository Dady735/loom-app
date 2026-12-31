import 'package:attendance_core/attendance_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/format.dart';
import '../../providers.dart';
import 'policy_fields.dart';

/// Create or edit an employee (profile + shift schedule + salary settings).
/// In create mode this also creates the employee's login (Employee ID +
/// password). In edit mode the Employee ID itself cannot be changed (it is
/// the login identity).
class EmployeeFormScreen extends ConsumerStatefulWidget {
  /// Null = create mode.
  final String? employeeId;
  const EmployeeFormScreen({super.key, this.employeeId});

  bool get isEdit => employeeId != null;

  @override
  ConsumerState<EmployeeFormScreen> createState() => _EmployeeFormScreenState();
}

class _EmployeeFormScreenState extends ConsumerState<EmployeeFormScreen> {
  final _formKey = GlobalKey<FormState>();
  final _name = TextEditingController();
  final _code = TextEditingController();
  final _phone = TextEditingController();
  final _password = TextEditingController();
  final _salaryAmount = TextEditingController();
  final _lateAmount = TextEditingController(text: '0');
  final _earlyAmount = TextEditingController(text: '0');
  final _overtimeMultiplier = TextEditingController(text: '1.5');
  final _reason = TextEditingController();

  DateTime? _joiningDate;
  TimeOfDay _start = const TimeOfDay(hour: 9, minute: 0);
  TimeOfDay _end = const TimeOfDay(hour: 18, minute: 0);
  int _grace = 15;
  final Set<int> _weeklyOff = {0};
  SalaryType _salaryType = SalaryType.monthly;
  DeductionPolicy _latePolicy = DeductionPolicy.none;
  DeductionPolicy _earlyPolicy = DeductionPolicy.none;
  LeaveDeductionRule _leaveRule = LeaveDeductionRule.unpaid;
  bool _enableOvertime = false;

  bool _loading = true;
  bool _saving = false;
  EmployeeRecord? _existing;
  String? _error;

  bool get isEdit => widget.isEdit;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    for (final c in [
      _name, _code, _phone, _password, _salaryAmount,
      _lateAmount, _earlyAmount, _overtimeMultiplier, _reason,
    ]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _load() async {
    if (!isEdit) {
      setState(() => _loading = false);
      return;
    }
    try {
      final service = ref.read(adminServiceProvider);
      final employee = await service.getEmployee(widget.employeeId!);
      final schedule = await service.getSchedule(widget.employeeId!);
      final salary = await service.getSalarySetting(widget.employeeId!);
      if (!mounted) return;
      setState(() {
        _existing = employee;
        _name.text = employee?.fullName ?? '';
        _code.text = employee?.employeeCode ?? '';
        _phone.text = employee?.phone ?? '';
        _joiningDate = employee?.joiningDate;
        if (schedule != null) {
          _start = TimeOfDay(
              hour: schedule.startMinutes ~/ 60,
              minute: schedule.startMinutes % 60);
          _end = TimeOfDay(
              hour: schedule.endMinutes ~/ 60,
              minute: schedule.endMinutes % 60);
          _grace = schedule.graceMinutes;
          _weeklyOff
            ..clear()
            ..addAll(schedule.weeklyOffDays);
        }
        if (salary != null) {
          final s = salary.settings;
          _salaryType = s.salaryType;
          _salaryAmount.text = switch (s.salaryType) {
            SalaryType.monthly => s.monthlySalary.toString(),
            SalaryType.daily => s.dailyWage.toString(),
            SalaryType.hourly => s.hourlyWage.toString(),
          };
          _latePolicy = s.latePolicy;
          _lateAmount.text = s.latePenaltyAmount.toString();
          _earlyPolicy = s.earlyDeparturePolicy;
          _earlyAmount.text = s.earlyDeparturePenaltyAmount.toString();
          _leaveRule = s.leaveRule;
          _enableOvertime = s.enableOvertime;
          _overtimeMultiplier.text = s.overtimeMultiplier.toString();
        }
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = '$e';
      });
    }
  }

  double _parseAmount(TextEditingController c) =>
      double.tryParse(c.text.trim()) ?? 0;

  Future<void> _save() async {
    if (!_formKey.currentState!.validate()) return;
    final session = ref.read(sessionProvider).asData?.value;
    if (session == null) return;
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final scheduleDraft = WorkScheduleRecord(
        id: '',
        organizationId: session.organizationId,
        employeeId: _existing?.id ?? '',
        startMinutes: _start.hour * 60 + _start.minute,
        endMinutes: _end.hour * 60 + _end.minute,
        graceMinutes: _grace,
        weeklyOffDays: _weeklyOff,
      );
      final salaryDraft = SalarySettingRecord(
        organizationId: session.organizationId,
        employeeId: _existing?.id ?? '',
        settings: SalarySettingsInput(
          salaryType: _salaryType,
          monthlySalary: _salaryType == SalaryType.monthly
              ? _parseAmount(_salaryAmount)
              : 0,
          dailyWage: _salaryType == SalaryType.daily
              ? _parseAmount(_salaryAmount)
              : 0,
          hourlyWage: _salaryType == SalaryType.hourly
              ? _parseAmount(_salaryAmount)
              : 0,
          latePolicy: _latePolicy,
          latePenaltyAmount: _parseAmount(_lateAmount),
          earlyDeparturePolicy: _earlyPolicy,
          earlyDeparturePenaltyAmount: _parseAmount(_earlyAmount),
          leaveRule: _leaveRule,
          enableOvertime: _enableOvertime,
          overtimeMultiplier:
              double.tryParse(_overtimeMultiplier.text.trim()) ?? 1.5,
        ),
      );
      final service = ref.read(adminServiceProvider);
      if (isEdit) {
        await service.updateEmployee(
          organizationId: session.organizationId,
          actorId: session.profileId,
          before: _existing!,
          fullName: _name.text,
          phone: _phone.text,
          joiningDate: _joiningDate,
          schedule: scheduleDraft,
          salary: salaryDraft,
          reason: _reason.text.trim().isEmpty ? null : _reason.text.trim(),
        );
      } else {
        await service.createEmployee(
          organizationId: session.organizationId,
          actorId: session.profileId,
          orgCode: session.orgCode,
          fullName: _name.text,
          employeeCode: _code.text,
          phone: _phone.text,
          joiningDate: _joiningDate,
          password: _password.text,
          scheduleDraft: scheduleDraft,
          salaryDraft: salaryDraft,
        );
      }
      if (!mounted) return;
      bumpRefresh(ref);
      Navigator.pop(context, true);
    } on StateError catch (e) {
      if (!mounted) return;
      setState(() {
        _saving = false;
        _error = e.message;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _saving = false;
        _error = '$e';
      });
    }
  }

  Future<void> _resetPassword() async {
    final profileId = _existing?.profileId;
    if (profileId == null) {
      setState(() => _error = 'This employee has no login account yet.');
      return;
    }
    if (_password.text.length < 6) {
      setState(() => _error = 'Enter a new password of at least 6 characters above.');
      return;
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      await ref.read(adminServiceProvider).resetEmployeePassword(
          profileId: profileId, newPassword: _password.text);
      if (!mounted) return;
      setState(() => _saving = false);
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Employee password reset.')),
      );
    } on StateError catch (e) {
      if (!mounted) return;
      setState(() {
        _saving = false;
        _error = e.message;
      });
    }
  }

  Widget _section(String title, List<Widget> children) {
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(title, style: Theme.of(context).textTheme.titleMedium),
            const SizedBox(height: 12),
            ...children,
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: Text(isEdit ? 'Edit Employee' : 'Add Employee'),
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : Form(
              key: _formKey,
              child: ListView(
                padding: const EdgeInsets.all(16),
                children: [
                  if (_error != null) ...[
                    Container(
                      padding: const EdgeInsets.all(12),
                      margin: const EdgeInsets.only(bottom: 12),
                      decoration: BoxDecoration(
                        color: Theme.of(context).colorScheme.errorContainer,
                        borderRadius: BorderRadius.circular(12),
                      ),
                      child: Text(_error!,
                          style: TextStyle(
                              color: Theme.of(context)
                                  .colorScheme
                                  .onErrorContainer)),
                    ),
                  ],
                  _section('Employee details', [
                    TextFormField(
                      controller: _name,
                      decoration:
                          const InputDecoration(labelText: 'Full name *'),
                      validator: (v) => (v == null || v.trim().isEmpty)
                          ? 'Enter employee name'
                          : null,
                    ),
                    const SizedBox(height: 12),
                    TextFormField(
                      controller: _code,
                      enabled: !isEdit,
                      textCapitalization: TextCapitalization.characters,
                      decoration: InputDecoration(
                        labelText: 'Employee ID *',
                        hintText: 'e.g. EMP-001',
                        helperText: isEdit
                            ? 'Employee ID is the login identity and cannot be changed.'
                            : 'Must be unique system-wide. The employee logs in with this ID.',
                      ),
                      validator: (v) {
                        if (v == null || v.trim().isEmpty) {
                          return 'Enter an Employee ID';
                        }
                        if (!isEdit && !isValidEmployeeId(v)) {
                          return '2–20 letters, digits or "-" only';
                        }
                        return null;
                      },
                    ),
                    const SizedBox(height: 12),
                    TextFormField(
                      controller: _phone,
                      keyboardType: TextInputType.phone,
                      decoration:
                          const InputDecoration(labelText: 'Phone number'),
                    ),
                    const SizedBox(height: 12),
                    ListTile(
                      contentPadding: EdgeInsets.zero,
                      title: const Text('Joining date'),
                      subtitle: Text(_joiningDate == null
                          ? 'Not set'
                          : fmtDateShort(_joiningDate!)),
                      trailing: const Icon(Icons.calendar_today_outlined),
                      onTap: () async {
                        final picked = await showDatePicker(
                          context: context,
                          initialDate: _joiningDate ?? DateTime.now(),
                          firstDate: DateTime(2000),
                          lastDate: DateTime(2100),
                        );
                        if (picked != null) {
                          setState(() => _joiningDate = picked);
                        }
                      },
                    ),
                    if (!isEdit) ...[
                      const SizedBox(height: 12),
                      TextFormField(
                        controller: _password,
                        obscureText: true,
                        decoration: const InputDecoration(
                          labelText: 'Employee password *',
                          helperText:
                              'The employee logs in with Employee ID + this password. Share it securely (not in the APK).',
                        ),
                        validator: (v) => (v == null || v.length < 6)
                            ? 'At least 6 characters'
                            : null,
                      ),
                    ],
                    if (isEdit) ...[
                      const SizedBox(height: 12),
                      TextFormField(
                        controller: _password,
                        obscureText: true,
                        decoration: const InputDecoration(
                          labelText: 'New password (leave blank to keep)',
                        ),
                      ),
                      const SizedBox(height: 8),
                      Align(
                        alignment: Alignment.centerLeft,
                        child: OutlinedButton(
                          onPressed: _saving ? null : _resetPassword,
                          child: const Text('Reset Employee Password'),
                        ),
                      ),
                    ],
                  ]),
                  const SizedBox(height: 12),
                  _section('Work schedule', [
                    Row(
                      children: [
                        Expanded(
                          child: ListTile(
                            contentPadding: EdgeInsets.zero,
                            title: const Text('Shift start'),
                            subtitle: Text(_start.format(context)),
                            trailing:
                                const Icon(Icons.access_time_outlined),
                            onTap: () async {
                              final t = await showTimePicker(
                                  context: context, initialTime: _start);
                              if (t != null) setState(() => _start = t);
                            },
                          ),
                        ),
                        Expanded(
                          child: ListTile(
                            contentPadding: EdgeInsets.zero,
                            title: const Text('Shift end'),
                            subtitle: Text(_end.format(context)),
                            trailing:
                                const Icon(Icons.access_time_outlined),
                            onTap: () async {
                              final t = await showTimePicker(
                                  context: context, initialTime: _end);
                              if (t != null) setState(() => _end = t);
                            },
                          ),
                        ),
                      ],
                    ),
                    DropdownButtonFormField<int>(
                      value: _grace,
                      decoration: const InputDecoration(
                          labelText: 'Grace period (minutes)'),
                      items: ({0, 5, 10, 15, 20, 30, _grace}.toList()..sort())
                          .map((g) => DropdownMenuItem(
                              value: g, child: Text('$g min')))
                          .toList(),
                      onChanged: (v) {
                        if (v != null) setState(() => _grace = v);
                      },
                    ),
                    const SizedBox(height: 8),
                    const Text('Weekly off days'),
                    Wrap(
                      spacing: 6,
                      children: List.generate(7, (dow) {
                        final selected = _weeklyOff.contains(dow);
                        return FilterChip(
                          label: Text(weekDayNames[dow]),
                          selected: selected,
                          onSelected: (v) {
                            setState(() {
                              if (v) {
                                _weeklyOff.add(dow);
                              } else {
                                _weeklyOff.remove(dow);
                              }
                            });
                          },
                        );
                      }),
                    ),
                  ]),
                  const SizedBox(height: 12),
                  _section('Salary settings (admin only)', [
                    SalaryTypeDropdown(
                      value: _salaryType,
                      onChanged: (v) => setState(() => _salaryType = v),
                    ),
                    const SizedBox(height: 12),
                    TextFormField(
                      controller: _salaryAmount,
                      keyboardType:
                          const TextInputType.numberWithOptions(decimal: true),
                      decoration: InputDecoration(
                        labelText: switch (_salaryType) {
                          SalaryType.monthly => 'Monthly salary *',
                          SalaryType.daily => 'Daily wage *',
                          SalaryType.hourly => 'Hourly wage *',
                        },
                      ),
                      validator: (v) {
                        final n = double.tryParse((v ?? '').trim());
                        if (n == null || n < 0) return 'Enter a valid amount';
                        return null;
                      },
                    ),
                    const SizedBox(height: 12),
                    PolicyDropdown(
                      label: 'Late arrival policy',
                      value: _latePolicy,
                      onChanged: (v) => setState(() => _latePolicy = v),
                    ),
                    const SizedBox(height: 12),
                    TextFormField(
                      controller: _lateAmount,
                      keyboardType:
                          const TextInputType.numberWithOptions(decimal: true),
                      decoration: const InputDecoration(
                          labelText: 'Late penalty amount'),
                    ),
                    const SizedBox(height: 12),
                    PolicyDropdown(
                      label: 'Early departure policy',
                      value: _earlyPolicy,
                      onChanged: (v) => setState(() => _earlyPolicy = v),
                    ),
                    const SizedBox(height: 12),
                    TextFormField(
                      controller: _earlyAmount,
                      keyboardType:
                          const TextInputType.numberWithOptions(decimal: true),
                      decoration: const InputDecoration(
                          labelText: 'Early departure penalty amount'),
                    ),
                    const SizedBox(height: 12),
                    LeaveRuleDropdown(
                      value: _leaveRule,
                      onChanged: (v) => setState(() => _leaveRule = v),
                    ),
                    SwitchListTile(
                      contentPadding: EdgeInsets.zero,
                      title: const Text('Pay overtime beyond shift end'),
                      value: _enableOvertime,
                      onChanged: (v) =>
                          setState(() => _enableOvertime = v),
                    ),
                    if (_enableOvertime)
                      TextFormField(
                        controller: _overtimeMultiplier,
                        keyboardType:
                            const TextInputType.numberWithOptions(decimal: true),
                        decoration: const InputDecoration(
                            labelText: 'Overtime multiplier (e.g. 1.5)'),
                      ),
                  ]),
                  if (isEdit) ...[
                    const SizedBox(height: 12),
                    _section('Audit', [
                      TextFormField(
                        controller: _reason,
                        decoration: const InputDecoration(
                            labelText: 'Reason for this change'),
                      ),
                    ]),
                  ],
                  const SizedBox(height: 20),
                  FilledButton(
                    onPressed: _saving ? null : _save,
                    child: _saving
                        ? const SizedBox(
                            width: 22,
                            height: 22,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          )
                        : Text(isEdit ? 'Save Changes' : 'Create Employee'),
                  ),
                  const SizedBox(height: 32),
                ],
              ),
            ),
    );
  }
}
