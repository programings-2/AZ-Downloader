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
