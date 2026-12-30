import 'package:intl/intl.dart';

String fmtDate(DateTime d) => DateFormat('EEE, dd MMM yyyy').format(d);
String fmtDateShort(DateTime d) => DateFormat('dd MMM yyyy').format(d);
String fmtTime(DateTime? t) =>
    t == null ? '—' : DateFormat('hh:mm a').format(t);
String fmtClock(DateTime t) => DateFormat('hh:mm:ss a').format(t);

/// 'yyyy-MM-dd' used as SQLite/cache key and DB date value.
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

/// "09:00" from minutes since midnight (schedule display).
String fmtShiftTime(int minutes) {
  final h = (minutes ~/ 60).toString().padLeft(2, '0');
  final m = (minutes % 60).toString().padLeft(2, '0');
  return '$h:$m';
}

const weekDayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
