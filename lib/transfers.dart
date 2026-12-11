import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:background_downloader/background_downloader.dart';
import 'package:flutter/services.dart';
import 'package:path_provider/path_provider.dart';

typedef Json = Map<String, dynamic>;
Uri webUri(String raw) {
  final uri = Uri.parse(raw);
  if (uri.scheme != 'https' || uri.host.isEmpty || uri.userInfo.isNotEmpty) {
    throw const FormatException('invalid');
  }
  return uri;
}

class Transfers {
  static const media = MethodChannel('az/media');
  static const mimeTypes = {
    'mp4': 'video/mp4',
    'webm': 'video/webm',
    'mov': 'video/quicktime',
    'mkv': 'video/x-matroska',
    'jpg': 'image/jpeg',
    'jpeg': 'image/jpeg',
    'png': 'image/png',
    'webp': 'image/webp',
    'gif': 'image/gif',
    'mp3': 'audio/mpeg',
    'm4a': 'audio/mp4',
    'ogg': 'audio/ogg',
    'wav': 'audio/wav',
  };
  static String kindOf(String ext) {
    if (const {'mp4', 'webm', 'mov', 'mkv'}.contains(ext)) return 'video';
    if (const {'jpg', 'jpeg', 'png', 'webp', 'gif'}.contains(ext)) return 'image';
    if (const {'mp3', 'm4a', 'ogg', 'wav'}.contains(ext)) return 'audio';
    return 'file';
  }

  FileDownloader get downloader => FileDownloader();
  final client = HttpClient()..connectionTimeout = const Duration(seconds: 15);
  static const extensions = {
    'mp4',
    'webm',
    'mov',
    'mkv',
    'jpg',
    'png',
    'webp',
    'gif',
    'mp3',
    'm4a',
    'ogg',
    'wav',
  };
  static const fixtures = {
    'media/coast-360.mp4',
    'media/coast-720.mp4',
    'media/falls.webp',
    'media/tone.m4a',
  };
  Future<File> file(Json a) async {
    if (!RegExp(r'^[a-zA-Z0-9-]{8,80}$').hasMatch(a['id'] as String) ||
        !extensions.contains(a['ext'])) {
      throw const FormatException('invalid');
    }
    final root = await getApplicationDocumentsDirectory();
    final dir = await Directory('${root.path}/AZ').create(recursive: true);
    return File('${dir.path}/${a['id']}.${a['ext']}');
  }

  Future<File> indexFile() async => File(
        '${(await getApplicationDocumentsDirectory()).path}/AZ/.index.json',
      );

  Future<Map<String, dynamic>> readIndex() async {
    final f = await indexFile();
    if (!await f.exists()) return {};
    try {
      return jsonDecode(await f.readAsString()) as Map<String, dynamic>;
    } catch (_) {
      return {};
    }
  }

  Future<void> remember(String id, String name, {String? saved}) async {
    final f = await indexFile();
    final data = await readIndex();
    final prior = data[id];
    final kept = prior is Map ? (prior['saved'] as String?) : null;
    data[id] = {'name': name, 'saved': saved ?? kept};
    await f.writeAsString(jsonEncode(data), flush: true);
  }

  Future<void> forget(String id) async {
    final f = await indexFile();
    final data = await readIndex();
    if (data.remove(id) == null) return;
    await f.writeAsString(jsonEncode(data), flush: true);
  }

  /// Name recorded for a task, tolerating the plain-string index written before 0.9.7.
  String? rawName(dynamic entry) =>
      entry is Map ? entry['name'] as String? : entry as String?;

  Future<String?> savedFor(String id) async {
    final entry = (await readIndex())[id];
    if (entry is! Map) return null;
    final saved = entry['saved'] as String?;
    return saved == null || saved.isEmpty ? null : saved;
  }

  Future<String?> displayName(String id, String ext) async {
    final raw = rawName((await readIndex())[id]);
    if (raw == null || raw.trim().isEmpty) return null;
    final base = raw.replaceAll(RegExp(r'\.[A-Za-z0-9]{1,5}$'), '').trim();
    if (base.isEmpty) return null;
    return '$base.$ext';
  }

