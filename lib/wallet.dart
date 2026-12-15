import 'package:flutter/material.dart';
import 'api.dart';
import 'ui.dart';

void showLedger(BuildContext context, Map m) {
  showDialog(
    context: context,
    builder: (dc) => AlertDialog(
      title: Text(ledgerTypes['${m['type']}'] ?? '${m['type']}'),
      content: Column(mainAxisSize: MainAxisSize.min, children: [
        kv('المبلغ', money(m['amount'])),
        kv('الرصيد بعد العملية', money(m['balance_after'])),
        kv('الرقم المرجعي', '${m['ref']}'),
        kv('التاريخ', dt(m['created_at'])),
        if ('${m['note'] ?? ''}'.isNotEmpty) kv('البيان', '${m['note']}'),
      ]),
      actions: [TextButton(onPressed: () => Navigator.pop(dc), child: const Text('إغلاق'))],
    ),
  );
}

class LedgerTile extends StatelessWidget {
  final Map m;
  const LedgerTile(this.m, {super.key});
  @override
  Widget build(BuildContext context) {
    final a = double.tryParse('${m['amount']}') ?? 0;
    return ListTile(
      title: Text(ledgerTypes['${m['type']}'] ?? '${m['type']}'),
      subtitle: Text('${m['ref']}\n${dt(m['created_at'])}'),
      isThreeLine: true,
      trailing: Text(
        '${a > 0 ? '+' : ''}${money(a)}',
        style: TextStyle(color: a >= 0 ? Colors.green : Colors.red, fontWeight: FontWeight.bold),
      ),
      onTap: () => showLedger(context, m),
    );
  }
}

class WalletPage extends StatelessWidget {
  const WalletPage({super.key});
  void go(BuildContext c, Widget w) => Navigator.push(c, MaterialPageRoute(builder: (_) => w));

  @override
  Widget build(BuildContext context) => Load<Map>(
        fetch: () async => await Api.get('/wallet?limit=5') as Map,
        build: (c, d, reload) => RefreshIndicator(
          onRefresh: () async => reload(),
          child: ListView(padding: const EdgeInsets.all(16), children: [
            Card(
              color: Theme.of(context).colorScheme.primaryContainer,
              child: Padding(
                padding: const EdgeInsets.all(24),
                child: Column(children: [
                  const Text('الرصيد المتاح'),
                  const SizedBox(height: 8),
                  Text(money(d['balance']), style: const TextStyle(fontSize: 30, fontWeight: FontWeight.bold)),
                ]),
              ),
            ),
            const SizedBox(height: 12),
            Row(children: [
              Expanded(child: FilledButton.icon(onPressed: () => go(context, const DepositPage()), icon: const Icon(Icons.add), label: const Text('إيداع'))),
              const SizedBox(width: 8),
              Expanded(child: OutlinedButton.icon(onPressed: () => go(context, const HistoryPage()), icon: const Icon(Icons.receipt_long), label: const Text('السجل'))),
              const SizedBox(width: 8),
              Expanded(child: OutlinedButton.icon(onPressed: () => go(context, const OrdersPage()), icon: const Icon(Icons.local_shipping_outlined), label: const Text('طلباتي'))),
            ]),
            const SizedBox(height: 16),
            const Text('آخر الحركات', style: TextStyle(fontWeight: FontWeight.bold)),
            if ((d['items'] as List).isEmpty) const Padding(padding: EdgeInsets.all(24), child: Center(child: Text('لا توجد حركات بعد'))),
            for (final m in d['items'] as List) LedgerTile(m as Map),
          ]),
        ),
      );
}

class HistoryPage extends StatefulWidget {
  const HistoryPage({super.key});
  @override
  State<HistoryPage> createState() => _HistoryPageState();
}

class _HistoryPageState extends State<HistoryPage> {
  String f = '';
  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('سجل العمليات')),
        body: Load<Map>(
          fetch: () async => await Api.get('/wallet?limit=300') as Map,
          build: (c, d, reload) {
            final items = (d['items'] as List).where((m) => f.isEmpty || m['type'] == f).toList();
            return Column(children: [
              SizedBox(
                height: 56,
                child: ListView(scrollDirection: Axis.horizontal, padding: const EdgeInsets.all(8), children: [
                  for (final e in {'': 'الكل', ...ledgerTypes}.entries)
                    Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 4),
                      child: ChoiceChip(label: Text(e.value), selected: f == e.key, onSelected: (_) => setState(() => f = e.key)),
                    ),
                ]),
              ),
              Expanded(
                child: RefreshIndicator(
                  onRefresh: () async => reload(),
                  child: items.isEmpty
                      ? ListView(children: const [Padding(padding: EdgeInsets.all(32), child: Center(child: Text('لا توجد عمليات')))])
                      : ListView(children: [for (final m in items) LedgerTile(m as Map)]),
                ),
              ),
            ]);
          },
        ),
      );
}

