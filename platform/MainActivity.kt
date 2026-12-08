package com.azstudio.az_downloader_pro
import android.content.Intent
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
class MainActivity: FlutterActivity() {
    private var bridge: MethodChannel? = null
    private val prefs by lazy { getSharedPreferences("az.incoming", MODE_PRIVATE) }
    private fun receive(i: Intent?) {
        if (i?.action != Intent.ACTION_SEND || i.type != "text/plain") return
        val url = Regex("https://[^\\s<>]+").find(i.getStringExtra(Intent.EXTRA_TEXT).orEmpty())?.value ?: return
        prefs.edit().putString("url", url).apply()
        i.action = null
        bridge?.invokeMethod("incoming", null)
    }
    override fun configureFlutterEngine(engine: FlutterEngine) {
        super.configureFlutterEngine(engine)
        receive(intent)
        bridge = MethodChannel(engine.dartExecutor.binaryMessenger, "az/incoming")
        bridge?.setMethodCallHandler { call, result ->
            if (call.method == "take") {
                val url = prefs.getString("url", null)
                prefs.edit().remove("url").apply()
                result.success(url)
            } else result.notImplemented()
        }
    }
    override fun onNewIntent(intent: Intent) { super.onNewIntent(intent); setIntent(intent); receive(intent) }
}