  /// Drops the private copy once the gallery owns the file. Returns the bytes freed.
  Future<bool> view(String uri) async {
    try {
      return await media.invokeMethod<bool>('view', {'uri': uri}) ?? false;
    } on PlatformException catch (e) {
      throw StateError(e.code);
    } on MissingPluginException {
      throw StateError('unsupported');
    }
  }

  Future<bool> shareUri(String uri, String name) async {
    try {
      return await media.invokeMethod<bool>('shareUri', {'uri': uri, 'name': name}) ??
          false;
    } on PlatformException catch (e) {
      throw StateError(e.code);
    } on MissingPluginException {
      throw StateError('unsupported');
    }
  }

  Future<int> release(Json a) async {
    final f = await file(a);
    if (await savedFor(a['id'] as String) == null) return 0;
    if (!await f.exists()) return 0;
    final size = await f.length();
    try {
      await f.delete();
    } catch (_) {
      return 0;
    }
    return size;
  }

  Future<int> releaseSaved() async {
    final data = await readIndex();
    var freed = 0;
    for (final entry in data.entries) {
      if (entry.value is! Map) continue;
      final ext = (entry.value['name'] as String? ?? '')
          .split('.')
          .last
          .toLowerCase();
      if (!extensions.contains(ext)) continue;
      try {
        freed += await release({'id': entry.key, 'ext': ext});
      } catch (_) {}
    }
    return freed;
  }

  Future<bool> looksLikeMarkup(File f) async {
    try {
      final raf = await f.open();
      final head = await raf.read(256);
      await raf.close();
      final text = String.fromCharCodes(head).toLowerCase();
      return text.contains("<!doctype") ||
          text.contains("<html") ||
          text.trimLeft().startsWith("<?xml");
    } catch (_) {
      return false;
    }
  }

  Future<String?> publish(File f, String name, String ext) async {
    try {
      return await media.invokeMethod<String>('save', {
        'path': f.path,
        'name': name,
        'mime': mimeTypes[ext] ?? 'application/octet-stream',
        'kind': kindOf(ext),
      });
    } on MissingPluginException {
      return null;
    } on PlatformException {
      return null;
    }
  }

  Future<List<dynamic>> statuses() async {
    try {
      return await media.invokeMethod<List<dynamic>>('statuses') ?? [];
    } on PlatformException catch (e) {
      throw StateError(e.code);
    } on MissingPluginException {
      throw StateError('unsupported');
    }
  }

  Future<Map<String, dynamic>> statusInfo() async {
    try {
      final m = await media.invokeMethod<Map>('statusInfo');
      return Map<String, dynamic>.from(m ?? const {});
    } on PlatformException catch (e) {
      throw StateError(e.code);
    } on MissingPluginException {
      throw StateError('unsupported');
    }
  }

  Future<String?> saveStatus(Json a) async {
    try {
      return await media.invokeMethod<String>('saveStatus', {
        'path': a['path'],
        'name': a['name'],
        'kind': a['kind'],
      });
    } on PlatformException catch (e) {
      throw StateError(e.code);
    } on MissingPluginException {
      throw StateError('unsupported');
    }
  }

  Future<bool> requestAllFiles() async {
    try {
      return await media.invokeMethod<bool>('allFiles') ?? false;
    } on PlatformException catch (e) {
      throw StateError(e.code);
    } on MissingPluginException {
      throw StateError('unsupported');
    }
  }

  Future<String?> pickStatusFolder() async {
    try {
      return await media.invokeMethod<String>('statusPick');
    } on PlatformException catch (e) {
      throw StateError(e.code);
    } on MissingPluginException {
      throw StateError('unsupported');
    }
  }

  bool saveSpace = false;

