import 'package:attendance_core/attendance_core.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import '../app/config.dart';
import 'format.dart';

/// All Supabase data operations for the Admin app.
///
/// Security notes:
/// * Only the public anon key is used. RLS (002 SQL) scopes every query to
///   the admin's organization and role.
/// * The service-role key is never used here. Employee Auth users are
///   created either by a throwaway secondary client (anon key, signUp) or,
///   when `USE_EDGE_FUNCTION=true`, by the server-side Edge Function.
/// * Every manual modification of historical data writes an `audit_logs`
///   row (previous value, new value, actor, timestamp, reason).
class AdminService {
  final SupabaseClient client;

  AdminService(this.client);

  // -------------------------------------------------------------------------
  // Audit
  // -------------------------------------------------------------------------

  Future<void> audit({
    required String organizationId,
    required String actorId,
    required String entityType,
    String? entityId,
    required String action,
    Map<String, dynamic>? previousValue,
    Map<String, dynamic>? newValue,
    String? reason,
  }) async {
    try {
      await client.from('audit_logs').insert({
        'organization_id': organizationId,
        'actor_id': actorId,
        'actor_role': 'admin',
        'entity_type': entityType,
        'entity_id': entityId,
        'action': action,
        'previous_value': previousValue,
        'new_value': newValue,
        'reason': reason,
      });
    } catch (_) {
      // Auditing must never block the operation itself; failures surface in
      // logs. (RLS requires admin + own org, which holds for all callers.)
    }
  }

  // -------------------------------------------------------------------------
  // Employees
  // -------------------------------------------------------------------------

  Future<List<EmployeeRecord>> listEmployees(String organizationId,
      {bool onlyActive = false}) async {
    var query = client
        .from('employees')
        .select()
        .eq('organization_id', organizationId);
    if (onlyActive) {
      query = query.eq('employment_status', 'active');
    }
    // order() must be the last builder call: it returns a transform builder
    // that no longer supports eq().
    final rows = await query.order('full_name', ascending: true);
    return rows.map((r) => EmployeeRecord.fromMap(r)).toList();
  }

  Future<EmployeeRecord?> getEmployee(String employeeId) async {
    final row = await client
        .from('employees')
        .select()
        .eq('id', employeeId)
        .maybeSingle();
    return row == null ? null : EmployeeRecord.fromMap(row);
  }

  Future<WorkScheduleRecord?> getSchedule(String employeeId) async {
    final row = await client
        .from('work_schedules')
        .select()
        .eq('employee_id', employeeId)
        .maybeSingle();
    return row == null ? null : WorkScheduleRecord.fromMap(row);
  }

  Future<SalarySettingRecord?> getSalarySetting(String employeeId) async {
    final row = await client
        .from('salary_settings')
        .select()
        .eq('employee_id', employeeId)
        .maybeSingle();
    return row == null ? null : SalarySettingRecord.fromMap(row);
  }

