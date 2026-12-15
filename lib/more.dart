import 'package:flutter/material.dart';
import 'api.dart';
import 'auth.dart';
import 'ui.dart';

class NotificationsPage extends StatelessWidget {
  const NotificationsPage({super.key});
  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('الإشعارات')),
        body: Load<List>(
          fetch: () async => await Api.get('/notifications') as List,
          build: (c, list, reload) => RefreshIndicator(
            onRefresh: () async => reload(),
            child: list.isEmpty
                ? ListView(children: const [Padding(padding: EdgeInsets.all(32), child: Center(child: Text('لا توجد إشعارات')))])
                : ListView(children: [
                    for (final n in list)
                      ListTile(
                        leading: const Icon(Icons.notifications),
                        title: Text('${n['title']}'),
                        subtitle: Text('${n['body']}\n${dt(n['created_at'])}'),
                        isThreeLine: true,
                      ),
                  ]),
          ),
        ),
      );
}

class SupportPage extends StatefulWidget {
  const SupportPage({super.key});
  @override
  State<SupportPage> createState() => _SupportPageState();
}

class _SupportPageState extends State<SupportPage> {
  final s = TextEditingController(), m = TextEditingController();
  int ver = 0;

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('الدعم الفني والشكاوى')),
        body: ListView(padding: const EdgeInsets.all(16), children: [
          Fld(s, 'الموضوع'),
          Fld(m, 'تفاصيل المشكلة أو الشكوى', lines: 4),
          Btn('إرسال', () async {
            if (s.text.trim().length < 3 || m.text.trim().length < 5) throw ApiError('أكمل الموضوع والتفاصيل');
            await Api.post('/tickets', {'subject': s.text.trim(), 'message': m.text.trim()});
            if (!mounted) return;
            s.clear();
            m.clear();
            toast(context, 'تم إرسال رسالتك');
            setState(() => ver++);
          }),
          const SizedBox(height: 16),
          const Text('رسائلي', style: TextStyle(fontWeight: FontWeight.bold)),
          SizedBox(
            height: 400,
            child: Load<List>(
              key: ValueKey(ver),
              fetch: () async => await Api.get('/tickets') as List,
              build: (c, list, _) => list.isEmpty
                  ? const Center(child: Text('لا توجد رسائل'))
                  : ListView(children: [
                      for (final t in list)
                        Card(
                          child: Padding(
                            padding: const EdgeInsets.all(12),
                            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                              Text('${t['subject']}', style: const TextStyle(fontWeight: FontWeight.bold)),
                              Text('${t['message']}'),
                              if ('${t['reply'] ?? ''}'.isNotEmpty) ...[
                                const Divider(),
                                Text('رد الدعم: ${t['reply']}', style: const TextStyle(color: Colors.green)),
                              ] else
                                const Text('بانتظار الرد', style: TextStyle(color: Colors.orange)),
                            ]),
                          ),
                        ),
                    ]),
            ),
          ),
        ]),
      );
}

Future<void> changeContact(BuildContext context, String kind, VoidCallback reload) async {
  final v = TextEditingController(), pw = TextEditingController(), code = TextEditingController();
  bool sent = false;
  final isMail = kind == 'email';
  await showDialog(
    context: context,
    builder: (dc) => StatefulBuilder(
      builder: (dc, set) => AlertDialog(
        title: Text(isMail ? 'تغيير البريد الإلكتروني' : 'تغيير رقم الجوال'),
        content: SingleChildScrollView(
          child: Column(mainAxisSize: MainAxisSize.min, children: sent
              ? [Fld(code, 'الرمز المرسل إلى ${isMail ? 'بريدك الجديد' : 'واتساب الجديد'}', kb: TextInputType.number)]
              : [
                  Fld(v, isMail ? 'البريد الجديد' : 'الرقم الجديد مع مفتاح الدولة (بدون +)',
                      kb: isMail ? TextInputType.emailAddress : TextInputType.phone),
                  Fld(pw, 'كلمة المرور الحالية', obscure: true),
                ]),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(dc), child: const Text('إلغاء')),
          TextButton(
            onPressed: () async {
              try {
                if (!sent) {
                  await Api.post('/me/change', {'kind': kind, 'value': v.text.trim(), 'password': pw.text});
                  set(() => sent = true);
                } else {
                  await Api.post('/me/change/verify', {'kind': kind, 'code': code.text.trim()});
                  if (dc.mounted) Navigator.pop(dc);
                  reload();
                  if (context.mounted) toast(context, 'تم التغيير بنجاح');
                }
              } catch (e) {
                if (dc.mounted) toast(dc, '$e');
              }
            },
            child: Text(sent ? 'تأكيد' : 'إرسال الرمز'),
          ),
        ],
      ),
    ),
  );
}

class ProfilePage extends StatelessWidget {
  const ProfilePage({super.key});

  Future<void> logout(BuildContext context) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (dc) => AlertDialog(
        title: const Text('تسجيل الخروج'),
        content: const Text('هل تريد تسجيل الخروج؟'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(dc, false), child: const Text('لا')),
          TextButton(onPressed: () => Navigator.pop(dc, true), child: const Text('نعم')),
        ],
      ),
    );
    if (ok != true) return;
    try {
      await Api.post('/auth/logout', {});
    } catch (_) {}
    await Api.setToken(null);
  }

  @override
  Widget build(BuildContext context) => Load<Map>(
        fetch: () async => await Api.get('/me') as Map,
        build: (c, me, reload) => ListView(children: [
          ListTile(
            leading: const Icon(Icons.email_outlined),
            title: Text('${me['email']}'),
            subtitle: const Text('موثّق ✓'),
          ),
          ListTile(
            leading: const Icon(Icons.phone_outlined),
            title: Text('+${me['phone']}', textDirection: TextDirection.ltr, textAlign: TextAlign.right),
            subtitle: const Text('موثّق عبر واتساب ✓'),
          ),
          const Divider(),
          ListTile(
            leading: const Icon(Icons.alternate_email),
            title: const Text('تغيير البريد الإلكتروني'),
            onTap: () => changeContact(context, 'email', reload),
          ),
          ListTile(
            leading: const Icon(Icons.phone_android),
            title: const Text('تغيير رقم الجوال'),
            onTap: () => changeContact(context, 'phone', reload),
          ),
          ListTile(
            leading: const Icon(Icons.support_agent),
            title: const Text('الدعم الفني والشكاوى'),
            onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const SupportPage())),
          ),
          ListTile(
            leading: const Icon(Icons.dns_outlined),
            title: const Text('رابط الخادم'),
            subtitle: Text(Api.base, textDirection: TextDirection.ltr, textAlign: TextAlign.right),
            onTap: () => serverDialog(context),
          ),
          ListTile(
            leading: const Icon(Icons.logout, color: Colors.red),
            title: const Text('تسجيل الخروج'),
            onTap: () => logout(context),
          ),
        ]),
      );
}
