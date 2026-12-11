import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:background_downloader/background_downloader.dart'
    hide Transfers;
import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';
import 'package:share_plus/share_plus.dart';
import 'package:webview_flutter/webview_flutter.dart';

import 'browser.dart';
import 'instagram.dart';
import 'player.dart';
import 'transfers.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const AzApp());
}

final appearance = ValueNotifier<(bool, bool)>((false, true));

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

class _DashboardState extends State<Dashboard> with WidgetsBindingObserver {
  final transfers = Transfers();
  static const channel = MethodChannel('az/incoming');
  late final WebViewController ui;
  StreamSubscription<TaskUpdate>? updates;
  final events = <String, List<dynamic>>{};
  final sizes = <String, int>{};
  bool ready = false;
  late final Future<void> started;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    ui = WebViewController()
      ..setJavaScriptMode(JavaScriptMode.unrestricted)
      ..setBackgroundColor(const Color(0xff061525))
      ..setNavigationDelegate(
        NavigationDelegate(
          onNavigationRequest: (r) {
            final u = Uri.tryParse(r.url);
            return u != null &&
                    u.scheme == 'file' &&
                    u.path.endsWith('/assets/ui/index.html')
                ? NavigationDecision.navigate
                : NavigationDecision.prevent;
          },
        ),
      )
      ..addJavaScriptChannel(
        'AZHost',
        onMessageReceived: (m) => dispatch(m.message),
      );
    updates = transfers.downloader.updates.listen((event) async {
      if (event is TaskStatusUpdate) {
        if (event.status == TaskStatus.complete) {
          final ext = event.task.filename.contains('.')
              ? event.task.filename.split('.').last.toLowerCase()
              : 'mp4';
          final expected = sizes.remove(event.task.taskId) ?? 0;
          if (!await intact(event.task.taskId, ext, expected)) {
            try {
              await transfers.downloader.database
                  .deleteRecordWithId(event.task.taskId);
            } catch (_) {}
            await emit(event.task.taskId, ['failed', 0, 0, 0, 'network', '']);
            return;
          }
          final saved = await publish(event.task.taskId, ext);
          await emit(event.task.taskId, [
            'complete',
            1,
            0,
            0,
            '',
            saved ?? '',
          ]);
          return;
        }
        final reason =
            event.exception is TaskFileSystemException ? 'storage' : 'network';
        emit(event.task.taskId, [event.status.name, -1, 0, 0, reason]);
      }
      if (event is TaskProgressUpdate && event.progress >= 0) {
        sizes[event.task.taskId] = event.expectedFileSize;
        emit(event.task.taskId, [
          'running',
          event.progress,
          event.expectedFileSize,
          event.networkSpeed > 0 ? event.networkSpeed * 1000000 : 0,
        ]);
      }
    });
    started = start();
    channel.setMethodCallHandler((call) async {
      if (call.method == 'incoming' && ready) await incoming();
    });
    Transfers.media.setMethodCallHandler((call) async {
      if (call.method == 'statusesChanged' && ready) {
        await js('azStatusesChanged', const []);
      }
    });
    ui.loadFlutterAsset('assets/ui/index.html');
  }

  Future<void> start() async {
    await transfers.downloader.configure(
      globalConfig: [
        (Config.requestTimeout, const Duration(minutes: 15)),
        (Config.resourceTimeout, const Duration(minutes: 15)),
      ],
      androidConfig: [
        (Config.runInForegroundIfFileLargerThan, 8 * 1024 * 1024),
      ],
    );
    await transfers.downloader.start();
  }

  Future<bool> intact(String id, String ext, int expected) async {
    try {
      final f = await transfers.file({'id': id, 'ext': ext});
      if (!await f.exists()) return false;
      final size = await f.length();
      if (size == 0) return false;
      if (expected > 0 && (size - expected).abs() > expected * 0.02) {
        await f.delete();
        return false;
      }
      if (await transfers.looksLikeMarkup(f)) {
        await f.delete();
        return false;
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  Future<String?> publish(String id, String ext) async {
    try {
      final f = await transfers.file({'id': id, 'ext': ext});
      if (!await f.exists()) return null;
      final name = await transfers.displayName(id, ext) ?? '$id.$ext';
      final uri = await transfers.publish(f, name, ext);
      if (uri != null) {
        await transfers.remember(id, name, saved: uri);
        if (transfers.saveSpace) await transfers.release({'id': id, 'ext': ext});
      }
      return uri;
    } catch (_) {
      return null;
    }
  }

  Future<void> js(String name, List<dynamic> args) => ui.runJavaScript(
        'window.$name && window.$name(${args.map(jsonEncode).join(',')})',
      );
  Future<void> emit(String id, List<dynamic> args) async {
    if (!ready) {
      events[id] = args;
      return;
    }
    await js('azProgress', [id, ...args]);
  }

  Future<String?> take() async {
    try {
      return await channel.invokeMethod<String>('take');
    } on MissingPluginException {
      return null;
    }
  }

  Future<void> incoming() async {
    final u = await take();
    if (u != null) await js('azShared', [u]);
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state != AppLifecycleState.resumed || !ready) return;
    incoming();
    js('azResume', const []);
  }

  Future<void> configureInstagram() async {
    final ar = appearance.value.$2;
    String draft = '';
    final selected = await showDialog<String>(
      context: context,
      builder: (c) => AlertDialog(
        title: const Text('Instagram'),
        content: TextField(
          obscureText: true,
          autocorrect: false,
          enableSuggestions: false,
          onChanged: (s) => draft = s,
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
              if (draft.trim().isNotEmpty) Navigator.pop(c, draft);
            },
            child: Text(ar ? 'حفظ' : 'Save'),
          ),
        ],
      ),
    );
    if (selected != null) await InstagramAccount().save(selected);
  }

  Future<void> dispatch(String message) async {
    final m = jsonDecode(message) as Json;
    final id = m['id'];
    final a = m['args'] as Json;
    try {
      dynamic result;
      switch (m['op']) {
        case 'ready':
          ready = true;
          for (final entry in events.entries.toList()) {
            await emit(entry.key, entry.value);
          }
          events.clear();
          result = await take();
          break;
        case 'appearance':
          appearance.value = (a['light'] == true, a['lang'] == 'ar');
          break;
        case 'igAccount':
          await configureInstagram();
          break;
        case 'instagram':
          result = await InstagramAccount().originals(a['url']);
          break;
        case 'paste':
          result = (await Clipboard.getData('text/plain'))?.text ?? '';
          break;
        case 'request':
          result = await transfers.request(a);
          break;
        case 'restore':
          await started;
          result = await transfers.restore();
          break;
        case 'statuses':
          result = await transfers.statuses();
          break;
        case 'statusInfo':
          result = await transfers.statusInfo();
          break;
        case 'saveStatus':
          result = await transfers.saveStatus(a);
          break;
        case 'copy':
          await Transfers.media.invokeMethod('copy', {'text': a['text'] ?? ''});
          result = true;
          break;
        case 'statusPermission':
          result = await transfers.requestAllFiles();
          break;
        case 'statusPick':
          result = await transfers.pickStatusFolder();
          break;
        case 'cleanTemp':
          result = await transfers.clean();
          break;
        case 'prefs':
          transfers.saveSpace = a['saveSpace'] == true;
          result = true;
          break;
        case 'cleanCopies':
          result = await transfers.releaseSaved();
          break;
        case 'pause':
        case 'resume':
          final rec = await transfers.downloader.database.recordForId(a['id']);
          final task = rec?.task;
          result = task is DownloadTask &&
              (m['op'] == 'pause'
                  ? await transfers.downloader.pause(task)
                  : await transfers.downloader.resume(task));
          break;
        case 'download':
          await started;
          result = await transfers.enqueue(a, (id, size) async {
            final saved = await publish(id, a['ext'] as String);
            await emit(id, ['complete', 1, size, 0, '', saved ?? '']);
          });
          break;
        case 'browse':
          result = await Navigator.of(context).push<String>(
            MaterialPageRoute(
              builder: (_) =>
                  SourceBrowser(webUri(a['url']).toString(), a['lang'] == 'ar'),
            ),
          );
          break;
        case 'play':
          final f = await transfers.file(a);
          if (!await f.exists()) {
            final saved = await transfers.savedFor(a['id'] as String);
            if (saved == null) throw StateError('storage');
            if (a['kind'] == 'image') {
              if (!await transfers.view(saved)) throw StateError('storage');
            } else if (mounted) {
              await Navigator.of(context).push<void>(
                MaterialPageRoute(
                  builder: (_) => LocalPlayer(
                    null,
                    a['kind'],
                    a['name'],
                    appearance.value.$2,
                    saved: saved,
                  ),
                ),
              );
            }
            break;
          }
          final images = <File>[];
          if (a['kind'] == 'image') {
            await for (final file in f.parent.list()) {
              if (file is File &&
                  [
                    'jpg',
                    'png',
                    'gif',
                    'webp',
                  ].contains(file.path.split('.').last)) images.add(file);
            }
          }
          if (mounted)
            await Navigator.of(context).push<void>(
              MaterialPageRoute(
                builder: (_) => LocalPlayer(
                  f,
                  a['kind'],
                  a['name'],
                  appearance.value.$2,
                  images: images,
                ),
              ),
            );
          break;
        case 'share':
          final f = await transfers.file(a);
          if (!await f.exists()) {
            final saved = await transfers.savedFor(a['id'] as String);
            if (saved == null || !await transfers.shareUri(saved, a['name'])) {
              throw StateError('storage');
            }
            break;
          }
          final safe = (a['name'] as String).replaceAll(
            RegExp(r'[^\w\u0600-\u06ff .-]'),
            '_',
          );
          await Share.shareXFiles(
            [XFile(f.path)],
            fileNameOverrides: ['$safe.${a['ext']}'],
            sharePositionOrigin: const Rect.fromLTWH(16, 16, 2, 2),
          );
          break;
        case 'shareApp':
          await Share.share(
            'AZ Downloader PRO',
            sharePositionOrigin: const Rect.fromLTWH(16, 16, 2, 2),
          );
          break;
        case 'delete':
          final f = await transfers.file(a);
          if (await f.exists()) await f.delete();
          await transfers.forget(a['id'] as String);
          break;
        case 'licenses':
          showLicensePage(
            context: context,
            applicationName: 'AZ Downloader PRO',
            applicationVersion: '0.1.0',
          );
          break;
        default:
          throw StateError('unsupported');
      }
      await js('azReply', [id, true, result]);
    } catch (e) {
      final code = e is StateError
          ? e.message
          : e is FormatException
              ? 'invalid'
              : e is FileSystemException
                  ? 'storage'
                  : 'network';
      await js('azReply', [id, false, code]);
    }
  }

  @override
  void dispose() {
    updates?.cancel();
    transfers.client.close(force: true);
    WidgetsBinding.instance.removeObserver(this);
    channel.setMethodCallHandler(null);
    Transfers.media.setMethodCallHandler(null);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => PopScope(
        canPop: false,
        onPopInvokedWithResult: (didPop, result) async {
          if (!didPop) {
            final handled = await ui.runJavaScriptReturningResult(
              'window.azBack ? window.azBack() : false',
            );
            if (handled.toString() == 'false' && Platform.isAndroid)
              await SystemNavigator.pop();
          }
        },
        child: Scaffold(
          body: SafeArea(child: WebViewWidget(controller: ui)),
        ),
      );
}
