import 'dart:async';
import 'package:flutter/material.dart';
import 'api.dart';
import 'ui.dart';

const countries = {
  '966': 'السعودية',
  '967': 'اليمن',
};

Future<void> serverDialog(BuildContext context) async {
  final c = TextEditingController(text: Api.base);
  await showDialog(
    context: context,
    builder: (dc) => AlertDialog(
      title: const Text('رابط الخادم'),
      content: Fld(c, 'https://api.example.com', kb: TextInputType.url),
      actions: [
        TextButton(
          onPressed: () async {
            try {
              await Api.setBase(c.text);
              if (dc.mounted) Navigator.pop(dc);
            } catch (e) {
              if (dc.mounted) toast(dc, '$e');
            }
          },
          child: const Text('حفظ'),
        ),
      ],
    ),
  );
}

final _emailRe = RegExp(r'^[^@\s]+@[^@\s]+\.[^@\s]+$');

class LoginPage extends StatefulWidget {
  const LoginPage({super.key});
  @override
  State<LoginPage> createState() => _LoginPageState();
}

class _LoginPageState extends State<LoginPage> {
  final e = TextEditingController(), p = TextEditingController();

  @override
  void initState() {
    super.initState();
    if (Api.base.isEmpty) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) serverDialog(context);
      });
    }
  }

  Future<void> login() async {
    try {
      final d = await Api.post('/auth/login', {'email': e.text.trim(), 'password': p.text});
      await Api.setToken(d['token'] as String);
    } on ApiError catch (x) {
      if (x.code == 'unverified' && mounted) {
        Navigator.push(
          context,
          MaterialPageRoute(
            builder: (_) => VerifyPage(
              email: e.text.trim(),
              emailOk: x.data?['email_verified'] == true,
              phoneOk: x.data?['phone_verified'] == true,
              cool: 0,
            ),
          ),
        );
        return;
      }
      rethrow;
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(
          title: const Text('تسجيل الدخول'),
          actions: [IconButton(icon: const Icon(Icons.settings), onPressed: () => serverDialog(context))],
        ),
        body: ListView(padding: const EdgeInsets.all(20), children: [
          const SizedBox(height: 24),
          const Icon(Icons.bolt, size: 72, color: Color(0xFF1E3A8A)),
          const SizedBox(height: 24),
          Fld(e, 'البريد الإلكتروني', kb: TextInputType.emailAddress),
          Fld(p, 'كلمة المرور', obscure: true),
          Btn('دخول', login),
          TextButton(
            onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const RegisterPage())),
            child: const Text('إنشاء حساب جديد'),
          ),
          TextButton(
            onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const ForgotPage())),
            child: const Text('نسيت كلمة المرور؟'),
          ),
        ]),
      );
}

class RegisterPage extends StatefulWidget {
  const RegisterPage({super.key});
  @override
  State<RegisterPage> createState() => _RegisterPageState();
}

class _RegisterPageState extends State<RegisterPage> {
  final e = TextEditingController(),
      ph = TextEditingController(),
      p = TextEditingController(),
      p2 = TextEditingController();
  String cc = '966';
  bool consent = false;

  Future<void> go() async {
    if (!_emailRe.hasMatch(e.text.trim())) throw ApiError('بريد إلكتروني غير صالح');
    final local = ph.text.replaceAll(RegExp(r'\D'), '').replaceFirst(RegExp(r'^0+'), '');
    if (local.length < 6) throw ApiError('رقم الجوال غير صالح');
    if (p.text.length < 8) throw ApiError('كلمة المرور 8 أحرف على الأقل');
    if (p.text != p2.text) throw ApiError('كلمتا المرور غير متطابقتين');
    if (!consent) throw ApiError('يلزم الموافقة على استقبال رمز التحقق عبر واتساب');
    final d = await Api.post('/auth/register', {
      'email': e.text.trim(),
      'phone': cc + local,
      'country': cc,
      'password': p.text,
      'wa_consent': true,
    });
    if (!mounted) return;
    final errs = d is Map ? d['errors'] : null;
    if (errs is Map && errs.isNotEmpty) {
      toast(context, 'تعذر إرسال بعض الرموز، أعد الإرسال من الصفحة التالية');
    }
    Navigator.pushReplacement(
      context,
      MaterialPageRoute(
        builder: (_) => VerifyPage(email: e.text.trim(), emailOk: false, phoneOk: false, cool: 60),
      ),
    );
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('إنشاء حساب')),
        body: ListView(padding: const EdgeInsets.all(20), children: [
          Fld(e, 'البريد الإلكتروني', kb: TextInputType.emailAddress),
          Padding(
            padding: const EdgeInsets.only(bottom: 12),
            child: DropdownButtonFormField<String>(
              value: cc,
              decoration: const InputDecoration(labelText: 'الدولة', border: OutlineInputBorder()),
              items: countries.entries
                  .map((x) => DropdownMenuItem(value: x.key, child: Text('${x.value}  +${x.key}')))
                  .toList(),
              onChanged: (v) => setState(() => cc = v ?? cc),
            ),
          ),
          Fld(ph, 'رقم الجوال (بدون مفتاح الدولة)', kb: TextInputType.phone),
          Fld(p, 'كلمة المرور', obscure: true),
          Fld(p2, 'تأكيد كلمة المرور', obscure: true),
          CheckboxListTile(
            value: consent,
            onChanged: (v) => setState(() => consent = v ?? false),
            controlAffinity: ListTileControlAffinity.leading,
            contentPadding: EdgeInsets.zero,
            title: const Text('أوافق على استقبال رمز التحقق عبر واتساب على رقمي'),
          ),
          const SizedBox(height: 8),
          Btn('إنشاء الحساب', go),
        ]),
      );
}

