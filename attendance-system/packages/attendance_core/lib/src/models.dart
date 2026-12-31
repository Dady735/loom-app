/// Row models shared by both apps. Field names mirror the Postgres schema
/// in `supabase/migrations/001_schema.sql`; `fromMap` accepts the
/// `Map<String, dynamic>` rows returned by PostgREST.
library;

import 'attendance_calculator.dart';
import 'salary_calculator.dart';

double _toDouble(Object? v) => v == null ? 0 : (v as num).toDouble();
int _toInt(Object? v) => v == null ? 0 : (v as num).toInt();
DateTime? _toDateTime(Object? v) =>
    v == null ? null : DateTime.parse(v.toString()).toLocal();
DateTime _dateOnly(DateTime d) => DateTime(d.year, d.month, d.day);

class EmployeeRecord {
  final String id;
  final String organizationId;
  final String? profileId;
  final String employeeCode;
  final String fullName;
  final String? phone;
  final String? email;
  final DateTime? joiningDate;
  final String employmentStatus; // active | inactive | suspended

  const EmployeeRecord({
    required this.id,
    required this.organizationId,
    this.profileId,
    required this.employeeCode,
    required this.fullName,
    this.phone,
    this.email,
    this.joiningDate,
    this.employmentStatus = 'active',
  });

  bool get isActive => employmentStatus == 'active';

  factory EmployeeRecord.fromMap(Map<String, dynamic> m) => EmployeeRecord(
        id: m['id'].toString(),
        organizationId: m['organization_id'].toString(),
        profileId: m['profile_id']?.toString(),
        employeeCode: m['employee_code'].toString(),
        fullName: (m['full_name'] ?? '').toString(),
        phone: m['phone']?.toString(),
        email: m['email']?.toString(),
        joiningDate:
            m['joining_date'] == null ? null : DateTime.parse(m['joining_date'].toString()),
        employmentStatus: (m['employment_status'] ?? 'active').toString(),
      );
}

class WorkScheduleRecord {
  final String id;
  final String organizationId;
  final String employeeId;
  final int startMinutes;
  final int endMinutes;
  final int graceMinutes;

  /// Postgres dows: Sunday=0 … Saturday=6.
  final Set<int> weeklyOffDays;

  const WorkScheduleRecord({
    required this.id,
    required this.organizationId,
    required this.employeeId,
    required this.startMinutes,
    required this.endMinutes,
    this.graceMinutes = 0,
    this.weeklyOffDays = const <int>{},
  });

  ShiftInput get shift => ShiftInput(
        startMinutes: startMinutes,
        endMinutes: endMinutes,
        graceMinutes: graceMinutes,
        weeklyOffDays: weeklyOffDays,
      );

  factory WorkScheduleRecord.fromMap(Map<String, dynamic> m) {
    final rawOff = m['weekly_off_days'];
    final off = <int>{};
    if (rawOff is List) {
      for (final v in rawOff) {
        off.add((v as num).toInt());
      }
    }
    return WorkScheduleRecord(
      id: m['id'].toString(),
      organizationId: m['organization_id'].toString(),
      employeeId: m['employee_id'].toString(),
      startMinutes: timeToMinutes(m['shift_start'].toString()),
      endMinutes: timeToMinutes(m['shift_end'].toString()),
      graceMinutes: _toInt(m['grace_period_minutes']),
      weeklyOffDays: off,
    );
  }

  Map<String, dynamic> toInsertMap() => {
        'organization_id': organizationId,
        'employee_id': employeeId,
        'shift_start': minutesToTime(startMinutes),
        'shift_end': minutesToTime(endMinutes),
        'grace_period_minutes': graceMinutes,
        'weekly_off_days': weeklyOffDays.toList()..sort(),
      };
}

class SalarySettingRecord {
  final String? id;
  final String organizationId;
  final String employeeId;
  final SalarySettingsInput settings;

  const SalarySettingRecord({
    this.id,
    required this.organizationId,
    required this.employeeId,
    required this.settings,
  });

  factory SalarySettingRecord.fromMap(Map<String, dynamic> m) =>
      SalarySettingRecord(
        id: m['id']?.toString(),
        organizationId: m['organization_id'].toString(),
        employeeId: m['employee_id'].toString(),
        settings: SalarySettingsInput(
          salaryType: SalaryType.fromValue(m['salary_type']?.toString()),
          monthlySalary: _toDouble(m['monthly_salary']),
          dailyWage: _toDouble(m['daily_wage']),
          hourlyWage: _toDouble(m['hourly_wage']),
          latePolicy: DeductionPolicy.fromValue(m['late_policy']?.toString()),
          latePenaltyAmount: _toDouble(m['late_penalty_amount']),
          earlyDeparturePolicy:
              DeductionPolicy.fromValue(m['early_departure_policy']?.toString()),
          earlyDeparturePenaltyAmount:
              _toDouble(m['early_departure_penalty_amount']),
          leaveRule:
              LeaveDeductionRule.fromValue(m['leave_deduction_rule']?.toString()),
          enableOvertime: m['enable_overtime'] == true,
          overtimeMultiplier: (m['overtime_multiplier'] as num?)?.toDouble() ?? 1.5,
        ),
      );