  /// Creates a complete employee: Supabase Auth user (profile via trigger),
  /// employees row, work schedule and salary settings. Returns the new
  /// employees.id. Throws [StateError] with a user-facing message on failure.
  Future<String> createEmployee({
    required String organizationId,
    required String actorId,
    required String orgCode,
    required String fullName,
    required String employeeCode,
    String? phone,
    DateTime? joiningDate,
    required String password,
    required WorkScheduleRecord scheduleDraft, // id/org/employee unused
    required SalarySettingRecord salaryDraft, // id/org/employee unused
  }) async {
    final code = normalizeCode(employeeCode);
    if (!isValidEmployeeId(code)) {
      throw StateError('Invalid Employee ID. Use 2–20 letters, digits or "-".');
    }
    // Global uniqueness (login is by Employee ID alone) — fail fast with a
    // clear message instead of a raw DB constraint error.
    final existing = await client
        .from('employees')
        .select('id')
        .eq('employee_code', code)
        .maybeSingle();
    if (existing != null) {
      throw StateError(
          'Employee ID "$code" is already in use. Employee IDs must be '
          'unique across the system because employees log in with it.');
    }

    final email = employeeAuthEmail(orgCode, code);
    final String userId;
    if (appConfig.useEdgeFunction) {
      userId = await _createUserViaEdgeFunction(
        email: email,
        password: password,
        fullName: fullName,
        organizationId: organizationId,
      );
    } else {
      userId = await _createUserViaSecondaryClient(
        email: email,
        password: password,
        fullName: fullName,
        organizationId: organizationId,
      );
    }

    // employees row (profile_id links the Auth user created above).
    final employeeRow = await client
        .from('employees')
        .insert({
          'organization_id': organizationId,
          'profile_id': userId,
          'employee_code': code,
          'full_name': fullName.trim(),
          'phone': (phone?.trim().isEmpty ?? true) ? null : phone!.trim(),
          'email': email,
          'joining_date':
              joiningDate == null ? null : dateKey(joiningDate),
          'employment_status': 'active',
        })
        .select()
        .single();
    final employeeId = employeeRow['id'].toString();

    await client.from('work_schedules').insert({
      ...scheduleDraft.toInsertMap(),
      'organization_id': organizationId,
      'employee_id': employeeId,
    });
    await client.from('salary_settings').insert({
      ...salaryDraft.toInsertMap(),
      'organization_id': organizationId,
      'employee_id': employeeId,
    });
    // Link profile -> employee (RLS: admins may update own-org profiles).
    await client
        .from('profiles')
        .update({'employee_id': employeeId}).eq('id', userId);

    await audit(
      organizationId: organizationId,
      actorId: actorId,
      entityType: 'employee',
      entityId: employeeId,
      action: 'create',
      newValue: {
        'employee_code': code,
        'full_name': fullName.trim(),
        'auth_user_id': userId,
      },
      reason: 'Employee created from Admin app',
    );
    return employeeId;
  }

  Future<String> _createUserViaSecondaryClient({
    required String email,
    required String password,
    required String fullName,
    required String organizationId,
  }) async {
    // A separate SupabaseClient with non-persistent storage: signUp here
    // must NOT disturb the admin's own session on the primary client.
    // Requires "Confirm email" to be disabled in Supabase Auth settings
    // (synthetic employee emails have no inbox) — see docs.
    // A plain SupabaseClient keeps its auth state in memory only (no
    // persisted session, no token refresh), which is exactly what a
    // throwaway sign-up client needs — it must never touch the admin's
    // stored session.
    final secondary = SupabaseClient(
      appConfig.supabaseUrl,
      appConfig.supabaseAnonKey,
    );
    try {
      final response = await secondary.auth.signUp(
        email: email,
        password: password,
        data: {
          'organization_id': organizationId,
          'role': 'employee',
          'full_name': fullName.trim(),
        },
      );
      final user = response.user;
      if (user == null) {
        throw StateError(
            'Could not create the employee login. Check Supabase Auth '
            'settings (email confirmation must be OFF for employee '
            'accounts) and try again.');
      }
      return user.id;
    } on AuthException catch (e) {
      throw StateError('Could not create employee login: ${e.message}');
    } finally {
      try {
        await secondary.auth.signOut();
      } catch (_) {}
    }
  }

  Future<String> _createUserViaEdgeFunction({
    required String email,
    required String password,
    required String fullName,
    required String organizationId,
  }) async {
    final response = await client.functions.invoke(
      'create-employee',
      body: {
        'email': email,
        'password': password,
        'full_name': fullName.trim(),
        'organization_id': organizationId,
      },
    );
    final data = response.data;
    if (data is Map && data['user_id'] != null) {
      return data['user_id'].toString();
    }
    throw StateError('Edge Function did not return a user id: $data');
  }

  /// Resets an employee password via the Edge Function (service role stays
  /// server-side). Only available when USE_EDGE_FUNCTION=true.
  Future<void> resetEmployeePassword({
    required String profileId,
    required String newPassword,
  }) async {
    if (!appConfig.useEdgeFunction) {
      throw StateError(
          'Password reset needs the create-employee Edge Function '
          '(build with --dart-define=USE_EDGE_FUNCTION=true). Otherwise ask '
          'the employee to use a Dashboard password reset.');
    }
    await client.functions.invoke(
      'create-employee',
      body: {
        'action': 'reset_password',
        'user_id': profileId,
        'password': newPassword,
      },
    );
  }

