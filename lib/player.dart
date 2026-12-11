import 'dart:io';

import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';
import 'package:video_player/video_player.dart';

class LocalPlayer extends StatefulWidget {
  const LocalPlayer(
    this.file,
    this.kind,
    this.name,
    this.ar, {
    super.key,
    this.images = const [],
    this.saved,
  });
  final File? file;

  /// Gallery URI used when the private copy has been released.
  final String? saved;
  final String kind, name;
  final bool ar;
  final List<File> images;
  @override
  State<LocalPlayer> createState() => _LocalPlayerState();
}

class _LocalPlayerState extends State<LocalPlayer> {
  VideoPlayerController? media;
  bool failed = false, wide = false;
  late final PageController pages;
  @override
  void initState() {
    super.initState();
    final index = widget.images.indexWhere((f) => f.path == widget.file?.path);
    pages = PageController(initialPage: index < 0 ? 0 : index);
    if (widget.kind != 'image') {
      final uri = widget.saved;
      media = uri != null
          ? VideoPlayerController.contentUri(Uri.parse(uri))
          : VideoPlayerController.file(widget.file!);
      initialize();
    }
  }

  Future<void> initialize() async {
    try {
      await media!.initialize();
      if (mounted) setState(() {});
    } catch (_) {
      if (mounted) setState(() => failed = true);
    }
  }

  @override
  void dispose() {
    pages.dispose();
    media?.dispose();
    if (wide) SystemChrome.setPreferredOrientations([]);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final p = media;
    final files = widget.images.isNotEmpty
        ? widget.images
        : [if (widget.file != null) widget.file!];
    return Scaffold(
      appBar: AppBar(title: Text(widget.name)),
      body: SafeArea(
        child: Center(
          child: p == null
              ? PageView(
                  controller: pages,
                  children: [
                    for (final f in files)
                      InteractiveViewer(
                        maxScale: 5,
                        child: Image.file(f, fit: BoxFit.contain),
                      ),
                  ],
                )
              : failed
                  ? Text(
                      widget.ar
                          ? 'تعذّر تشغيل هذه الصيغة'
                          : 'Unable to play this format',
                    )
                  : !p.value.isInitialized
                      ? const CircularProgressIndicator()
                      : ValueListenableBuilder<VideoPlayerValue>(
                          valueListenable: p,
                          builder: (context, v, child) => Column(
                            mainAxisAlignment: MainAxisAlignment.center,
                            children: [
                              if (widget.kind == 'video')
                                Flexible(
                                  child: AspectRatio(
                                    aspectRatio: v.aspectRatio,
                                    child: VideoPlayer(p),
                                  ),
                                )
                              else
                                const Icon(Icons.headphones, size: 85),
                              Padding(
                                padding: const EdgeInsets.all(18),
                                child: VideoProgressIndicator(p,
                                    allowScrubbing: true),
                              ),
                              Text(
                                '${v.position.toString().split('.').first} / ${v.duration.toString().split('.').first}',
                              ),
                              Row(
                                mainAxisAlignment: MainAxisAlignment.center,
                                children: [
                                  IconButton(
                                    onPressed: () async {
                                      if (v.isPlaying) {
                                        await p.pause();
                                      } else {
                                        if (v.position >= v.duration)
                                          await p.seekTo(Duration.zero);
                                        await p.play();
                                      }
                                    },
                                    icon: Icon(
                                      v.isPlaying
                                          ? Icons.pause
                                          : Icons.play_arrow,
                                    ),
                                  ),
                                  IconButton(
                                    onPressed: () =>
                                        p.setVolume(v.volume > 0 ? 0 : 1),
                                    icon: Icon(
                                      v.volume > 0
                                          ? Icons.volume_up
                                          : Icons.volume_off,
                                    ),
                                  ),
                                  if (widget.kind == 'video')
                                    IconButton(
                                      onPressed: () {
                                        wide = !wide;
                                        SystemChrome.setPreferredOrientations(
                                          wide
                                              ? [
                                                  DeviceOrientation
                                                      .landscapeLeft,
                                                  DeviceOrientation
                                                      .landscapeRight,
                                                ]
                                              : [],
                                        );
                                      },
                                      icon: const Icon(Icons.fullscreen),
                                    ),
                                ],
                              ),
                            ],
                          ),
                        ),
        ),
      ),
    );
  }
}
