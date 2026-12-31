import 'dart:io';

import 'package:path_provider/path_provider.dart';
import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;
import 'package:printing/printing.dart';
import 'package:share_plus/share_plus.dart';

/// Minimal, standards-compliant CSV (RFC 4180 quoting).
String buildCsv(List<String> headers, List<List<Object?>> rows) {
  String cell(Object? v) {
    final text = v?.toString() ?? '';
    if (text.contains(',') ||
        text.contains('"') ||
        text.contains('\n') ||
        text.contains('\r')) {
      return '"${text.replaceAll('"', '""')}"';
    }
    return text;
  }

  final buffer = StringBuffer()..writeln(headers.map(cell).join(','));
  for (final row in rows) {
    buffer.writeln(row.map(cell).join(','));
  }
  return buffer.toString();
}

/// Writes [contents] to a file in the temp directory and opens the share
/// sheet (WhatsApp, Bluetooth, e-mail, Drive, ...).
Future<void> shareTextFile(
    String filename, String contents, String shareText) async {
  final dir = await getTemporaryDirectory();
  final file = File('${dir.path}/$filename');
  await file.writeAsString(contents);
  await Share.shareXFiles([XFile(file.path)], text: shareText);
}

/// Builds a simple landscape PDF table and opens the print/share sheet.
Future<void> sharePdfTable({
  required String title,
  required String filename,
  required List<String> headers,
  required List<List<String>> rows,
}) async {
  final doc = pw.Document();
  doc.addPage(
    pw.Page(
      pageFormat: PdfPageFormat.a4.landscape,
      build: (context) {
        return pw.Column(
          crossAxisAlignment: pw.CrossAxisAlignment.start,
          children: [
            pw.Text(title,
                style:
                    pw.TextStyle(fontSize: 16, fontWeight: pw.FontWeight.bold)),
            pw.SizedBox(height: 8),
            pw.Text('Generated ${DateTime.now().toIso8601String()}'),
            pw.SizedBox(height: 12),
            if (rows.isEmpty)
              pw.Text('No data.')
            else
              pw.TableHelper.fromTextArray(
                headers: headers,
                data: rows,
                headerStyle: pw.TextStyle(fontWeight: pw.FontWeight.bold),
                cellAlignment: pw.Alignment.centerLeft,
              ),
          ],
        );
      },
    ),
  );
  final bytes = await doc.save();
  await Printing.sharePdf(bytes: bytes, filename: filename);
}