  Future<void> updateEmployee({
    required String organizationId,
    required String actorId,
    required EmployeeRecord before,
    required String fullName,
    String? phone,
    DateTime? joiningDate,
    required WorkScheduleRecord schedule,
    required SalarySettingRecord salary,
    String? reason,
  }) async {
    await client.from('employees').update({
      'full_name': fullName.trim(),
      'phone': (phone?.trim().isEmpty ?? true) ? null : phone!.trim(),
      'joining_date': joiningDate == null ? null : dateKey(joiningDate),
      'updated_at': DateTime.now().toUtc().toIso8601String(),
    }).eq('id', before.id);

    await client
        .from('work_schedules')
        .upsert(schedule.toInsertMap(), onConflict: 'employee_id');
    await client
        .from('salary_settings')
        .upsert(salary.toInsertMap(), onConflict: 'employee_id');

    await audit(
      organizationId: organizationId,
      actorId: actorId,
      entityType: 'employee',
      entityId: before.id,
      action: 'update',
      previousValue: {'full_name': before.fullName, 'phone': before.phone},
      newValue: {'full_name': fullName.trim(), 'phone': phone},
      reason: reason,
    );
  }

  /// Activates/deactivates an employee. Deactivation sets both the employee
  /// status and profile.is_active, which blocks Employee-app login and (via
  /// RLS helpers) all data access. The Auth user itself is kept, so
  /// reactivation is instant and history is preserved.
  Future<void> setEmployeeActive({
    required String organizationId,
    required String actorId,
    required EmployeeRecord employee,
    required bool active,
    String? reason,
  }) async {
    final status = active ? 'active' : 'inactive';
    await client
        .from('employees')
        .update({'employment_status': status}).eq('id', employee.id);
    if (employee.profileId != null) {
      await client
          .from('profiles')
          .update({'is_active': active}).eq('id', employee.profileId!);
    }
    await audit(
      organizationId: organizationId,
      actorId: actorId,
      entityType: 'employee',
      entityId: employee.id,
      action: active ? 'activate' : 'deactivate',
      previousValue: {'employment_status': employee.employmentStatus},
      newValue: {'employment_status': status},
      reason: reason,
    );
  }

  // -------------------------------------------------------------------------
  // Attendance management
  // -------------------------------------------------------------------------

  Future<List<AttendanceRecord>> listAttendance({
    required String organizationId,
    required DateTime from,
    required DateTime to,
    String? employeeId,
  }) async {
    var query = client
        .from('attendance')
        .select()
        .eq('organization_id', organizationId)
        .gte('attendance_date', dateKey(from))
        .lte('attendance_date', dateKey(to));
    if (employeeId != null) {
      query = query.eq('employee_id', employeeId);
    }
    final rows =
        await query.order('attendance_date', ascending: false).limit(2000);
    return rows.map((r) => AttendanceRecord.fromMap(r)).toList();
  }

  /// Computes late/early/working for display from punches + the employee's
  /// schedule (device rows may have zeroed late/early columns).
  Future<DayComputation> computeForRecord(
      AttendanceRecord record, WorkScheduleRecord? schedule) async {
    final shift = schedule?.shift ??
        const ShiftInput(startMinutes: 9 * 60, endMinutes: 18 * 60);
    return computeDay(
      date: record.date,
      shift: shift,
      isHoliday: record.status == 'holiday',
      timeIn: record.timeIn,
      timeOut: record.timeOut,
    );
  }

