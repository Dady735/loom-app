import 'package:admin_app/core/format.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('dateKey formats yyyy-MM-dd with zero padding', () {
    expect(dateKey(DateTime(2026, 1, 5)), '2026-01-05');
    expect(dateKey(DateTime(2026, 12, 25)), '2026-12-25');
  });

  test('fmtDuration handles hours/minutes', () {
    expect(fmtDuration(0), '0m');
    expect(fmtDuration(540), '9h');
    expect(fmtDuration(95), '1h 35m');
  });

  test('fmtMoney groups thousands', () {
    expect(fmtMoney(31000), contains('31,000'));
  });

  test('statusLabel maps known statuses', () {
    expect(statusLabel('late'), 'Late');
    expect(statusLabel('holiday'), 'Holiday');
  });
}