class OrdersPage extends StatelessWidget {
  const OrdersPage({super.key});
  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('طلبات الشحن')),
        body: Load<List>(
          fetch: () async => await Api.get('/orders') as List,
          build: (c, list, reload) => RefreshIndicator(
            onRefresh: () async => reload(),
            child: list.isEmpty
                ? ListView(children: const [Padding(padding: EdgeInsets.all(32), child: Center(child: Text('لا توجد طلبات')))])
                : ListView(
                    padding: const EdgeInsets.all(12),
                    children: [
                      for (final o in list)
                        Card(
                          child: ListTile(
                            title: Text('${o['game']} - ${o['product']}'),
                            subtitle: Text('${o['ref']}\nمعرّف اللاعب: ${o['player_id']}\n${dt(o['created_at'])}'),
                            isThreeLine: true,
                            trailing: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                              Text(money(o['price'])),
                              Text(orderStates['${o['status']}'] ?? '${o['status']}',
                                  style: TextStyle(color: stateColor('${o['status']}'), fontSize: 12)),
                            ]),
                            onTap: () => showDialog(
                              context: context,
                              builder: (dc) => AlertDialog(
                                title: const Text('تفاصيل الطلب'),
                                content: Column(mainAxisSize: MainAxisSize.min, children: [
                                  kv('الرقم', '${o['ref']}'),
                                  kv('الحالة', orderStates['${o['status']}'] ?? '${o['status']}'),
                                  kv('السعر', money(o['price'])),
                                  kv('معرّف اللاعب', '${o['player_id']}'),
                                  if ('${o['note'] ?? ''}'.isNotEmpty) kv('ملاحظة', '${o['note']}'),
                                ]),
                                actions: [TextButton(onPressed: () => Navigator.pop(dc), child: const Text('إغلاق'))],
                              ),
                            ),
                          ),
                        ),
                    ],
                  ),
          ),
        ),
      );
}

class DepositPage extends StatefulWidget {
  const DepositPage({super.key});
  @override
  State<DepositPage> createState() => _DepositPageState();
}

class _DepositPageState extends State<DepositPage> {
  int ver = 0;
  @override
  Widget build(BuildContext context) => DefaultTabController(
        length: 2,
        child: Scaffold(
          appBar: AppBar(
            title: const Text('إيداع الأموال'),
            bottom: const TabBar(tabs: [Tab(text: 'إيداع جديد'), Tab(text: 'إيداعاتي')]),
          ),
          body: TabBarView(children: [
            _NewDeposit(onDone: () => setState(() => ver++)),
            _MyDeposits(key: ValueKey(ver)),
          ]),
        ),
      );
}

class _NewDeposit extends StatefulWidget {
  final VoidCallback onDone;
  const _NewDeposit({required this.onDone});
  @override
  State<_NewDeposit> createState() => _NewDepositState();
}

class _NewDepositState extends State<_NewDeposit> {
  final amt = TextEditingController(), ref = TextEditingController();
  int? sel;

  @override
  Widget build(BuildContext context) => Load<List>(
        fetch: () async => await Api.get('/payment-methods') as List,
        build: (c, ms, _) {
          if (ms.isEmpty) return const Center(child: Text('لا توجد وسائل دفع متاحة حالياً'));
          return ListView(padding: const EdgeInsets.all(16), children: [
            DropdownButtonFormField<int>(
              value: sel,
              decoration: const InputDecoration(labelText: 'وسيلة الدفع', border: OutlineInputBorder()),
              items: [for (var i = 0; i < ms.length; i++) DropdownMenuItem(value: i, child: Text('${ms[i]['name']}'))],
              onChanged: (v) => setState(() => sel = v),
            ),
            if (sel != null)
              Card(
                margin: const EdgeInsets.symmetric(vertical: 12),
                child: Padding(padding: const EdgeInsets.all(12), child: SelectableText('${ms[sel!]['details']}')),
              ),
            const SizedBox(height: 12),
            Fld(amt, 'المبلغ المحوّل', kb: const TextInputType.numberWithOptions(decimal: true)),
            Fld(ref, 'رقم العملية / رقم الحوالة'),
            const Text('يُضاف الرصيد بعد تحقق الإدارة من وصول المبلغ فعلياً.', style: TextStyle(color: Colors.grey)),
            const SizedBox(height: 12),
            Btn('إرسال طلب الإيداع', () async {
              if (sel == null) throw ApiError('اختر وسيلة الدفع');
              final a = double.tryParse(amt.text.trim());
              if (a == null || a <= 0) throw ApiError('أدخل مبلغاً صحيحاً');
              if (ref.text.trim().length < 3) throw ApiError('أدخل رقم العملية');
              await Api.post('/deposits', {'method_id': ms[sel!]['id'], 'amount': a, 'reference_no': ref.text.trim()});
              if (!mounted) return;
              amt.clear();
              ref.clear();
              toast(context, 'تم إرسال الطلب، سيُراجع قريباً');
              widget.onDone();
            }),
          ]);
        },
      );
}

class _MyDeposits extends StatelessWidget {
  const _MyDeposits({super.key});
  @override
  Widget build(BuildContext context) => Load<List>(
        fetch: () async => await Api.get('/deposits') as List,
        build: (c, list, reload) => RefreshIndicator(
          onRefresh: () async => reload(),
          child: list.isEmpty
              ? ListView(children: const [Padding(padding: EdgeInsets.all(32), child: Center(child: Text('لا توجد إيداعات')))])
              : ListView(children: [
                  for (final d in list)
                    ListTile(
                      title: Text(money(d['amount'])),
                      subtitle: Text('${d['ref']}\n${d['method']} - ${dt(d['created_at'])}'),
                      isThreeLine: true,
                      trailing: Text(depStates['${d['status']}'] ?? '${d['status']}',
                          style: TextStyle(color: stateColor('${d['status']}'))),
                    ),
                ]),
        ),
      );
}
