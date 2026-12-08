import 'dart:convert';

import 'package:material_ui/material_ui.dart';
import 'package:webview_flutter/webview_flutter.dart';

import 'transfers.dart';

class SourceBrowser extends StatefulWidget {
  const SourceBrowser(this.url, this.ar, {super.key});
  final String url;
  final bool ar;
  @override
  State<SourceBrowser> createState() => _SourceBrowserState();
}

class _SourceBrowserState extends State<SourceBrowser> {
  late final WebViewController web;
  String address = '';
  bool failed = false;
  String tr(String ar, String en) => widget.ar ? ar : en;
  @override
  void initState() {
    super.initState();
    address = widget.url;
    web = WebViewController()
      ..setJavaScriptMode(JavaScriptMode.unrestricted)
      ..setNavigationDelegate(
        NavigationDelegate(
          onNavigationRequest: (r) => Uri.tryParse(r.url)?.scheme == 'https'
              ? NavigationDecision.navigate
              : NavigationDecision.prevent,
          onPageStarted: (u) {
            if (mounted)
              setState(() {
                address = u;
                failed = false;
              });
          },
          onWebResourceError: (e) {
            if (mounted && e.isForMainFrame == true)
              setState(() => failed = true);
          },
        ),
      )
      ..loadRequest(webUri(address));
  }

  Future<void> discover() async {
    try {
      final raw = await web.runJavaScriptReturningResult(
        """JSON.stringify(Array.from(document.querySelectorAll('a[download][href]')).slice(0,100).map(a=>a.href).filter(u=>u.startsWith('https://')))""",
      );
      dynamic decoded = raw;
      for (var i = 0; i < 2 && decoded is String; i++) {
        decoded = jsonDecode(decoded);
      }
      final links = (decoded as List).whereType<String>().toSet();
      if (!mounted) return;
      final pick = await showModalBottomSheet<String>(
        context: context,
        builder: (c) => SafeArea(
          child: ListView(
            shrinkWrap: true,
            children: [
              ListTile(
                title: Text(tr('تحليل رابط الصفحة', 'Analyze page address')),
                subtitle: Text(address),
                onTap: () => Navigator.pop(c, address),
              ),
              for (final u in links)
                ListTile(
                  leading: const Icon(Icons.download),
                  title: Text(Uri.parse(u).pathSegments.last),
                  subtitle: Text(u, maxLines: 2),
                  onTap: () => Navigator.pop(c, u),
                ),
            ],
          ),
        ),
      );
      if (mounted && pick != null) Navigator.pop(context, pick);
    } catch (_) {
      if (mounted)
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              tr('تعذرت قراءة روابط الصفحة', 'Could not read page links'),
            ),
          ),
        );
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(
          title: Text(
            Uri.tryParse(address)?.host ?? '',
            overflow: TextOverflow.ellipsis,
          ),
        ),
        body: Column(
          children: [
            Expanded(
              child: failed
                  ? Center(
                      child:
                          Text(tr('تعذر فتح الموقع', 'Could not load website')),
                    )
                  : WebViewWidget(controller: web),
            ),
            SafeArea(
              top: false,
              child: OverflowBar(
                children: [
                  IconButton(
                    tooltip: tr('رجوع', 'Back'),
                    onPressed: () => web.goBack(),
                    icon: const Icon(Icons.arrow_back),
                  ),
                  IconButton(
                    tooltip: tr('تقدم', 'Forward'),
                    onPressed: () => web.goForward(),
                    icon: const Icon(Icons.arrow_forward),
                  ),
                  IconButton(
                    tooltip: tr('تحديث', 'Reload'),
                    onPressed: () => web.reload(),
                    icon: const Icon(Icons.refresh),
                  ),
                  FilledButton.icon(
                    onPressed: discover,
                    icon: const Icon(Icons.search),
                    label: Text(tr('اكتشاف الوسائط', 'Find downloads')),
                  ),
                ],
              ),
            ),
          ],
        ),
      );
}
