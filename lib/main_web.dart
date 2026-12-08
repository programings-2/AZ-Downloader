import 'dart:async';
import 'dart:convert';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';
import 'dart:ui_web' as ui_web;

import 'package:flutter/services.dart';
import 'package:http/http.dart' as http;
import 'package:material_ui/material_ui.dart';
import 'package:web/web.dart' as web;

typedef Json = Map<String, dynamic>;

final appearance = ValueNotifier<(bool, bool)>((false, true));

const _fixtures = {
  'media/coast-360.mp4',
  'media/coast-720.mp4',
  'media/falls.webp',
  'media/tone.m4a',
};

const _extensions = {
  'mp4',
  'webm',
  'mov',
  'jpg',
  'png',
  'webp',
  'gif',
  'mp3',
  'm4a',
  'ogg',
  'wav',
};

const _mime = {
  'mp4': 'video/mp4',
  'webm': 'video/webm',
  'mov': 'video/quicktime',
  'jpg': 'image/jpeg',
  'png': 'image/png',
  'webp': 'image/webp',
  'gif': 'image/gif',
  'mp3': 'audio/mpeg',
  'm4a': 'audio/mp4',
  'ogg': 'audio/ogg',
  'wav': 'audio/wav',
};

Uri webUri(String raw) {
  final uri = Uri.parse(raw);
  if (uri.scheme != 'https' || uri.host.isEmpty || uri.userInfo.isNotEmpty) {
    throw const FormatException('invalid');
  }
  return uri;
}

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const AzApp());
}

class AzApp extends StatelessWidget {
  const AzApp({super.key});
  @override
  Widget build(BuildContext context) => ValueListenableBuilder<(bool, bool)>(
        valueListenable: appearance,
        builder: (_, settings, __) => MaterialApp(
          title: 'AZ Downloader PRO',
          debugShowCheckedModeBanner: false,
          locale: Locale(settings.$2 ? 'ar' : 'en'),
          supportedLocales: const [Locale('ar'), Locale('en')],
          localizationsDelegates: GlobalMaterialLocalizations.delegates,
          theme: ThemeData(
            fontFamily: settings.$2 ? 'Cairo' : null,
            colorScheme:
                ColorScheme.fromSeed(seedColor: const Color(0xff009fad)),
            useMaterial3: true,
          ),
          darkTheme: ThemeData(
            fontFamily: settings.$2 ? 'Cairo' : null,
            colorScheme: ColorScheme.fromSeed(
              seedColor: const Color(0xff00e5d4),
              brightness: Brightness.dark,
            ),
            scaffoldBackgroundColor: const Color(0xff061525),
          ),
          themeMode: settings.$1 ? ThemeMode.light : ThemeMode.dark,
          home: const Dashboard(),
        ),
      );
}

class Dashboard extends StatefulWidget {
  const Dashboard({super.key});
  @override
  State<Dashboard> createState() => _DashboardState();
}

class _DashboardState extends State<Dashboard> {
  late final web.HTMLIFrameElement frame;
  final files = <String, Uint8List>{};
  final events = <String, List<dynamic>>{};
  String instagramToken = '';
  bool ready = false;

  @override
  void initState() {
    super.initState();
    frame = web.HTMLIFrameElement()
      ..setAttribute('src', 'assets/assets/ui/index_web.html')
      ..setAttribute(
        'style',
        'border:0;width:100%;height:100%;background:#061525;display:block',
      )
      ..setAttribute('allow', 'clipboard-read; clipboard-write');
    ui_web.platformViewRegistry.registerViewFactory(
      'az-ui',
      (int viewId) => frame,
    );
    web.window.addEventListener('message', _onMessage.toJS);
  }

  @override
  void dispose() {
    web.window.removeEventListener('message', _onMessage.toJS);
    super.dispose();
  }

  void _post(Json message) {
    final child = frame.contentWindow as dynamic;
    if (child == null) return;
    final target = child as JSObject;
    if (message['az'] == 'reply') {
      final id = message['id'];
      target.callMethod(
        'azReplyJson'.toJS,
        id == null ? null : (id as Object).jsify(),
        (message['ok'] as bool).toJS,
        jsonEncode(message['value']).toJS,
      );
      return;
    }
    target.callMethod('azProgressJson'.toJS, jsonEncode(message['args']).toJS);
  }

