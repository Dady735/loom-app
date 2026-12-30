import 'package:attendance_core/attendance_core.dart';
import 'package:flutter/material.dart';

const policyLabels = {
  DeductionPolicy.none: 'No deduction',
  DeductionPolicy.fixed: 'Fixed amount',
  DeductionPolicy.perMinute: 'Per minute',
  DeductionPolicy.doublePerMinute: 'Per minute × 2 (double)',
  DeductionPolicy.perHour: 'Per hour (rounded up)',
};

class PolicyDropdown extends StatelessWidget {
  final DeductionPolicy value;
  final ValueChanged<DeductionPolicy> onChanged;
  final String label;
  const PolicyDropdown({
    super.key,
    required this.value,
    required this.onChanged,
    required this.label,
  });

  @override
  Widget build(BuildContext context) {
    return DropdownButtonFormField<DeductionPolicy>(
      value: value,
      decoration: InputDecoration(labelText: label),
      items: DeductionPolicy.values
          .map((p) => DropdownMenuItem(
                value: p,
                child: Text(policyLabels[p]!),
              ))
          .toList(),
      onChanged: (v) {
        if (v != null) onChanged(v);
      },
    );
  }
}

class SalaryTypeDropdown extends StatelessWidget {
  final SalaryType value;
  final ValueChanged<SalaryType> onChanged;
  const SalaryTypeDropdown(
      {super.key, required this.value, required this.onChanged});

  @override
  Widget build(BuildContext context) {
    return DropdownButtonFormField<SalaryType>(
      value: value,
      decoration: const InputDecoration(labelText: 'Salary type'),
      items: const [
        DropdownMenuItem(value: SalaryType.monthly, child: Text('Monthly fixed salary')),
        DropdownMenuItem(value: SalaryType.daily, child: Text('Daily wage')),
        DropdownMenuItem(value: SalaryType.hourly, child: Text('Hourly wage')),
      ],
      onChanged: (v) {
        if (v != null) onChanged(v);
      },
    );
  }
}

class LeaveRuleDropdown extends StatelessWidget {
  final LeaveDeductionRule value;
  final ValueChanged<LeaveDeductionRule> onChanged;
  const LeaveRuleDropdown(
      {super.key, required this.value, required this.onChanged});

  @override
  Widget build(BuildContext context) {
    return DropdownButtonFormField<LeaveDeductionRule>(
      value: value,
      decoration: const InputDecoration(
          labelText: 'Approved leave — salary rule'),
      items: const [
        DropdownMenuItem(value: LeaveDeductionRule.paid, child: Text('Paid (no deduction)')),
        DropdownMenuItem(value: LeaveDeductionRule.unpaid, child: Text('Unpaid (full day deducted)')),
        DropdownMenuItem(value: LeaveDeductionRule.half, child: Text('Half pay')),
      ],
      onChanged: (v) {
        if (v != null) onChanged(v);
      },
    );
  }
}
