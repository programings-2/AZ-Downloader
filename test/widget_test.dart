import 'package:flutter_test/flutter_test.dart';

import 'package:az_downloader_pro/transfers.dart';

void main() {
  test('webUri accepts https and rejects anything else', () {
    expect(webUri('https://example.com/a.mp4').host, 'example.com');
    expect(() => webUri('http://example.com/a.mp4'), throwsFormatException);
    expect(() => webUri('https://user:pass@example.com/a.mp4'),
        throwsFormatException);
    expect(() => webUri('not a url'), throwsFormatException);
  });

  test('every shipped extension maps to a known media kind', () {
    for (final ext in Transfers.extensions) {
      expect(Transfers.mimeTypes.containsKey(ext), isTrue,
          reason: '$ext has no mime type');
      expect(
        Transfers.kindOf(ext),
        isNot('file'),
        reason: '$ext would be published to Downloads instead of media',
      );
    }
    expect(Transfers.kindOf('mp4'), 'video');
    expect(Transfers.kindOf('m4a'), 'audio');
    expect(Transfers.kindOf('webp'), 'image');
    expect(Transfers.kindOf('mkv'), 'video');
  });
}