  void reply(Object? id, bool ok, Object? value) =>
      _post({'az': 'reply', 'id': id, 'ok': ok, 'value': value});

  void emit(String id, List<dynamic> args) {
    if (!ready) {
      events[id] = args;
      return;
    }
    _post({'az': 'progress', 'args': [id, ...args]});
  }

  void _onMessage(web.MessageEvent event) {
    try {
      _handle(event);
    } catch (_) {
      return;
    }
  }

  void _handle(web.MessageEvent event) {
    final data = event.data;
    if (data == null) return;
    final Map<Object?, Object?> message;
    try {
      if (data.isA<JSString>()) {
        message = jsonDecode((data as JSString).toDart) as Map;
      } else if (data.isA<JSObject>()) {
        message = (data as JSObject).dartify() as Map<Object?, Object?>;
      } else {
        return;
      }
    } catch (_) {
      return;
    }
    final op = message['op'] as String?;
    if (op == null) return;
    final id = message['id'];
    final args = <String, dynamic>{
      for (final e in (message['args'] as Map? ?? const {}).entries)
        '${e.key}': e.value,
    };
    dispatch(op, args).then(
      (value) => reply(id, true, value),
      onError: (Object e) => reply(id, false, _code(e)),
    );
  }

  String _code(Object e) => e is StateError
      ? e.message
      : e is FormatException
          ? 'invalid'
          : 'network';

  Future<dynamic> dispatch(String op, Json a) async {
    switch (op) {
      case 'ready':
        ready = true;
        for (final entry in events.entries.toList()) {
          emit(entry.key, entry.value);
        }
        events.clear();
        return null;
      case 'appearance':
        appearance.value = (a['light'] == true, a['lang'] == 'ar');
        return null;
      case 'paste':
        try {
          return (await web.window.navigator.clipboard.readText().toDart)
              .toDart;
        } catch (_) {
          return '';
        }
      case 'request':
        return request(a);
      case 'download':
        return download(a);
      case 'restore':
        return {
          for (final e in files.entries)
            e.key.split('.').first: {
              'status': 'complete',
              'progress': 1,
              'size': e.value.length,
            },
        };
      case 'cleanTemp':
        return 0;
      case 'pause':
      case 'resume':
        return true;
      case 'delete':
        files.remove('${a['id']}.${a['ext']}');
        return null;
      case 'play':
        return play(a);
      case 'share':
        return share(a);
      case 'shareApp':
        return shareText('AZ Downloader PRO');
      case 'browse':
        return browse(a);
      case 'instagram':
        return instagram(a);
      case 'igAccount':
        return configureInstagram();
      case 'licenses':
        showLicensePage(
          context: context,
          applicationName: 'AZ Downloader PRO',
          applicationVersion: '0.1.0',
        );
        return null;
      default:
        throw StateError('unsupported');
    }
  }

  Future<dynamic> request(Json a) async {
    final method = a['method'];
    if (method != 'HEAD' && method != 'GET') {
      throw const FormatException('invalid');
    }
    final uri = webUri(a['url'] as String);
    final r = method == 'HEAD'
        ? await http.head(uri)
        : await http.get(uri);
    if (r.statusCode < 200 || r.statusCode >= 300) {
      throw StateError([401, 403].contains(r.statusCode) ? 'private' : 'network');
    }
    if (method == 'HEAD') {
      return {
        'type': (r.headers['content-type'] ?? '').split(';').first,
        'size': int.tryParse(r.headers['content-length'] ?? '') ?? 0,
      };
    }
    return jsonDecode(utf8.decode(r.bodyBytes));
  }

  Future<bool> download(Json a) async {
    final id = a['id'] as String;
    final ext = a['ext'] as String;
    if (!RegExp(r'^[a-zA-Z0-9-]{8,80}$').hasMatch(id) ||
        !_extensions.contains(ext)) {
      throw const FormatException('invalid');
    }
    final key = '$id.$ext';
    final cached = files[key];
    if (cached != null) {
      emit(id, ['complete', 1, cached.length, 0]);
      return true;
    }
    emit(id, ['running', 0.02, 0, 0]);
    final Uint8List bytes;
    final raw = a['url'] as String;
    if (_fixtures.contains(raw)) {
      final data = await rootBundle.load('assets/ui/$raw');
      bytes = data.buffer.asUint8List(data.offsetInBytes, data.lengthInBytes);
    } else {
      final r = await http.get(webUri(raw));
      if (r.statusCode < 200 || r.statusCode >= 300) {
        throw StateError('network');
      }
      bytes = r.bodyBytes;
    }
    if (bytes.length > 64 * 1024 * 1024) throw StateError('storage');
    files[key] = bytes;
    emit(id, ['complete', 1, bytes.length, 0]);
    return true;
  }