  Map<String, dynamic> toInsertMap() => {
        'organization_id': organizationId,
        'employee_id': employeeId,
        'salary_type': settings.salaryType.value,
        'monthly_salary': settings.monthlySalary,
        'daily_wage': settings.dailyWage,
        'hourly_wage': settings.hourlyWage,
        'late_policy': settings.latePolicy.dbValue,
        'late_penalty_amount': settings.latePenaltyAmount,
        'early_departure_policy': settings.earlyDeparturePolicy.dbValue,
        'early_departure_penalty_amount': settings.earlyDeparturePenaltyAmount,
        'leave_deduction_rule': settings.leaveRule.dbValue,
        'enable_overtime': settings.enableOvertime,
        'overtime_multiplier': settings.overtimeMultiplier,
      };
}

class AttendanceRecord {
  final String id;
  final String organizationId;
  final String employeeId;

  /// Calendar date in the organization's timezone (local midnight).
  final DateTime date;
  final DateTime? timeIn;
  final DateTime? timeOut;
  final String status;
  final int totalWorkingMinutes;
  final int lateMinutes;
  final int earlyDepartureMinutes;
  final bool isOfflineRecorded;
  final String source; // device | admin_manual | system
  final String? notes;

  const AttendanceRecord({
    required this.id,
    required this.organizationId,
    required this.employeeId,
    required this.date,
    this.timeIn,
    this.timeOut,
    this.status = 'present',
    this.totalWorkingMinutes = 0,
    this.lateMinutes = 0,
    this.earlyDepartureMinutes = 0,
    this.isOfflineRecorded = false,
    this.source = 'device',
    this.notes,
  });

  factory AttendanceRecord.fromMap(Map<String, dynamic> m) => AttendanceRecord(
        id: m['id'].toString(),
        organizationId: m['organization_id'].toString(),
        employeeId: m['employee_id'].toString(),
        date: _dateOnly(DateTime.parse(m['attendance_date'].toString())),
        timeIn: _toDateTime(m['time_in']),
        timeOut: _toDateTime(m['time_out']),
        status: (m['status'] ?? 'present').toString(),
        totalWorkingMinutes: _toInt(m['total_working_minutes']),
        lateMinutes: _toInt(m['late_minutes']),
        earlyDepartureMinutes: _toInt(m['early_departure_minutes']),
        isOfflineRecorded: m['is_offline_recorded'] == true,
        source: (m['source'] ?? 'device').toString(),
        notes: m['notes']?.toString(),
      );
}

class HolidayRecord {
  final String id;
  final String organizationId;
  final String? employeeId; // null = all employees
  final DateTime date;
  final String name;
  final bool isRecurringYearly;

  const HolidayRecord({
    required this.id,
    required this.organizationId,
    this.employeeId,
    required this.date,
    required this.name,
    this.isRecurringYearly = false,
  });

  /// True when this holiday applies on [day] (handles yearly recurrence).
  bool appliesOn(DateTime day, String? forEmployeeId) {
    if (employeeId != null && employeeId != forEmployeeId) return false;
    if (isRecurringYearly) {
      return date.month == day.month && date.day == day.day;
    }
    return _dateOnly(date) == _dateOnly(day);
  }

  factory HolidayRecord.fromMap(Map<String, dynamic> m) => HolidayRecord(
        id: m['id'].toString(),
        organizationId: m['organization_id'].toString(),
        employeeId: m['employee_id']?.toString(),
        date: _dateOnly(DateTime.parse(m['holiday_date'].toString())),
        name: (m['holiday_name'] ?? m['name'] ?? 'Holiday').toString(),
        isRecurringYearly: m['is_recurring_yearly'] == true,
      );
}

class LeaveRecord {
  final String id;
  final String organizationId;
  final String employeeId;
  final DateTime startDate;
  final DateTime endDate;
  final String leaveType;
  final String status; // pending | approved | rejected
  final String? reason;

  const LeaveRecord({
    required this.id,
    required this.organizationId,
    required this.employeeId,
    required this.startDate,
    required this.endDate,
    this.leaveType = 'leave',
    this.status = 'pending',
    this.reason,
  });

  bool covers(DateTime day) =>
      !_dateOnly(day).isBefore(_dateOnly(startDate)) &&
      !_dateOnly(day).isAfter(_dateOnly(endDate));

  factory LeaveRecord.fromMap(Map<String, dynamic> m) => LeaveRecord(
        id: m['id'].toString(),
        organizationId: m['organization_id'].toString(),
        employeeId: m['employee_id'].toString(),
        startDate: _dateOnly(DateTime.parse(m['start_date'].toString())),
        endDate: _dateOnly(DateTime.parse(m['end_date'].toString())),
        leaveType: (m['leave_type'] ?? 'leave').toString(),
        status: (m['status'] ?? 'pending').toString(),
        reason: m['reason']?.toString(),
      );
}