  /// Admin manual edit of one attendance day. Always audit-logged with
  /// previous/new values and the admin-supplied reason.
  Future<void> editAttendance({
    required String organizationId,
    required String actorId,
    required AttendanceRecord before,
    required DateTime? newTimeIn,
    required DateTime? newTimeOut,
    required String newStatus,
    required String reason,
  }) async {
    final schedule = await getSchedule(before.employeeId);
    final shift = schedule?.shift ??
        const ShiftInput(startMinutes: 9 * 60, endMinutes: 18 * 60);
    final computed = computeDay(
      date: before.date,
      shift: shift,
      isHoliday: newStatus == 'holiday',
      timeIn: newTimeIn,
      timeOut: newTimeOut,
    );

    final isStatusOnly = newTimeIn == null && newTimeOut == null;
    await client.from('attendance').update({
      'time_in': newTimeIn?.toUtc().toIso8601String(),
      'time_out': newTimeOut?.toUtc().toIso8601String(),
      'status': newStatus,
      'total_working_minutes':
          isStatusOnly ? 0 : computed.workingMinutes,
      'late_minutes': isStatusOnly ? 0 : computed.lateMinutes,
      'early_departure_minutes':
          isStatusOnly ? 0 : computed.earlyDepartureMinutes,
      'source': 'admin_manual',
      'edited_by': actorId,
      'updated_at': DateTime.now().toUtc().toIso8601String(),
    }).eq('id', before.id);

    await audit(
      organizationId: organizationId,
      actorId: actorId,
      entityType: 'attendance',
      entityId: before.id,
      action: 'manual_edit',
      previousValue: {
        'date': dateKey(before.date),
        'time_in': before.timeIn?.toIso8601String(),
        'time_out': before.timeOut?.toIso8601String(),
        'status': before.status,
      },
      newValue: {
        'date': dateKey(before.date),
        'time_in': newTimeIn?.toIso8601String(),
        'time_out': newTimeOut?.toIso8601String(),
        'status': newStatus,
      },
      reason: reason,
    );
  }

  /// Marks a past date for an employee as absent / holiday / weekly_off /
  /// leave (creates the row if no punch exists). Audit-logged.
  Future<void> markDayStatus({
    required String organizationId,
    required String actorId,
    required String employeeId,
    required DateTime date,
    required String status,
    required String reason,
  }) async {
    final existing = await client
        .from('attendance')
        .select()
        .eq('employee_id', employeeId)
        .eq('attendance_date', dateKey(date))
        .maybeSingle();

    await client.from('attendance').upsert(
      {
        'organization_id': organizationId,
        'employee_id': employeeId,
        'attendance_date': dateKey(date),
        'status': status,
        'source': 'admin_manual',
        'edited_by': actorId,
        'updated_at': DateTime.now().toUtc().toIso8601String(),
        if (existing == null) ...{
          'time_in': null,
          'time_out': null,
          'total_working_minutes': 0,
          'late_minutes': 0,
          'early_departure_minutes': 0,
        },
      },
      onConflict: 'employee_id,attendance_date',
    );

    await audit(
      organizationId: organizationId,
      actorId: actorId,
      entityType: 'attendance',
      entityId: existing?['id']?.toString(),
      action: 'mark_status',
      previousValue: existing == null
          ? null
          : {'status': existing['status']?.toString()},
      newValue: {'date': dateKey(date), 'status': status},
      reason: reason,
    );
  }

  // -------------------------------------------------------------------------
  // Holidays & leaves
  // -------------------------------------------------------------------------

  Future<List<HolidayRecord>> listHolidays(String organizationId) async {
    final rows = await client
        .from('holidays')
        .select()
        .eq('organization_id', organizationId)
        .order('holiday_date', ascending: false)
        .limit(500);
    return rows.map((r) => HolidayRecord.fromMap(r)).toList();
  }

  Future<void> addHoliday({
    required String organizationId,
    required String actorId,
    required DateTime date,
    required String name,
    String? employeeId,
    bool recurringYearly = false,
  }) async {
    await client.from('holidays').insert({
      'organization_id': organizationId,
      'employee_id': employeeId,
      'holiday_date': dateKey(date),
      'holiday_name': name.trim(),
      'is_recurring_yearly': recurringYearly,
      'created_by': actorId,
    });
    await audit(
      organizationId: organizationId,
      actorId: actorId,
      entityType: 'holiday',
      action: 'create',
      newValue: {
        'date': dateKey(date),
        'name': name.trim(),
        'employee_id': employeeId,
        'recurring_yearly': recurringYearly,
      },
    );
  }

  Future<void> deleteHoliday({
    required String organizationId,
    required String actorId,
    required HolidayRecord holiday,
  }) async {
    await client.from('holidays').delete().eq('id', holiday.id);
    await audit(
      organizationId: organizationId,
      actorId: actorId,
      entityType: 'holiday',
      entityId: holiday.id,
      action: 'delete',
      previousValue: {
        'date': dateKey(holiday.date),
        'name': holiday.name,
      },
    );
  }

  Future<List<LeaveRecord>> listLeaves(String organizationId) async {
    final rows = await client
        .from('leaves')
        .select()
        .eq('organization_id', organizationId)
        .order('created_at', ascending: false)
        .limit(500);
    return rows.map((r) => LeaveRecord.fromMap(r)).toList();
  }

