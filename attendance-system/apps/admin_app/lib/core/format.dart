import 'package:intl/intl.dart';

String fmtDate(DateTime d) => DateFormat('EEE, dd MMM yyyy').format(d);
String fmtDateShort(DateTime d) => DateFormat('dd MMM yyyy').format(d);
String fmtMonth(DateTime d) => DateFormat('MMMM yyyy').format(d);
String fmtTime(DateTime? t) =>
    t == null ? '—' : DateFormat('hh:mm a').format(t);

/// 'yyyy-MM-dd'
String dateKey(DateTime d) =>
    '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

String fmtDuration(int minutes) {
  if (minutes <= 0) return '0m';
  final h = minutes ~/ 60;
  final m = minutes % 60;
  if (h == 0) return '${m}m';
  if (m == 0) return '${h}h';
  return '${h}h ${m}m';
}

String fmtMoney(num value) {
  final formatted = NumberFormat('#,##0.00').format(value.toDouble());
  return formatted;
}

String statusLabel(String status) => switch (status) {
      'present' => 'Present',
      'late' => 'Late',
      'absent' => 'Absent',
      'incomplete' => 'Incomplete',
      'leave' => 'On Leave',
      'holiday' => 'Holiday',
      'weekly_off' => 'Weekly Off',
      _ => status,
    };

/// Postgres dow index -> label (Sunday=0).
const weekDayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const weekDayFullNames = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

String fmtShiftTime(int minutes) {
  final h = (minutes ~/ 60).toString().padLeft(2, '0');
  final m = (minutes % 60).toString().padLeft(2, '0');
  return '$h:$m';
}