class OtpBox extends StatefulWidget {
  final String title;
  final bool done;
  final int cool;
  final Future<void> Function(String) verify;
  final Future<void> Function() resend;
  const OtpBox({
    super.key,
    required this.title,
    required this.done,
    required this.cool,
    required this.verify,
    required this.resend,
  });
  @override
  State<OtpBox> createState() => _OtpBoxState();
}

class _OtpBoxState extends State<OtpBox> {
  final c = TextEditingController();
  late int left = widget.cool;
  Timer? t;

  @override
  void initState() {
    super.initState();
    t = Timer.periodic(const Duration(seconds: 1), (_) {
      if (left > 0 && mounted) setState(() => left--);
    });
  }

  @override
  void dispose() {
    t?.cancel();
    c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Card(
        margin: const EdgeInsets.only(bottom: 16),
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Row(children: [
              Icon(widget.done ? Icons.check_circle : Icons.pending, color: widget.done ? Colors.green : Colors.orange),
              const SizedBox(width: 8),
              Text(widget.title, style: const TextStyle(fontWeight: FontWeight.bold)),
              if (widget.done) const Text('  ✓ تم التوثيق'),
            ]),
            if (!widget.done) ...[
              const SizedBox(height: 12),
              Fld(c, 'رمز التحقق', kb: TextInputType.number),
              Btn('تحقق', () => widget.verify(c.text)),
              TextButton(
                onPressed: left > 0
                    ? null
                    : () async {
                        try {
                          await widget.resend();
                          if (!mounted) return;
                          setState(() => left = 60);
                          toast(context, 'تم إرسال الرمز');
                        } catch (e) {
                          if (mounted) toast(context, '$e');
                        }
                      },
                child: Text(left > 0 ? 'إعادة الإرسال بعد $left ث' : 'إرسال / إعادة إرسال الرمز'),
              ),
            ],
          ]),
        ),
      );
}

class VerifyPage extends StatefulWidget {
  final String email;
  final bool emailOk, phoneOk;
  final int cool;
  const VerifyPage({
    super.key,
    required this.email,
    required this.emailOk,
    required this.phoneOk,
    required this.cool,
  });
  @override
  State<VerifyPage> createState() => _VerifyPageState();
}

class _VerifyPageState extends State<VerifyPage> {
  late bool eo = widget.emailOk, po = widget.phoneOk;

  Future<void> verify(String ch, String code) async {
    final d = await Api.post('/auth/verify', {'email': widget.email, 'channel': ch, 'code': code.trim()});
    if (!mounted) return;
    setState(() {
      eo = d['email_verified'] == true;
      po = d['phone_verified'] == true;
    });
    if (eo && po) {
      toast(context, 'تم توثيق الحساب، سجّل الدخول الآن');
      Navigator.popUntil(context, (r) => r.isFirst);
    }
  }

  Future<void> resend(String ch) => Api.post('/auth/resend', {'email': widget.email, 'channel': ch});

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('توثيق الحساب')),
        body: ListView(padding: const EdgeInsets.all(20), children: [
          const Text('يجب توثيق البريد الإلكتروني ورقم الجوال قبل الدخول.'),
          const SizedBox(height: 16),
          OtpBox(
            title: 'رمز البريد الإلكتروني',
            done: eo,
            cool: widget.cool,
            verify: (c) => verify('email', c),
            resend: () => resend('email'),
          ),
          OtpBox(
            title: 'رمز واتساب',
            done: po,
            cool: widget.cool,
            verify: (c) => verify('phone', c),
            resend: () => resend('phone'),
          ),
        ]),
      );
}

class ForgotPage extends StatefulWidget {
  const ForgotPage({super.key});
  @override
  State<ForgotPage> createState() => _ForgotPageState();
}

class _ForgotPageState extends State<ForgotPage> {
  final e = TextEditingController(),
      code = TextEditingController(),
      p = TextEditingController(),
      p2 = TextEditingController();
  bool sent = false;

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('استعادة كلمة المرور')),
        body: ListView(padding: const EdgeInsets.all(20), children: [
          Fld(e, 'البريد الإلكتروني', kb: TextInputType.emailAddress),
          if (!sent)
            Btn('إرسال الرمز إلى بريدي', () async {
              if (!_emailRe.hasMatch(e.text.trim())) throw ApiError('بريد إلكتروني غير صالح');
              await Api.post('/auth/forgot', {'email': e.text.trim()});
              if (mounted) setState(() => sent = true);
            })
          else ...[
            const Text('إذا كان البريد مسجلاً فقد أُرسل إليه رمز التحقق.'),
            const SizedBox(height: 12),
            Fld(code, 'رمز التحقق', kb: TextInputType.number),
            Fld(p, 'كلمة المرور الجديدة', obscure: true),
            Fld(p2, 'تأكيد كلمة المرور', obscure: true),
            Btn('تغيير كلمة المرور', () async {
              if (p.text.length < 8) throw ApiError('كلمة المرور 8 أحرف على الأقل');
              if (p.text != p2.text) throw ApiError('كلمتا المرور غير متطابقتين');
              await Api.post('/auth/reset', {'email': e.text.trim(), 'code': code.text.trim(), 'password': p.text});
              if (!mounted) return;
              toast(context, 'تم تغيير كلمة المرور، سجّل الدخول');
              Navigator.pop(context);
            }),
          ],
        ]),
      );
}
