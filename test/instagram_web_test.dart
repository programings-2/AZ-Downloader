import 'package:az_downloader_pro/instagram.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('shortcode maps to the numeric media id', () {
    expect(InstagramWeb.mediaId('DelvqtyyXy9').toString(), '4009820686817787069');
  });
  test('rejects a non-instagram shortcode', () {
    expect(() => InstagramWeb.mediaId('bad!'), throwsStateError);
  });
}
