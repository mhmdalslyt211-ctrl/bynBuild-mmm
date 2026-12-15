import 'dart:math';
import 'package:flutter/material.dart';
import 'api.dart';
import 'more.dart';
import 'ui.dart';
import 'wallet.dart';

class Shell extends StatefulWidget {
  const Shell({super.key});
  @override
  State<Shell> createState() => _ShellState();
}

class _ShellState extends State<Shell> {
  int i = 0;
  static const titles = ['الرئيسية', 'التصنيفات', 'المحفظة', 'حسابي'];

  @override
  void initState() {
    super.initState();
    Api.get('/config').then((d) {
      if (mounted && d is Map) setState(() { Api.currency = '${d['currency'] ?? 'SAR'}'; Api.country = '${d['country'] ?? 'SA'}'; });
    }).catchError((_) {});
  }

  @override
  Widget build(BuildContext context) {
    final pages = <Widget>[const GamesGrid(), const CategoriesPage(), const WalletPage(), const ProfilePage()];
    return Scaffold(
      appBar: AppBar(
        title: Text(titles[i]),
        actions: [
          IconButton(
            icon: const Icon(Icons.notifications_outlined),
            onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const NotificationsPage())),
          ),
        ],
      ),
      body: pages[i],
      bottomNavigationBar: NavigationBar(
        selectedIndex: i,
        onDestinationSelected: (v) => setState(() => i = v),
        destinations: const [
          NavigationDestination(icon: Icon(Icons.home_outlined), selectedIcon: Icon(Icons.home), label: 'الرئيسية'),
          NavigationDestination(icon: Icon(Icons.category_outlined), selectedIcon: Icon(Icons.category), label: 'التصنيفات'),
          NavigationDestination(icon: Icon(Icons.account_balance_wallet_outlined), selectedIcon: Icon(Icons.account_balance_wallet), label: 'المحفظة'),
          NavigationDestination(icon: Icon(Icons.person_outline), selectedIcon: Icon(Icons.person), label: 'حسابي'),
        ],
      ),
    );
  }
}

class GamesGrid extends StatefulWidget {
  final String? category;
  const GamesGrid({super.key, this.category});
  @override
  State<GamesGrid> createState() => _GamesGridState();
}

class _GamesGridState extends State<GamesGrid> {
  String q = '';

  @override
  Widget build(BuildContext context) => Load<List>(
        fetch: () async => await Api.get('/games') as List,
        build: (c, list, reload) {
          final items = list
              .where((g) =>
                  (widget.category == null || g['category'] == widget.category) &&
                  '${g['name']}'.toLowerCase().contains(q.toLowerCase()))
              .toList();
          return RefreshIndicator(
            onRefresh: () async => reload(),
            child: CustomScrollView(
              physics: const AlwaysScrollableScrollPhysics(),
              slivers: [
                SliverToBoxAdapter(
                  child: Padding(
                    padding: const EdgeInsets.all(12),
                    child: TextField(
                      onChanged: (v) => setState(() => q = v),
                      decoration: const InputDecoration(
                        hintText: 'ابحث عن لعبة أو تطبيق',
                        prefixIcon: Icon(Icons.search),
                        border: OutlineInputBorder(),
                      ),
                    ),
                  ),
                ),
                if (items.isEmpty)
                  const SliverFillRemaining(hasScrollBody: false, child: Center(child: Text('لا توجد نتائج')))
                else
                  SliverPadding(
                    padding: const EdgeInsets.fromLTRB(12, 0, 12, 12),
                    sliver: SliverGrid.builder(
                      gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
                        crossAxisCount: 2,
                        mainAxisSpacing: 12,
                        crossAxisSpacing: 12,
                        childAspectRatio: .85,
                      ),
                      itemCount: items.length,
                      itemBuilder: (_, k) => GameCard(items[k] as Map),
                    ),
                  ),
              ],
            ),
          );
        },
      );
}

class GameCard extends StatelessWidget {
  final Map g;
  const GameCard(this.g, {super.key});
  @override
  Widget build(BuildContext context) {
    final url = '${g['image_url'] ?? ''}';
    return Card(
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => GamePage(g))),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Expanded(
            child: url.isEmpty
                ? const Center(child: Icon(Icons.sports_esports, size: 56))
                : Image.network(
                    url,
                    fit: BoxFit.cover,
                    errorBuilder: (_, __, ___) => const Center(child: Icon(Icons.sports_esports, size: 56)),
                  ),
          ),
          Padding(
            padding: const EdgeInsets.all(10),
            child: Text('${g['name']}', textAlign: TextAlign.center, maxLines: 1, overflow: TextOverflow.ellipsis),
          ),
        ]),
      ),
    );
  }
}

class CategoriesPage extends StatelessWidget {
  const CategoriesPage({super.key});
  @override
  Widget build(BuildContext context) => Load<List>(
        fetch: () async => await Api.get('/games') as List,
        build: (c, list, reload) {
          final cats = <String, int>{};
          for (final g in list) {
            cats['${g['category']}'] = (cats['${g['category']}'] ?? 0) + 1;
          }
          if (cats.isEmpty) return const Center(child: Text('لا توجد تصنيفات'));
          return RefreshIndicator(
            onRefresh: () async => reload(),
            child: ListView(
              children: cats.entries
                  .map((e) => ListTile(
                        leading: const Icon(Icons.folder_outlined),
                        title: Text(e.key),
                        trailing: Text('${e.value}'),
                        onTap: () => Navigator.push(
                          context,
                          MaterialPageRoute(
                            builder: (_) => Scaffold(appBar: AppBar(title: Text(e.key)), body: GamesGrid(category: e.key)),
                          ),
                        ),
                      ))
                  .toList(),
            ),
          );
        },
      );
}