  String _objectUrl(Uint8List bytes, String ext) => web.URL.createObjectURL(
        web.Blob(
          <JSAny>[bytes.toJS].toJS,
          web.BlobPropertyBag(type: _mime[ext] ?? 'application/octet-stream'),
        ),
      );

  Future<dynamic> play(Json a) async {
    final ext = a['ext'] as String;
    final bytes = files['${a['id']}.$ext'];
    if (bytes == null) throw StateError('storage');
    final url = _objectUrl(bytes, ext);
    if (!mounted) return null;
    await Navigator.of(context).push<void>(
      MaterialPageRoute(
        builder: (_) => MediaPage(
          url,
          a['kind'] as String? ?? 'video',
          a['name'] as String? ?? '',
          appearance.value.$2,
        ),
      ),
    );
    return null;
  }

  Future<dynamic> share(Json a) async {
    final ext = a['ext'] as String;
    final bytes = files['${a['id']}.$ext'];
    if (bytes == null) throw StateError('storage');
    final safe = (a['name'] as String? ?? 'file')
        .replaceAll(RegExp(r'[^\w\u0600-\u06ff .-]'), '_');
    final anchor = web.HTMLAnchorElement()
      ..href = _objectUrl(bytes, ext)
      ..download = '$safe.$ext';
    web.document.body!.append(anchor);
    anchor.click();
    anchor.remove();
    return null;
  }

  Future<dynamic> shareText(String text) async {
    try {
      await web.window.navigator.clipboard.writeText(text).toDart;
      return null;
    } catch (_) {
      throw StateError('network');
    }
  }

  Future<dynamic> browse(Json a) async {
    if (!mounted) return null;
    return Navigator.of(context).push<String>(
      MaterialPageRoute(
        builder: (_) => BrowsePage(
          webUri(a['url'] as String).toString(),
          a['lang'] == 'ar',
        ),
      ),
    );
  }

  Future<dynamic> configureInstagram() async {
    final ar = appearance.value.$2;
    final controller = TextEditingController(text: instagramToken);
    final saved = await showDialog<String>(
      context: context,
      builder: (c) => AlertDialog(
        title: const Text('Instagram'),
        content: TextField(
          controller: controller,
          obscureText: true,
          autocorrect: false,
          enableSuggestions: false,
          decoration: InputDecoration(
            labelText: ar
                ? 'رمز وصول الحساب الاحترافي'
                : 'Professional account access token',
            helperText: 'instagram_business_basic',
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(c),
            child: Text(ar ? 'إلغاء' : 'Cancel'),
          ),
          TextButton(
            onPressed: () => Navigator.pop(c, ''),
            child: Text(ar ? 'فصل الحساب' : 'Disconnect'),
          ),
          FilledButton(
            onPressed: () {
              if (controller.text.trim().isNotEmpty) {
                Navigator.pop(c, controller.text.trim());
              }
            },
            child: Text(ar ? 'حفظ' : 'Save'),
          ),
        ],
      ),
    );
    if (saved != null) instagramToken = saved;
    return null;
  }