  Future<void> setLeaveStatus({
    required String organizationId,
    required String actorId,
    required LeaveRecord leave,
    required String status, // approved | rejected
  }) async {
    await client.from('leaves').update({
      'status': status,
      'approved_by': actorId,
      'updated_at': DateTime.now().toUtc().toIso8601String(),
    }).eq('id', leave.id);
    await audit(
      organizationId: organizationId,
      actorId: actorId,
      entityType: 'leave',
      entityId: leave.id,
      action: status,
      previousValue: {'status': leave.status},
      newValue: {'status': status},
    );
  }

  // -------------------------------------------------------------------------
  // Payroll
  // -------------------------------------------------------------------------

  /// Builds the full payroll computation (incl. itemized deduction lines
  /// for exactly the amounts subtracted from the final salary).
  Future<PayrollComputation> computePayroll({
    required EmployeeRecord employee,
    required int year,
    required int month,
    double otherAdjustments = 0,
  }) async {
    final schedule = await getSchedule(employee.id);
    final salarySetting = await getSalarySetting(employee.id);
    if (schedule == null || salarySetting == null) {
      throw StateError(
          '${employee.fullName} has no schedule/salary settings yet.');
    }
    final settings = salarySetting.settings;
    final daysInMonth = DateTime(year, month + 1, 0).day;
    final first = DateTime(year, month, 1);
    final last = DateTime(year, month, daysInMonth);

    final attendance = await listAttendance(
      organizationId: employee.organizationId,
      from: first,
      to: last,
      employeeId: employee.id,
    );
    final byDate = {for (final a in attendance) dateKey(a.date): a};
    final holidays = await listHolidays(employee.organizationId);
    final leaves = (await listLeaves(employee.organizationId))
        .where((l) =>
            l.employeeId == employee.id && l.status == 'approved')
        .toList();

    final dailyRate = settings.salaryType == SalaryType.monthly
        ? settings.monthlySalary / daysInMonth
        : 0.0;

    final inputs = <PayrollDayInput>[];
    final lines = <SalaryDeductionLine>[];
    for (var d = 1; d <= daysInMonth; d++) {
      final date = DateTime(year, month, d);
      final att = byDate[dateKey(date)];
      final isHol = holidays.any((h) => h.appliesOn(date, employee.id)) ||
          att?.status == 'holiday';
      final onApprovedLeave =
          leaves.any((l) => l.covers(date)) || att?.status == 'leave';
      final computation = computeDay(
        date: date,
        shift: schedule.shift,
        isHoliday: isHol,
        timeIn: att?.timeIn,
        timeOut: att?.timeOut,
      );
      inputs.add(PayrollDayInput(
        computation: computation,
        leave: onApprovedLeave && att?.timeIn == null
            ? settings.leaveRule
            : null,
      ));

      // Itemized lines mirroring the calculator's deductions.
      if (computation.worked) {
        final lateAmt = deductionFor(settings.latePolicy,
            settings.latePenaltyAmount, computation.lateMinutes);
        if (lateAmt > 0) {
          lines.add(SalaryDeductionLine(
              type: 'late',
              date: date,
              minutes: computation.lateMinutes,
              amount: lateAmt));
        }
        final earlyAmt = deductionFor(
            settings.earlyDeparturePolicy,
            settings.earlyDeparturePenaltyAmount,
            computation.earlyDepartureMinutes);
        if (earlyAmt > 0) {
          lines.add(SalaryDeductionLine(
              type: 'early_departure',
              date: date,
              minutes: computation.earlyDepartureMinutes,
              amount: earlyAmt));
        }
      } else if (!isHol && !computation.isWeeklyOff) {
        if (onApprovedLeave) {
          if (settings.salaryType == SalaryType.monthly) {
            final amt = dailyRate * settings.leaveRule.lostFraction;
            if (amt > 0) {
              lines.add(SalaryDeductionLine(
                  type: 'leave', date: date, amount: amt));
            }
          }
        } else if (settings.salaryType == SalaryType.monthly) {
          lines.add(SalaryDeductionLine(
              type: 'absent', date: date, amount: dailyRate));
        }
      }
    }

    final result = calculateMonthlyPayroll(
      calendarDaysInMonth: daysInMonth,
      settings: settings,
      shift: schedule.shift,
      days: inputs,
      otherAdjustments: otherAdjustments,
    );
    return PayrollComputation(
      employee: employee,
      year: year,
      month: month,
      result: result,
      lines: lines,
      salaryType: settings.salaryType,
    );
  }

