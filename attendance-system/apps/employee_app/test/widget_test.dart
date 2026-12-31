import 'package:employee_app/core/format.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('dateKey formats yyyy-MM-dd with zero padding', () {
    expect(dateKey(DateTime(2026, 1, 5)), '2026-01-05');
    expect(dateKey(DateTime(2026, 12, 25)), '2026-12-25');
  });

  test('fmtDuration handles hours/minutes', () {
    expect(fmtDuration(0), '0m');
    expect(fmtDuration(45), '45m');
    expect(fmtDuration(60), '1h');
    expect(fmtDuration(95), '1h 35m');
  });

  test('statusLabel maps known statuses', () {
    expect(statusLabel('present'), 'Present');
    expect(statusLabel('weekly_off'), 'Weekly Off');
    expect(statusLabel('custom'), 'custom');
  });
}
