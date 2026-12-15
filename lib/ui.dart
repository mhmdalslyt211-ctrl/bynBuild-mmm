import 'package:flutter/material.dart';
import 'api.dart';

void toast(BuildContext c, String m) =>
    ScaffoldMessenger.of(c).showSnackBar(SnackBar(content: Text(m)));

String money(dynamic v, [String? currency]) =>
    '${(double.tryParse('$v') ?? 0).toStringAsFixed(2)} ${currency ?? Api.currency}';

String dt(dynamic s) {
  final d = DateTime.tryParse('$s')?.toLocal();
  if (d == null) return '';
  String t(int n) => n.toString().padLeft(2, '0');
  return '${d.year}-${t(d.month)}-${t(d.day)} ${t(d.hour)}:${t(d.minute)}';
}

const ledgerTypes = {
  'deposit': 'إيداع',
  'purchase': 'شراء',
  'refund': 'استرداد',
  'adjust': 'تعديل إداري'
};
const orderStates = {
  'pending': 'قيد الانتظار',
  'processing': 'قيد التنفيذ',
  'completed': 'مكتمل',
  'failed': 'فشل - تم الاسترداد'
};
const depStates = {
  'pending': 'قيد المراجعة',
  'approved': 'مقبول',
  'rejected': 'مرفوض'
};

Color stateColor(String s) => (s == 'completed' || s == 'approved')
    ? Colors.green
    : (s == 'failed' || s == 'rejected')
        ? Colors.red
        : Colors.orange;

Widget kv(String k, String v) => Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        SizedBox(width: 110, child: Text(k, style: const TextStyle(color: Colors.grey))),
        Expanded(child: SelectableText(v)),
      ]),
    );

class Fld extends StatelessWidget {
  final TextEditingController c;
  final String label;
  final bool obscure;
  final TextInputType? kb;
  final int lines;
  const Fld(this.c, this.label, {super.key, this.obscure = false, this.kb, this.lines = 1});
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(bottom: 12),
        child: TextField(
          controller: c,
          obscureText: obscure,
          keyboardType: kb,
          minLines: lines,
          maxLines: obscure ? 1 : lines,
          decoration: InputDecoration(labelText: label, border: const OutlineInputBorder()),
        ),
      );
}

class Btn extends StatefulWidget {
  final String label;
  final Future<void> Function() onTap;
  const Btn(this.label, this.onTap, {super.key});
  @override
  State<Btn> createState() => _BtnState();
}

class _BtnState extends State<Btn> {
  bool busy = false;
  @override
  Widget build(BuildContext context) => SizedBox(
        width: double.infinity,
        height: 48,
        child: FilledButton(
          onPressed: busy
              ? null
              : () async {
                  setState(() => busy = true);
                  try {
                    await widget.onTap();
                  } catch (e) {
                    if (mounted) toast(context, '$e');
                  }
                  if (mounted) setState(() => busy = false);
                },
          child: busy
              ? const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2))
              : Text(widget.label),
        ),
      );
}

class Load<T> extends StatefulWidget {
  final Future<T> Function() fetch;
  final Widget Function(BuildContext, T, VoidCallback) build;
  const Load({super.key, required this.fetch, required this.build});
  @override
  State<Load<T>> createState() => _LoadState<T>();
}

class _LoadState<T> extends State<Load<T>> {
  late Future<T> f;
  @override
  void initState() {
    super.initState();
    f = widget.fetch();
  }

  void reload() => setState(() => f = widget.fetch());

  @override
  Widget build(BuildContext context) => FutureBuilder<T>(
        future: f,
        builder: (c, s) {
          if (s.connectionState != ConnectionState.done) {
            return const Center(child: CircularProgressIndicator());
          }
          if (s.hasError) {
            return Center(
              child: Padding(
                padding: const EdgeInsets.all(24),
                child: Column(mainAxisSize: MainAxisSize.min, children: [
                  const Icon(Icons.cloud_off, size: 48, color: Colors.grey),
                  const SizedBox(height: 8),
                  Text('${s.error}', textAlign: TextAlign.center),
                  TextButton(onPressed: reload, child: const Text('إعادة المحاولة')),
                ]),
              ),
            );
          }
          return widget.build(c, s.data as T, reload);
        },
      );
}
