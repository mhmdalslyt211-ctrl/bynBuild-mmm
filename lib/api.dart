import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;

final navKey = GlobalKey<NavigatorState>();

class ApiError implements Exception {
  final String msg;
  final String? code;
  final Map? data;
  ApiError(this.msg, {this.code, this.data});
  @override
  String toString() => msg;
}

class Api {
  static const _s = FlutterSecureStorage();
  static String base = '';
  static String? token;
  static String currency = 'SAR';
  static String country = 'SA';
  static final loggedIn = ValueNotifier<bool>(false);

  static Future<void> init() async {
    base = await _s.read(key: 'base') ?? '';
    token = await _s.read(key: 'token');
    loggedIn.value = token != null;
  }

  static Future<void> setBase(String u) async {
    u = u.trim().replaceAll(RegExp(r'/+$'), '');
    if (!u.startsWith('https://') || u.length < 12) {
      throw ApiError('يجب أن يبدأ الرابط بـ https://');
    }
    base = u;
    await _s.write(key: 'base', value: u);
  }

  static Future<void> setToken(String? t) async {
    token = t;
    if (t == null) {
      await _s.delete(key: 'token');
      navKey.currentState?.popUntil((r) => r.isFirst);
    } else {
      await _s.write(key: 'token', value: t);
    }
    loggedIn.value = t != null;
  }

  static Future<dynamic> get(String p) => req('GET', p);
  static Future<dynamic> post(String p, Map b) => req('POST', p, b);

  static Future<dynamic> req(String m, String p, [Map? body]) async {
    if (base.isEmpty) throw ApiError('حدد رابط الخادم أولاً');
    try {
      final r = http.Request(m, Uri.parse('$base/api$p'))
        ..headers['Content-Type'] = 'application/json';
      if (token != null) r.headers['Authorization'] = 'Bearer $token';
      if (body != null) r.body = jsonEncode(body);
      final res = await http.Response.fromStream(
          await r.send().timeout(const Duration(seconds: 25)));
      dynamic d;
      if (res.body.isNotEmpty) {
        try {
          d = jsonDecode(utf8.decode(res.bodyBytes));
        } catch (_) {
          d = null;
        }
      }
      if (res.statusCode >= 400) {
        if (res.statusCode == 401 && token != null) await setToken(null);
        throw ApiError(d is Map ? '${d['error'] ?? 'خطأ'}' : 'خطأ في الخادم (${res.statusCode})',
            code: d is Map ? d['code'] as String? : null, data: d is Map ? d : null);
      }
      return d;
    } on SocketException {
      throw ApiError('لا يوجد اتصال بالإنترنت');
    } on TimeoutException {
      throw ApiError('انتهت مهلة الاتصال');
    } on http.ClientException {
      throw ApiError('تعذر الاتصال بالخادم');
    } on FormatException {
      throw ApiError('رابط الخادم غير صالح');
    }
  }
}