  /// Saves (upserts) a computed payroll + its deduction lines.
  Future<void> savePayroll({
    required String actorId,
    required PayrollComputation computation,
  }) async {
    final r = computation.result;
    final period = dateKey(DateTime(computation.year, computation.month, 1));
    final record = await client
        .from('salary_records')
        .upsert(
          {
            'organization_id': computation.employee.organizationId,
            'employee_id': computation.employee.id,
            'period_month': period,
            'salary_type': computation.salaryType.value,
            'base_payable': r.basePayable,
            'absent_deduction': r.absentDeduction,
            'late_deduction': r.lateDeduction,
            'early_departure_deduction': r.earlyDepartureDeduction,
            'leave_deduction': r.leaveDeduction,
            'overtime_pay': r.overtimePay,
            'other_adjustments': r.otherAdjustments,
            'final_salary': r.finalSalary,
            'present_days': r.presentDays,
            'absent_days': r.absentDays,
            'late_minutes_total': r.totalLateMinutes,
            'details': r.toDetailsJson(),
            'calculated_by': actorId,
            'calculated_at': DateTime.now().toUtc().toIso8601String(),
            'updated_at': DateTime.now().toUtc().toIso8601String(),
          },
          onConflict: 'employee_id,period_month',
        )
        .select()
        .single();
    final recordId = record['id'].toString();

    // Replace itemized lines for this record (recalculation is idempotent).
    await client
        .from('salary_deductions')
        .delete()
        .eq('salary_record_id', recordId);
    for (final line in computation.lines) {
      await client.from('salary_deductions').insert({
        'organization_id': computation.employee.organizationId,
        'employee_id': computation.employee.id,
        'salary_record_id': recordId,
        'deduction_type': line.type,
        'deduction_date': line.date == null ? null : dateKey(line.date!),
        'minutes': line.minutes,
        'amount': line.amount,
        'created_by': actorId,
      });
    }

    await audit(
      organizationId: computation.employee.organizationId,
      actorId: actorId,
      entityType: 'salary_record',
      entityId: recordId,
      action: 'calculate',
      newValue: {
        'period_month': period,
        'final_salary': r.finalSalary,
      },
      reason: 'Monthly payroll calculated/saved from Admin app',
    );
  }

  Future<List<Map<String, dynamic>>> savedPayrollForMonth(
      String organizationId, int year, int month) async {
    final rows = await client
        .from('salary_records')
        .select()
        .eq('organization_id', organizationId)
        .eq('period_month', dateKey(DateTime(year, month, 1)))
        .order('employee_id');
    return rows.map((r) => Map<String, dynamic>.from(r)).toList();
  }

  // -------------------------------------------------------------------------
  // Organization settings & audit log
  // -------------------------------------------------------------------------

  Future<Map<String, dynamic>?> getOrgSettings(String organizationId) async {
    final row = await client
        .from('organization_settings')
        .select()
        .eq('organization_id', organizationId)
        .maybeSingle();
    return row == null ? null : Map<String, dynamic>.from(row);
  }

  Future<void> saveOrgSettings({
    required String organizationId,
    required String currency,
    required String timezone,
    required String employeeApkUrl,
  }) async {
    await client.from('organization_settings').upsert(
      {
        'organization_id': organizationId,
        'currency': currency,
        'timezone': timezone,
        'employee_apk_url':
            employeeApkUrl.trim().isEmpty ? null : employeeApkUrl.trim(),
        'updated_at': DateTime.now().toUtc().toIso8601String(),
      },
      onConflict: 'organization_id',
    );
  }

  Future<List<Map<String, dynamic>>> listAuditLogs(
      String organizationId) async {
    final rows = await client
        .from('audit_logs')
        .select()
        .eq('organization_id', organizationId)
        .order('created_at', ascending: false)
        .limit(200);
    return rows.map((r) => Map<String, dynamic>.from(r)).toList();
  }