  Future<dynamic> instagram(Json a) async {
    if (instagramToken.isEmpty) throw StateError('private');
    final uri = webUri(a['url'] as String);
    final shortcode = uri.pathSegments.isEmpty ? '' : uri.pathSegments.last;
    final r = await http.get(
      Uri.https('graph.instagram.com', '/me/media', {
        'fields': 'id,caption,media_url,thumbnail_url,media_type,permalink',
        'access_token': instagramToken,
        'limit': '100',
      }),
    );
    if (r.statusCode == 401 || r.statusCode == 403) throw StateError('private');
    if (r.statusCode != 200) throw StateError('network');
    final body = jsonDecode(r.body) as Json;
    final items = (body['data'] as List? ?? const []);
    final matches = items.where((raw) {
      final item = raw as Map;
      final link = item['permalink'] as String? ?? '';
      return link.contains(shortcode);
    }).toList();
    if (matches.isEmpty) throw StateError('unsupported');
    return [
      for (final raw in matches)
        {
          'url': (raw as Map)['media_url'],
          'title': (raw['caption'] as String? ?? '').trim().isEmpty
              ? shortcode
              : raw['caption'],
          'art': raw['thumbnail_url'],
        },
    ];
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        body: SafeArea(child: HtmlElementView(viewType: 'az-ui')),
      );
}

class MediaPage extends StatefulWidget {
  const MediaPage(this.url, this.kind, this.name, this.ar, {super.key});
  final String url;
  final String kind;
  final String name;
  final bool ar;
  @override
  State<MediaPage> createState() => _MediaPageState();
}

class _MediaPageState extends State<MediaPage> {
  static int _seq = 0;
  late final String viewType = 'az-media-${_seq++}';
  late final web.Element element;

  @override
  void initState() {
    super.initState();
    element = switch (widget.kind) {
      'image' => web.HTMLImageElement()
        ..src = widget.url
        ..setAttribute('style', 'width:100%;object-fit:contain'),
      'audio' => web.HTMLAudioElement()
        ..src = widget.url
        ..setAttribute('controls', '')
        ..setAttribute('autoplay', '')
        ..setAttribute('style', 'width:100%'),
      _ => web.HTMLVideoElement()
        ..src = widget.url
        ..setAttribute('controls', '')
        ..setAttribute('autoplay', '')
        ..setAttribute('playsinline', '')
        ..setAttribute('style', 'width:100%;max-height:70vh;background:#000'),
    };
    ui_web.platformViewRegistry.registerViewFactory(
      viewType,
      (int viewId) => element,
    );
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(
          title: Text(widget.name),
          leading: IconButton(
            icon: const Icon(Icons.arrow_forward),
            onPressed: () => Navigator.pop(context),
          ),
        ),
        body: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            HtmlElementView(viewType: viewType),
            const SizedBox(height: 16),
            Text(
              widget.name,
              style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w600),
            ),
            const SizedBox(height: 8),
            Text(
              widget.ar ? 'ملف محفوظ في هذه الجلسة' : 'File kept for this session',
              style: TextStyle(
                color: Theme.of(context).colorScheme.onSurfaceVariant,
              ),
            ),
          ],
        ),
      );
}

class BrowsePage extends StatefulWidget {
  const BrowsePage(this.url, this.ar, {super.key});
  final String url;
  final bool ar;
  @override
  State<BrowsePage> createState() => _BrowsePageState();
}

class _BrowsePageState extends State<BrowsePage> {
  static int _seq = 0;
  late final String viewType = 'az-browse-${_seq++}';
  late final web.HTMLIFrameElement frame;
  late final TextEditingController link;

  @override
  void initState() {
    super.initState();
    link = TextEditingController(text: widget.url);
    frame = web.HTMLIFrameElement()
      ..setAttribute('src', widget.url)
      ..setAttribute(
        'style',
        'border:0;width:100%;height:100%;background:#fff',
      );
    ui_web.platformViewRegistry.registerViewFactory(
      viewType,
      (int viewId) => frame,
    );
  }

  @override
  void dispose() {
    link.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(
          title: Text(widget.ar ? 'المتصفح' : 'Browser'),
          leading: IconButton(
            icon: const Icon(Icons.arrow_forward),
            onPressed: () => Navigator.pop(context),
          ),
        ),
        body: Column(
          children: [
            Padding(
              padding: const EdgeInsets.all(12),
              child: Row(
                children: [
                  Expanded(
                    child: TextField(
                      controller: link,
                      decoration: const InputDecoration(
                        labelText: 'https://',
                        isDense: true,
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  FilledButton(
                    onPressed: () => Navigator.pop(context, link.text.trim()),
                    child: Text(widget.ar ? 'تحليل' : 'Analyze'),
                  ),
                ],
              ),
            ),
            Expanded(child: HtmlElementView(viewType: viewType)),
          ],
        ),
      );
}
