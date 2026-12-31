import 'package:attendance_core/attendance_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/admin_service.dart';
import '../../core/export_utils.dart';
import '../../core/format.dart';
import '../../providers.dart';
import '../manage/holidays_leaves_screen.dart';

enum _RangeMode { day, week, month }

/// Admin attendance management: day/week/month views, employee + status
/// filters, manual edits (audit-logged with reason), marking absent /
/// holiday / leave for past dates, and CSV/PDF export.
class AttendanceManagementScreen extends ConsumerStatefulWidget {
  final String? initialEmployeeId;
  final String? initialEmployeeName;
  const AttendanceManagementScreen({
    super.key,
    this.initialEmployeeId,
    this.initialEmployeeName,
  });

  @override
  ConsumerState<AttendanceManagementScreen> createState() =>
      _AttendanceManagementScreenState();
}

class _AttendanceManagementScreenState
    extends ConsumerState<AttendanceManagementScreen> {
  DateTime _anchor = DateTime.now();
  _RangeMode _mode = _RangeMode.day;
  String? _employeeId;
  String _statusFilter = 'all';

  @override
  void initState() {
    super.initState();
    _employeeId = widget.initialEmployeeId;
    _anchor = DateTime(_anchor.year, _anchor.month, _anchor.day);
  }

  (DateTime, DateTime) get _range {
    final a = _anchor;
    return switch (_mode) {
      _RangeMode.day => (a, a),
      _RangeMode.week => (
          a.subtract(Duration(days: a.weekday - 1)),
          a.add(Duration(days: 7 - a.weekday))
        ),
      _RangeMode.month =>
        (DateTime(a.year, a.month, 1), DateTime(a.year, a.month + 1, 0)),
    };
  }

  String get _rangeLabel {
    final (f, t) = _range;
    return _mode == _RangeMode.day
        ? fmtDate(f)
        : '${fmtDateShort(f)} – ${fmtDateShort(t)}';
  }

  Future<void> _pickDate() async {
    final picked = await showDatePicker(
      context: context,
      initialDate: _anchor,
      firstDate: DateTime(2020),
      lastDate: DateTime(2100),
    );
    if (picked != null) setState(() => _anchor = picked);
  }

  Future<List<EmployeeRecord>> _employees(String orgId) =>
      ref.read(adminServiceProvider).listEmployees(orgId);

  @override
  Widget build(BuildContext context) {
    ref.watch(refreshTickProvider);
    final session = ref.watch(sessionProvider).asData?.value;
    if (session == null) return const Center(child: Text('Not signed in.'));
    final service = ref.read(adminServiceProvider);
    final (from, to) = _range;

    return Scaffold(
      appBar: AppBar(
        title: const Text('Attendance'),
        actions: [
          IconButton(
            tooltip: 'Holidays & Leaves',
            icon: const Icon(Icons.event_note_outlined),
            onPressed: () => Navigator.push(
              context,
              MaterialPageRoute(
                  builder: (_) => const HolidaysLeavesScreen()),
            ),
          ),
        ],
      ),
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                SegmentedButton<_RangeMode>(
                  segments: const [
                    ButtonSegment(value: _RangeMode.day, label: Text('Day')),
                    ButtonSegment(value: _RangeMode.week, label: Text('Week')),
                    ButtonSegment(value: _RangeMode.month, label: Text('Month')),
                  ],
                  selected: {_mode},
                  onSelectionChanged: (s) =>
                      setState(() => _mode = s.first),
                ),
                const SizedBox(height: 8),
                Row(
                  children: [
                    Expanded(
                      child: OutlinedButton.icon(
                        onPressed: _pickDate,
                        icon: const Icon(Icons.calendar_today_outlined),
                        label: Text(_rangeLabel),
                      ),
                    ),
                    const SizedBox(width: 8),
                    IconButton(
                      tooltip: 'Previous',
                      onPressed: () => setState(() {
                        _anchor = _anchor.subtract(Duration(
                            days: _mode == _RangeMode.day
                                ? 1
                                : _mode == _RangeMode.week
                                    ? 7
                                    : 30));
                      }),
                      icon: const Icon(Icons.chevron_left),
                    ),
                    IconButton(
                      tooltip: 'Next',
                      onPressed: () => setState(() {
                        _anchor = _anchor.add(Duration(
                            days: _mode == _RangeMode.day
                                ? 1
                                : _mode == _RangeMode.week
                                    ? 7
                                    : 30));
                      }),
                      icon: const Icon(Icons.chevron_right),
                    ),
                  ],
                ),
                const SizedBox(height: 8),
                FutureBuilder<List<EmployeeRecord>>(
                  future: _employees(session.organizationId),
                  builder: (context, snapshot) {
                    final employees = snapshot.data ?? const <EmployeeRecord>[];
                    return Row(
                      children: [
                        Expanded(
                          child: DropdownButtonFormField<String?>(
                            value: _employeeId,
                            decoration: const InputDecoration(
                                labelText: 'Employee'),
                            items: [
                              const DropdownMenuItem(
                                  value: null,
                                  child: Text('All employees')),
                              ...employees.map((e) => DropdownMenuItem(
                                    value: e.id,
                                    child: Text('${e.fullName} (${e.employeeCode})'),
                                  )),
                            ],
                            onChanged: (v) =>
                                setState(() => _employeeId = v),
                          ),
                        ),
                        const SizedBox(width: 8),
                        Expanded(
                          child: DropdownButtonFormField<String>(
                            value: _statusFilter,
                            decoration: const InputDecoration(
                                labelText: 'Status'),
                            items: const [
                              DropdownMenuItem(value: 'all', child: Text('All statuses')),
                              DropdownMenuItem(value: 'present', child: Text('Present')),
                              DropdownMenuItem(value: 'late', child: Text('Late')),
                              DropdownMenuItem(value: 'absent', child: Text('Absent')),
                              DropdownMenuItem(value: 'leave', child: Text('Leave')),
                              DropdownMenuItem(value: 'holiday', child: Text('Holiday')),
                              DropdownMenuItem(value: 'weekly_off', child: Text('Weekly Off')),
                              DropdownMenuItem(value: 'incomplete', child: Text('Incomplete')),
                            ],
                            onChanged: (v) {
                              if (v != null) {
                                setState(() => _statusFilter = v);
                              }
                            },
                          ),
                        ),
                      ],
                    );
                  },
                ),
              ],
            ),
          ),
          Expanded(
            child: FutureBuilder<_AttendanceData>(
              future: _loadData(service, session.organizationId, from, to),
              builder: (context, snapshot) {
                if (snapshot.connectionState == ConnectionState.waiting) {
                  return const Center(child: CircularProgressIndicator());
                }
                if (snapshot.hasError) {
                  return Center(
                    child: Padding(
                      padding: const EdgeInsets.all(24),
                      child: Text(
                          'Could not load attendance:\n${snapshot.error}',
                          textAlign: TextAlign.center),
                    ),
                  );
                }
                final data = snapshot.data!;
                final rows = _visibleRows(data);
                return Column(
                  children: [
                    Padding(
                      padding: const EdgeInsets.fromLTRB(16, 10, 16, 4),
                      child: Row(
                        children: [
                          Text('${rows.length} record(s)'),
                          const Spacer(),
                          TextButton.icon(
                            onPressed: rows.isEmpty
                                ? null
                                : () => _exportCsv(data, rows),
                            icon: const Icon(Icons.table_view_outlined),
                            label: const Text('CSV'),
                          ),
                          TextButton.icon(
                            onPressed: rows.isEmpty
                                ? null
                                : () => _exportPdf(data, rows),
                            icon: const Icon(Icons.picture_as_pdf_outlined),
                            label: const Text('PDF'),
                          ),
                        ],
                      ),
                    ),
                    Expanded(
                      child: rows.isEmpty
                          ? const Center(
                              child: Text(
                                  'No attendance records for this selection.'))
                          : RefreshIndicator(
                              onRefresh: () async => bumpRefresh(ref),
                              child: ListView.separated(
                                padding: const EdgeInsets.all(16),
                                itemCount: rows.length,
                                separatorBuilder: (_, __) =>
                                    const SizedBox(height: 8),
                                itemBuilder: (context, index) =>
                                    _rowCard(context, data, rows[index]),
                              ),
                            ),
                    ),
                  ],
                );
              },
            ),
          ),
        ],
      ),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () => _markDialog(context),
        icon: const Icon(Icons.edit_calendar_outlined),
        label: const Text('Mark Day'),
      ),
    );
  }

  Future<_AttendanceData> _loadData(AdminService service, String orgId,
      DateTime from, DateTime to) async {
    final employees = await service.listEmployees(orgId);
    final byId = {for (final e in employees) e.id: e};
    final schedules = <String, WorkScheduleRecord>{};
    for (final e in employees) {
      final s = await service.getSchedule(e.id);
      if (s != null) schedules[e.id] = s;
    }
    final records = await service.listAttendance(
      organizationId: orgId,
      from: from,
      to: to,
      employeeId: _employeeId,
    );
    // Virtual absent rows for a single-day view: working-day employees with
    // no record that day.
    final virtual = <AttendanceRecord>[];
    if (_mode == _RangeMode.day) {
      final holidays = await service.listHolidays(orgId);
      final leaves = (await service.listLeaves(orgId))
          .where((l) => l.status == 'approved' && l.covers(_anchor))
          .map((l) => l.employeeId)
          .toSet();
      final recorded = records.map((r) => r.employeeId).toSet();
      final candidates = _employeeId == null
          ? employees
          : employees.where((e) => e.id == _employeeId);
      for (final e in candidates) {
        if (!e.isActive || recorded.contains(e.id)) continue;
        final sch = schedules[e.id];
        final isHoliday = holidays.any((h) => h.appliesOn(_anchor, e.id));
        final isOff = isHoliday || (sch?.shift.isWeeklyOff(_anchor) ?? false);
        if (isOff || leaves.contains(e.id)) continue;
        virtual.add(AttendanceRecord(
          id: '',
          organizationId: orgId,
          employeeId: e.id,
          date: _anchor,
          status: 'absent',
        ));
      }
    }
    return _AttendanceData(
      employeesById: byId,
      schedules: schedules,
      records: [...records, ...virtual],
    );
  }

  String _displayStatus(_AttendanceData data, AttendanceRecord r) {
    if (r.id.isEmpty) return 'absent'; // virtual row
    if (r.timeIn != null) {
      final sch = data.schedules[r.employeeId];
      final shift = sch?.shift ??
          const ShiftInput(startMinutes: 9 * 60, endMinutes: 18 * 60);
      final c = computeDay(
          date: r.date,
          shift: shift,
          isHoliday: r.status == 'holiday',
          timeIn: r.timeIn,
          timeOut: r.timeOut);
      if (c.lateMinutes > 0 && r.timeOut != null) return 'late';
      if (r.timeOut == null) return 'incomplete';
      return r.status == 'present' || r.status == 'late'
          ? c.status
          : r.status;
    }
    return r.status;
  }

  List<AttendanceRecord> _visibleRows(_AttendanceData data) {
    var rows = data.records;
    if (_statusFilter != 'all') {
      rows = rows
          .where((r) => _displayStatus(data, r) == _statusFilter)
          .toList();
    }
    rows.sort((a, b) {
      final byDate = b.date.compareTo(a.date);
      if (byDate != 0) return byDate;
      final an = data.employeesById[a.employeeId]?.fullName ?? '';
      final bn = data.employeesById[b.employeeId]?.fullName ?? '';
      return an.compareTo(bn);
    });
    return rows;
  }

  Widget _rowCard(
      BuildContext context, _AttendanceData data, AttendanceRecord r) {
    final employee = data.employeesById[r.employeeId];
    final sch = data.schedules[r.employeeId];
    final shift = sch?.shift ??
        const ShiftInput(startMinutes: 9 * 60, endMinutes: 18 * 60);
    final c = computeDay(
        date: r.date,
        shift: shift,
        isHoliday: r.status == 'holiday',
        timeIn: r.timeIn,
        timeOut: r.timeOut);
    final status = _displayStatus(data, r);
    final scheme = Theme.of(context).colorScheme;
    return Card(
      child: ListTile(
        title: Text(
            '${employee?.fullName ?? 'Unknown'} · ${fmtDateShort(r.date)}'),
        subtitle: Text(
          'In: ${fmtTime(r.timeIn)}   Out: ${fmtTime(r.timeOut)}   ·   '
          '${fmtDuration(c.workingMinutes)}'
          '${c.lateMinutes > 0 ? '   ·   Late ${fmtDuration(c.lateMinutes)}' : ''}'
          '${c.earlyDepartureMinutes > 0 ? '   ·   Early ${fmtDuration(c.earlyDepartureMinutes)}' : ''}'
          '${r.isOfflineRecorded ? '   ·   Offline punch' : ''}'
          '${r.id.isEmpty ? '   ·   No record yet' : ''}',
        ),
        trailing: Chip(
          label: Text(statusLabel(status)),
          visualDensity: VisualDensity.compact,
          backgroundColor: (status == 'late' || status == 'absent')
              ? scheme.errorContainer
              : status == 'present'
                  ? scheme.primaryContainer
                  : null,
        ),
        onTap: () => r.id.isEmpty
            ? _markDialog(context, employeeId: r.employeeId, date: r.date)
            : _editDialog(context, data, r),
      ),
    );
  }

  Future<void> _editDialog(
      BuildContext context, _AttendanceData data, AttendanceRecord r) async {
    final session = ref.read(sessionProvider).asData?.value;
    if (session == null) return;
    final employee = data.employeesById[r.employeeId];
    DateTime? timeIn = r.timeIn;
    DateTime? timeOut = r.timeOut;
    String status = r.status;
    final reasonController = TextEditingController();
    final local = this.context;

    final saved = await showDialog<bool>(
      context: context,
      builder: (dialogContext) {
        return StatefulBuilder(
          builder: (context, setDialogState) {
            Widget picker(String label, DateTime? value,
                ValueChanged<DateTime?> onChanged) {
              return ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text(label),
                subtitle: Text(value == null
                    ? 'Not set'
                    : '${fmtDateShort(value)} ${fmtTime(value)}'),
                trailing: Wrap(
                  spacing: 4,
                  children: [
                    if (value != null)
                      IconButton(
                        icon: const Icon(Icons.clear),
                        onPressed: () => setDialogState(() => onChanged(null)),
                      ),
                    IconButton(
                      icon: const Icon(Icons.schedule_outlined),
                      onPressed: () async {
                        final base = value ?? r.date;
                        final date = await showDatePicker(
                          context: context,
                          initialDate: base,
                          firstDate: DateTime(2020),
                          lastDate: DateTime(2100),
                        );
                        if (date == null || !context.mounted) return;
                        final time = await showTimePicker(
                          context: context,
                          initialTime:
                              TimeOfDay(hour: base.hour, minute: base.minute),
                        );
                        if (time == null) return;
                        setDialogState(() => onChanged(DateTime(
                            date.year,
                            date.month,
                            date.day,
                            time.hour,
                            time.minute)));
                      },
                    ),
                  ],
                ),
              );
            }

            return AlertDialog(
              title: Text('Edit attendance — ${employee?.fullName ?? ''}'),
              content: SingleChildScrollView(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    picker('Time In', timeIn, (v) => timeIn = v),
                    picker('Time Out', timeOut, (v) => timeOut = v),
                    DropdownButtonFormField<String>(
                      value: status,
                      decoration:
                          const InputDecoration(labelText: 'Status'),
                      items: const [
                        'present', 'late', 'absent', 'incomplete',
                        'leave', 'holiday', 'weekly_off'
                      ]
                          .map((s) => DropdownMenuItem(
                              value: s, child: Text(statusLabel(s))))
                          .toList(),
                      onChanged: (v) {
                        if (v != null) {
                          setDialogState(() => status = v);
                        }
                      },
                    ),
                    const SizedBox(height: 12),
                    TextField(
                      controller: reasonController,
                      decoration: const InputDecoration(
                        labelText: 'Reason for modification *',
                        helperText:
                            'Stored in the audit log with previous & new values.',
                      ),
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
                    if (reasonController.text.trim().isEmpty) {
                      ScaffoldMessenger.of(dialogContext).showSnackBar(
                        const SnackBar(
                            content: Text(
                                'A reason is required for auditing.')),
                      );
                      return;
                    }
                    Navigator.pop(dialogContext, true);
                  },
                  child: const Text('Save Edit'),
                ),
              ],
            );
          },
        );
      },
    );
    if (saved != true || !mounted) return;
    try {
      await ref.read(adminServiceProvider).editAttendance(
            organizationId: session.organizationId,
            actorId: session.profileId,
            before: r,
            newTimeIn: timeIn,
            newTimeOut: timeOut,
            newStatus: status,
            reason: reasonController.text.trim(),
          );
      bumpRefresh(ref);
      if (!local.mounted) return;
      ScaffoldMessenger.of(local).showSnackBar(
        const SnackBar(content: Text('Attendance updated (audit logged).')),
      );
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(local).showSnackBar(
        SnackBar(content: Text('Failed: $e')),
      );
    }
  }

  Future<void> _markDialog(BuildContext context,
      {String? employeeId, DateTime? date}) async {
    final session = ref.read(sessionProvider).asData?.value;
    if (session == null) return;
    final employees =
        await ref.read(adminServiceProvider).listEmployees(session.organizationId);
    if (!context.mounted) return;
    String selectedEmployee = employeeId ??
        (_employeeId ??
            (employees.any((e) => e.isActive)
                ? employees.firstWhere((e) => e.isActive).id
                : ''));
    if (selectedEmployee.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('No active employees to mark.')),
      );
      return;
    }
    DateTime selectedDate = date ?? _anchor;
    String status = 'absent';
    final reasonController =
        TextEditingController(text: 'Marked from Admin attendance screen');

    final saved = await showDialog<bool>(
      context: context,
      builder: (dialogContext) {
        return StatefulBuilder(
          builder: (context, setDialogState) {
            return AlertDialog(
              title: const Text('Mark day status'),
              content: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  DropdownButtonFormField<String>(
                    value: selectedEmployee,
                    decoration:
                        const InputDecoration(labelText: 'Employee'),
                    items: employees
                        .map((e) => DropdownMenuItem(
                            value: e.id,
                            child: Text('${e.fullName} (${e.employeeCode})')))
                        .toList(),
                    onChanged: (v) {
                      if (v != null) {
                        setDialogState(() => selectedEmployee = v);
                      }
                    },
                  ),
                  ListTile(
                    contentPadding: EdgeInsets.zero,
                    title: Text(fmtDate(selectedDate)),
                    subtitle: const Text('Date'),
                    trailing: const Icon(Icons.calendar_today_outlined),
                    onTap: () async {
                      final picked = await showDatePicker(
                        context: context,
                        initialDate: selectedDate,
                        firstDate: DateTime(2020),
                        lastDate: DateTime(2100),
                      );
                      if (picked != null) {
                        setDialogState(() => selectedDate = picked);
                      }
                    },
                  ),
                  DropdownButtonFormField<String>(
                    value: status,
                    decoration:
                        const InputDecoration(labelText: 'Mark as'),
                    items: const [
                      DropdownMenuItem(value: 'absent', child: Text('Absent')),
                      DropdownMenuItem(value: 'holiday', child: Text('Holiday')),
                      DropdownMenuItem(value: 'weekly_off', child: Text('Weekly Off')),
                      DropdownMenuItem(value: 'leave', child: Text('Approved Leave')),
                    ],
                    onChanged: (v) {
                      if (v != null) setDialogState(() => status = v);
                    },
                  ),
                  const SizedBox(height: 12),
                  TextField(
                    controller: reasonController,
                    decoration: const InputDecoration(
                        labelText: 'Reason (audit log)'),
                  ),
                ],
              ),
              actions: [
                TextButton(
                  onPressed: () => Navigator.pop(dialogContext, false),
                  child: const Text('Cancel'),
                ),
                FilledButton(
                  onPressed: () => Navigator.pop(dialogContext, true),
                  child: const Text('Mark'),
                ),
              ],
            );
          },
        );
      },
    );
    if (saved != true || !mounted) return;
    try {
      await ref.read(adminServiceProvider).markDayStatus(
            organizationId: session.organizationId,
            actorId: session.profileId,
            employeeId: selectedEmployee,
            date: selectedDate,
            status: status,
            reason: reasonController.text.trim(),
          );
      bumpRefresh(ref);
      if (!context.mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
            content: Text(
                'Marked as ${statusLabel(status)} on ${fmtDateShort(selectedDate)}.')),
      );
    } catch (e) {
      if (!context.mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Failed: $e')),
      );
    }
  }

  List<List<Object?>> _csvRows(_AttendanceData data, List<AttendanceRecord> rows) {
    return rows.where((r) => r.id.isNotEmpty).map((r) {
      final e = data.employeesById[r.employeeId];
      final sch = data.schedules[r.employeeId];
      final shift = sch?.shift ??
          const ShiftInput(startMinutes: 9 * 60, endMinutes: 18 * 60);
      final c = computeDay(
          date: r.date,
          shift: shift,
          isHoliday: r.status == 'holiday',
          timeIn: r.timeIn,
          timeOut: r.timeOut);
      return <Object?>[
        dateKey(r.date),
        e?.employeeCode ?? '',
        e?.fullName ?? '',
        r.timeIn?.toIso8601String() ?? '',
        r.timeOut?.toIso8601String() ?? '',
        _displayStatus(data, r),
        c.workingMinutes,
        c.lateMinutes,
        c.earlyDepartureMinutes,
        r.isOfflineRecorded ? 'offline' : 'online',
        r.source,
      ];
    }).toList();
  }

  static const _exportHeaders = [
    'Date', 'Employee ID', 'Name', 'Time In', 'Time Out', 'Status',
    'Working Minutes', 'Late Minutes', 'Early Departure Minutes',
    'Recorded', 'Source',
  ];

  Future<void> _exportCsv(_AttendanceData data, List<AttendanceRecord> rows) async {
    final (f, t) = _range;
    final csv = buildCsv(_exportHeaders, _csvRows(data, rows));
    await shareTextFile(
      'attendance_${dateKey(f)}_${dateKey(t)}.csv',
      csv,
      'Attendance report ${fmtDateShort(f)} – ${fmtDateShort(t)}',
    );
  }

  Future<void> _exportPdf(_AttendanceData data, List<AttendanceRecord> rows) async {
    final (f, t) = _range;
    await sharePdfTable(
      title: 'Attendance Report (${fmtDateShort(f)} – ${fmtDateShort(t)})',
      filename: 'attendance_${dateKey(f)}_${dateKey(t)}.pdf',
      headers: _exportHeaders,
      rows: _csvRows(data, rows)
          .map((r) => r.map((c) => c?.toString() ?? '').toList())
          .toList(),
    );
  }
}

class _AttendanceData {
  final Map<String, EmployeeRecord> employeesById;
  final Map<String, WorkScheduleRecord> schedules;
  final List<AttendanceRecord> records;
  const _AttendanceData({
    required this.employeesById,
    required this.schedules,
    required this.records,
  });
}
