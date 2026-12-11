import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:az_downloader_pro/transfers.dart';
import 'package:path_provider_platform_interface/path_provider_platform_interface.dart';

class TestPaths extends PathProviderPlatform {
  TestPaths(this.path);
  final String path;
  @override
  Future<String> getApplicationDocumentsPath() async => path;
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  late Directory temp;
  late Transfers store;
  setUp(() async {
    temp = await Directory.systemTemp.createTemp('az-test');
    PathProviderPlatform.instance = TestPaths(temp.path);
    store = Transfers();
  });
  tearDown(() async {
    store.client.close(force: true);
    await temp.delete(recursive: true);
  });
  test('releases the private copy only when the gallery owns the file',
      () async {
    final dir = await Directory('${temp.path}/AZ').create(recursive: true);
    final f = File('${dir.path}/abcdefgh12.mp4');
    await f.writeAsBytes(List.filled(2048, 7));
    await store.remember('abcdefgh12', 'clip.mp4');
    expect(await store.release({'id': 'abcdefgh12', 'ext': 'mp4'}), 0,
        reason: 'no gallery copy means the file stays');
    expect(await f.exists(), isTrue);
    await store.remember('abcdefgh12', 'clip.mp4', saved: 'content://media/1');
    expect(await store.savedFor('abcdefgh12'), 'content://media/1');
    expect(await store.release({'id': 'abcdefgh12', 'ext': 'mp4'}), 2048);
    expect(await f.exists(), isFalse, reason: 'private copy is gone');
    final index = await store.readIndex();
    expect(index['abcdefgh12']['saved'], 'content://media/1',
        reason: 'the gallery URI survives for playback');
    await store.forget('abcdefgh12');
    expect((await store.readIndex())['abcdefgh12'], isNull,
        reason: 'deleting drops the index entry');
  });
  test('requires HTTPS and refuses URL user information', () {
    expect(webUri('https://media.example/video.mp4').host, 'media.example');
    for (final u in [
      'file:///etc/passwd',
      'http://example.org',
      'https://a:b@example.org',
    ]) {
      expect(() => webUri(u), throwsFormatException);
    }
  });
  test(
      'saves original bytes and replays a completed request without duplicating the file',
      () async {
    const args = {
      'id': 'az-task-12345',
      'ext': 'mp4',
      'url': 'media/coast-360.mp4',
    };
    final data = await rootBundle.load('assets/ui/media/coast-360.mp4');
    int completed = 0;
    await store.enqueue(args, (id, n) async {
      completed++;
      expect(id, args['id']);
      expect(n, data.lengthInBytes);
    });
    final file = await store.file(args);
    expect(
      await file.readAsBytes(),
      orderedEquals(
        data.buffer.asUint8List(data.offsetInBytes, data.lengthInBytes),
      ),
    );
    await store.enqueue(args, (id, n) async {
      completed++;
    });
    expect(completed, 2);
    expect(await File('${file.path}.part').exists(), false);
    final visible = (await file.parent.list().toList())
        .where((e) => !e.uri.pathSegments.last.startsWith('.'));
    expect(visible.length, 1, reason: 'only the media file, no copy');
  });
  test('denies an unrecognized format or invalid storage identifier', () async {
    await expectLater(
      store.file({'id': '../../escape', 'ext': 'mp4'}),
      throwsFormatException,
    );
    await expectLater(
      store.file({'id': 'az-task-12345', 'ext': 'exe'}),
      throwsFormatException,
    );
  });
  test(
      'cleanup removes stale partials, preserving recent partials and complete files',
      () async {
    final f = await store.file({'id': 'az-task-12345', 'ext': 'mp4'});
    await f.writeAsBytes([4, 2]);
    final old = await File('${f.path}.part').writeAsBytes([4]);
    await old.setLastModified(DateTime.now().subtract(const Duration(days: 2)));
    final fresh = await File('${f.path}2.part').writeAsBytes([5]);
    expect(await store.clean(), 1);
    expect(await f.readAsBytes(), [4, 2]);
    expect(await fresh.exists(), true);
  });
}