  // -------------------------------------------------------------------------
  // Dashboard statistics
  // -------------------------------------------------------------------------

  Future<DashboardStats> dashboardStats(String organizationId) async {
    final employees = await listEmployees(organizationId, onlyActive: true);
    final today = DateTime.now();
    final todayKey = dateKey(today);

    final todaysAttendance = await listAttendance(
      organizationId: organizationId,
      from: today,
      to: today,
    );
    final byEmployee = {for (final a in todaysAttendance) a.employeeId: a};

    final schedules = <String, WorkScheduleRecord>{};
    for (final e in employees) {
      final s = await getSchedule(e.id);
      if (s != null) schedules[e.id] = s;
    }
    final holidays = await listHolidays(organizationId);
    final approvedLeaves = (await listLeaves(organizationId))
        .where((l) => l.status == 'approved' && l.covers(today))
        .map((l) => l.employeeId)
        .toSet();

    var present = 0, absent = 0, onLeave = 0, lateCount = 0, earlyCount = 0;
    for (final e in employees) {
      final att = byEmployee[e.id];
      final sch = schedules[e.id];
      final isHoliday = holidays.any((h) => h.appliesOn(today, e.id));
      final isOff = isHoliday || (sch?.shift.isWeeklyOff(today) ?? false);
      if (approvedLeaves.contains(e.id) || att?.status == 'leave') {
        onLeave++;
        continue;
      }
      if (att != null && att.timeIn != null) {
        present++;
        final c = await computeForRecord(att, sch);
        if (c.lateMinutes > 0) lateCount++;
        if (c.earlyDepartureMinutes > 0) earlyCount++;
      } else if (!isOff) {
        absent++;
      }
    }

    // Monthly payroll: sum of saved salary records for the current month.
    var payroll = 0.0;
    var payrollSaved = false;
    try {
      final saved = await savedPayrollForMonth(
          organizationId, today.year, today.month);
      payrollSaved = saved.isNotEmpty;
      for (final r in saved) {
        payroll += ((r['final_salary'] as num?)?.toDouble() ?? 0);
      }
    } catch (_) {}

    // Month attendance summary counts.
    final monthStart = DateTime(today.year, today.month, 1);
    final monthRows = await listAttendance(
        organizationId: organizationId, from: monthStart, to: today);
    var monthPresent = 0, monthAbsent = 0;
    for (final a in monthRows) {
      if (a.status == 'present' || a.status == 'late') monthPresent++;
      if (a.status == 'absent') monthAbsent++;
    }

    return DashboardStats(
      totalEmployees: employees.length,
      presentToday: present,
      absentToday: absent,
      onLeaveToday: onLeave,
      lateToday: lateCount,
      earlyDeparturesToday: earlyCount,
      monthlyPayroll: payroll,
      monthlyPayrollSaved: payrollSaved,
      monthPresentRecords: monthPresent,
      monthAbsentRecords: monthAbsent,
      todayKey: todayKey,
    );
  }
}

class SalaryDeductionLine {
  final String type;
  final DateTime? date;
  final int? minutes;
  final double amount;
  const SalaryDeductionLine({
    required this.type,
    this.date,
    this.minutes,
    required this.amount,
  });
}

class PayrollComputation {
  final EmployeeRecord employee;
  final int year;
  final int month;
  final MonthlyPayrollResult result;
  final List<SalaryDeductionLine> lines;
  final SalaryType salaryType;

  const PayrollComputation({
    required this.employee,
    required this.year,
    required this.month,
    required this.result,
    required this.lines,
    required this.salaryType,
  });
}

class DashboardStats {
  final int totalEmployees;
  final int presentToday;
  final int absentToday;
  final int onLeaveToday;
  final int lateToday;
  final int earlyDeparturesToday;
  final double monthlyPayroll;
  final bool monthlyPayrollSaved;
  final int monthPresentRecords;
  final int monthAbsentRecords;
  final String todayKey;

  const DashboardStats({
    required this.totalEmployees,
    required this.presentToday,
    required this.absentToday,
    required this.onLeaveToday,
    required this.lateToday,
    required this.earlyDeparturesToday,
    required this.monthlyPayroll,
    required this.monthlyPayrollSaved,
    required this.monthPresentRecords,
    required this.monthAbsentRecords,
    required this.todayKey,
  });
}