  Future<dynamic> request(Json a) async {
    final method = a['method'];
    if (method != 'HEAD' && method != 'GET')
      throw const FormatException('invalid');
    var uri = webUri(a['url']);
    for (var hop = 0; hop < 6; hop++) {
      final req = await client.openUrl(method, uri);
      req.followRedirects = false;
      final r = await req.close().timeout(const Duration(seconds: 20));
      if (r.isRedirect && r.headers.value('location') != null) {
        uri = webUri(uri.resolve(r.headers.value('location')!).toString());
        await r.drain<void>();
        continue;
      }
      if (r.statusCode < 200 || r.statusCode >= 300) {
        final status = r.statusCode;
        await r.listen((_) {}).cancel();
        throw StateError([401, 403].contains(status) ? 'private' : 'network');
      }
      if (method == 'HEAD') {
        await r.drain<void>();
        return {
          'type': r.headers.contentType?.mimeType,
          'size': r.contentLength < 0 ? 0 : r.contentLength,
        };
      }
      final bytes = <int>[];
      await for (final chunk in r.timeout(const Duration(seconds: 20))) {
        if (bytes.length + chunk.length > 2097152)
          throw StateError('unsupported');
        bytes.addAll(chunk);
      }
      return jsonDecode(utf8.decode(bytes));
    }
    throw StateError('network');
  }

  Future<bool> enqueue(
    Json a,
    Future<void> Function(String, int) localDone,
  ) async {
    final dst = await file(a);
    await remember(
      a['id'] as String,
      (a['name'] as String?)?.trim().isNotEmpty == true
          ? a['name'] as String
          : '${a['id']}.${a['ext']}',
    );
    if (await dst.exists()) {
      await localDone(a['id'], await dst.length());
      return true;
    }
    final url = a['url'] as String;
    if (fixtures.contains(url)) {
      final data = await rootBundle.load('assets/ui/$url');
      final tmp = File('${dst.path}.part');
      await tmp.writeAsBytes(
        data.buffer.asUint8List(data.offsetInBytes, data.lengthInBytes),
        flush: true,
      );
      await tmp.rename(dst.path);
      await localDone(a['id'], data.lengthInBytes);
      return true;
    }
    webUri(url);
    final task = DownloadTask(
      taskId: a['id'],
      url: url,
      filename: dst.uri.pathSegments.last,
      directory: 'AZ',
      baseDirectory: BaseDirectory.applicationDocuments,
      updates: Updates.statusAndProgress,
      retries: (a['retries'] as int).clamp(0, 3).toInt(),
      requiresWiFi: a['wifi'] == true,
      allowPause: true,
    );
    if (!await downloader.enqueue(task)) throw StateError('network');
    return true;
  }

  Future<int> clean() async {
    final dir = Directory(
      '${(await getApplicationDocumentsDirectory()).path}/AZ',
    );
    var count = 0;
    if (await dir.exists()) {
      await for (final f in dir.list()) {
        if (f is File &&
            f.path.endsWith('.part') &&
            DateTime.now().difference(await f.lastModified()).inHours >= 24) {
          await f.delete();
          count++;
        }
      }
    }
    return count;
  }

  Future<Json> restore() async {
    final result = <String, dynamic>{};
    for (final record in await downloader.database.allRecords()) {
      result[record.task.taskId] = {
        'status': record.status.name,
        'progress': record.progress,
      };
    }
    final dir = Directory(
      '${(await getApplicationDocumentsDirectory()).path}/AZ',
    );
    if (await dir.exists()) {
      await for (final entry in dir.list()) {
        if (entry is! File ||
            entry.path.endsWith('.part') ||
            entry.uri.pathSegments.last.startsWith('.')) continue;
        final id = entry.uri.pathSegments.last.split('.').first;
        result[id] = {
          'status': 'complete',
          'progress': 1,
          'size': await entry.length(),
        };
      }
    }
    final index = await readIndex();
    for (final entry in index.entries) {
      final saved = entry.value is Map ? entry.value['saved'] as String? : null;
      final row = result[entry.key];
      if (row is Map) {
        if (saved != null) row['saved'] = saved;
      } else if (saved != null) {
        // Released to the gallery: the private copy is gone but the file still exists.
        result[entry.key] = {
          'status': 'complete',
          'progress': 1,
          'saved': saved,
        };
      }
    }
    return result;
  }
}