class GamePage extends StatelessWidget {
  final Map game;
  const GamePage(this.game, {super.key});
  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text('${game['name']}')),
        body: Load<List>(
          fetch: () async => await Api.get('/games/${game['id']}/products') as List,
          build: (c, list, _) => _Pick(game, list),
        ),
      );
}

class _Pick extends StatefulWidget {
  final Map game;
  final List list;
  const _Pick(this.game, this.list);
  @override
  State<_Pick> createState() => _PickState();
}

class _PickState extends State<_Pick> {
  int? sel;
  @override
  Widget build(BuildContext context) {
    final desc = '${widget.game['description'] ?? ''}';
    return Column(children: [
      if (desc.isNotEmpty) Padding(padding: const EdgeInsets.all(16), child: Text(desc)),
      const Padding(
        padding: EdgeInsets.symmetric(horizontal: 16),
        child: Align(alignment: Alignment.centerRight, child: Text('اختر فئة الشحن', style: TextStyle(fontWeight: FontWeight.bold))),
      ),
      Expanded(
        child: widget.list.isEmpty
            ? const Center(child: Text('لا توجد فئات متاحة حالياً'))
            : ListView(children: [
                for (var i = 0; i < widget.list.length; i++)
                  RadioListTile<int>(
                    value: i,
                    groupValue: sel,
                    onChanged: (v) => setState(() => sel = v),
                    title: Text('${widget.list[i]['name']}'),
                    secondary: Text(money(widget.list[i]['price']), style: const TextStyle(fontWeight: FontWeight.bold)),
                  ),
              ]),
      ),
      Padding(
        padding: const EdgeInsets.all(16),
        child: SizedBox(
          width: double.infinity,
          height: 48,
          child: FilledButton(
            onPressed: sel == null
                ? null
                : () => Navigator.push(
                      context,
                      MaterialPageRoute(builder: (_) => PlayerIdPage(widget.game, widget.list[sel!] as Map)),
                    ),
            child: const Text('التالي'),
          ),
        ),
      ),
    ]);
  }
}

class PlayerIdPage extends StatefulWidget {
  final Map game, product;
  const PlayerIdPage(this.game, this.product, {super.key});
  @override
  State<PlayerIdPage> createState() => _PlayerIdPageState();
}

class _PlayerIdPageState extends State<PlayerIdPage> {
  final c = TextEditingController();
  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('معرّف اللاعب')),
        body: ListView(padding: const EdgeInsets.all(20), children: [
          Text('${widget.game['name']} - ${widget.product['name']}'),
          const SizedBox(height: 16),
          Fld(c, 'Player ID', kb: TextInputType.text),
          const Text('تأكد من صحة المعرّف، فلا يمكن استرداد الشحن بعد التنفيذ.', style: TextStyle(color: Colors.grey)),
          const SizedBox(height: 16),
          Btn('التالي', () async {
            final id = c.text.trim();
            if (id.length < 3) throw ApiError('أدخل معرّف لاعب صحيحاً');
            Navigator.push(
              context,
              MaterialPageRoute(builder: (_) => ConfirmPage(widget.game, widget.product, id)),
            );
          }),
        ]),
      );
}

class ConfirmPage extends StatefulWidget {
  final Map game, product;
  final String playerId;
  const ConfirmPage(this.game, this.product, this.playerId, {super.key});
  @override
  State<ConfirmPage> createState() => _ConfirmPageState();
}

class _ConfirmPageState extends State<ConfirmPage> {
  final String key = '${DateTime.now().microsecondsSinceEpoch}-${Random().nextInt(1 << 30)}';

  Future<void> buy() async {
    final o = await Api.post('/orders', {
      'product_id': widget.product['id'],
      'player_id': widget.playerId,
      'idem_key': key,
    });
    if (!mounted) return;
    await showDialog(
      context: context,
      builder: (dc) => AlertDialog(
        title: const Text('تم استلام طلبك'),
        content: Text('رقم الطلب: ${o['ref']}\nيمكنك متابعته من المحفظة ← طلباتي.'),
        actions: [TextButton(onPressed: () => Navigator.pop(dc), child: const Text('حسناً'))],
      ),
    );
    if (mounted) Navigator.popUntil(context, (r) => r.isFirst);
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('تأكيد الطلب')),
        body: Load<Map>(
          fetch: () async => await Api.get('/me') as Map,
          build: (c, me, _) {
            final bal = double.tryParse('${me['balance']}') ?? 0;
            final price = double.tryParse('${widget.product['price']}') ?? 0;
            final ok = bal >= price;
            return ListView(padding: const EdgeInsets.all(16), children: [
              Card(
                child: Padding(
                  padding: const EdgeInsets.all(16),
                  child: Column(children: [
                    kv('اللعبة', '${widget.game['name']}'),
                    kv('الفئة', '${widget.product['name']}'),
                    kv('معرّف اللاعب', widget.playerId),
                    kv('السعر', money(price)),
                    kv('رصيدك', money(bal)),
                  ]),
                ),
              ),
              const SizedBox(height: 16),
              if (ok)
                Btn('تأكيد الشراء', buy)
              else ...[
                Text('رصيدك غير كافٍ، ينقصك ${money(price - bal)}', style: const TextStyle(color: Colors.red)),
                const SizedBox(height: 12),
                OutlinedButton(
                  onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const DepositPage())),
                  child: const Text('إيداع رصيد'),
                ),
              ],
            ]);
          },
        ),
      );
}
