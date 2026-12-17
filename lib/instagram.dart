import 'dart:convert';
import 'dart:io';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// Reads only the authenticated professional account's published media.
class InstagramAccount {
  static const _storage = FlutterSecureStorage();
  static const _key = 'az.instagram.user_token';
  static const _version = String.fromEnvironment(
    'IG_API_VERSION',
    defaultValue: 'v27.0',
  );

  Future<void> save(String value) => value.trim().isEmpty
      ? _storage.delete(key: _key)
      : _storage.write(key: _key, value: value.trim());

  Future<List<Map<String, dynamic>>> originals(String raw) async {
    final post = Uri.parse(raw);
    if (!{'instagram.com', 'www.instagram.com'}.contains(post.host) ||
        post.pathSegments.length < 2) throw StateError('invalid');
    final code = post.pathSegments[1];
    final token = await _storage.read(key: _key);
    if (token == null || token.isEmpty) throw StateError('igAccount');
    final client = HttpClient()
      ..connectionTimeout = const Duration(seconds: 15);
    try {
      String? after;
      for (var page = 0; page < 20; page++) {
        final uri = Uri.https('graph.instagram.com', '/$_version/me/media', {
          'fields': 'id,caption,media_type,media_url,thumbnail_url,permalink',
          'limit': '50',
          if (after != null) 'after': after,
        });
        final req = await client.getUrl(uri);
        req.followRedirects = false;
        req.headers.set(HttpHeaders.authorizationHeader, 'Bearer $token');
        final res = await req.close().timeout(const Duration(seconds: 20));
        if (res.statusCode != 200)
          throw StateError(
            res.statusCode == 401 ||
                    res.statusCode == 403 ||
                    res.statusCode == 400
                ? 'igAccount'
                : 'network',
          );
        final bytes = <int>[];
        await for (final part in res.timeout(const Duration(seconds: 20))) {
          if (bytes.length + part.length > 2097152)
            throw StateError('unsupported');
          bytes.addAll(part);
        }
        final json = jsonDecode(utf8.decode(bytes)) as Map<String, dynamic>;
        for (final m in json['data'] as List) {
          final link = Uri.tryParse(m['permalink'] as String? ?? '');
          if (link == null ||
              !{'instagram.com', 'www.instagram.com'}.contains(link.host) ||
              link.pathSegments.length < 2 ||
              link.pathSegments[1] != code) continue;
          if (!{'VIDEO', 'IMAGE'}.contains(m['media_type']) ||
              m['media_url'] == null) throw StateError('unsupported');
          return [
            {
              'url': m['media_url'],
              'title': m['caption'] ?? 'Instagram',
              'art': m['thumbnail_url'],
            },
          ];
        }
        if (json['paging']?['next'] == null) break;
        after = json['paging']?['cursors']?['after'] as String?;
        if (after == null) break;
      }
      throw StateError('igMissing');
    } finally {
      client.close(force: true);
    }
  }
}

/// Reads a public post from the phone, where Instagram still answers without an
/// account. The server's datacenter address is refused with require_login, which is
/// why its options carry no audio track.
class InstagramWeb {
  static const _alphabet =
      'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  static const _agent =
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 '
      '(KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36';

  /// Instagram encodes a post's numeric id in its shortcode, base 64 with its own
  /// alphabet.
  static BigInt mediaId(String code) {
    var id = BigInt.zero;
    for (final unit in code.codeUnits) {
      final index = _alphabet.indexOf(String.fromCharCode(unit));
      if (index < 0) throw StateError('invalid');
      id = id * BigInt.from(64) + BigInt.from(index);
    }
    return id;
  }

  Future<Map<String, dynamic>> resolve(String raw) async {
    final post = Uri.parse(raw);
    final code = post.pathSegments
        .skipWhile((s) => s.isEmpty)
        .firstWhere((s) => !{'p', 'reel', 'reels', 'tv'}.contains(s),
            orElse: () => '');
    if (code.isEmpty) throw StateError('invalid');
    final id = mediaId(code);
    final client = HttpClient()..connectionTimeout = const Duration(seconds: 15);
    try {
      final req = await client
          .getUrl(Uri.https('i.instagram.com', '/api/v1/media/$id/info/'));
      req.headers.set(HttpHeaders.userAgentHeader, _agent);
      req.headers.set('x-ig-app-id', '936619743392459');
      req.headers.set('x-ig-www-claim', '0');
      req.headers.set('x-requested-with', 'XMLHttpRequest');
      req.headers.set(HttpHeaders.acceptHeader, '*/*');
      req.headers.set(HttpHeaders.refererHeader, 'https://www.instagram.com/');
      final res = await req.close().timeout(const Duration(seconds: 25));
      final body = await res.transform(utf8.decoder).join();
      if (res.statusCode != 200) {
        throw StateError(res.statusCode == 404 ? 'unsupported' : 'network');
      }
      final doc = jsonDecode(body) as Map<String, dynamic>;
      final items = (doc['items'] as List?) ?? const [];
      if (items.isEmpty) throw StateError('unsupported');
      final media = items.first as Map<String, dynamic>;
      final options = <Map<String, dynamic>>[];
      final nodes = [media, ...((media['carousel_media'] as List?) ?? const [])];
      for (final node in nodes.cast<Map<String, dynamic>>()) {
        for (final version in (node['video_versions'] as List?) ?? const []) {
          final v = version as Map<String, dynamic>;
          final link = v['url'] as String? ?? '';
          if (link.isEmpty) continue;
          options.add({
            'url': link,
            'direct': link,
            'headers': {'Referer': 'https://www.instagram.com/'},
            'ext': 'mp4',
            'kind': 'video',
            'height': (v['height'] as num?)?.toInt() ?? 0,
            'size': 0,
            'clean': true,
          });
        }
      }
      if (options.isEmpty) throw StateError('unsupported');
      options.sort((a, b) => (b['height'] as int) - (a['height'] as int));
      final caption = (media['caption'] as Map?)?['text'] as String? ?? '';
      return {
        'title': caption.trim().split('\n').first.isEmpty
            ? 'Instagram'
            : caption.trim().split('\n').first,
        'options': options,
      };
    } finally {
      client.close(force: true);
    }
  }
}
