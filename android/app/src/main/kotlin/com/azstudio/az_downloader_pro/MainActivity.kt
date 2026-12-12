package com.azstudio.az_downloader_pro

import android.Manifest
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel
import java.io.File
import java.io.IOException

class MainActivity : FlutterActivity() {
    private var bridge: MethodChannel? = null
    private var media: MethodChannel? = null
    private var pendingResult: MethodChannel.Result? = null
    private var pendingCall: MethodCall? = null
    private val prefs by lazy { getSharedPreferences("az.incoming", MODE_PRIVATE) }

    private fun receive(i: Intent?) {
        if (i?.action != Intent.ACTION_SEND) return
        if (!(i.type ?: "").startsWith("text/")) return
        val url = Regex("https?://[^\\s<>\"']+")
            .find(i.getStringExtra(Intent.EXTRA_TEXT).orEmpty())?.value ?: return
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
        media = MethodChannel(engine.dartExecutor.binaryMessenger, "az/media")
        media?.setMethodCallHandler { call, result ->
            when (call.method) {
                "save" -> save(call, result)
                "view" -> result.success(viewUri(call.argument<String>("uri")))
                "shareUri" -> result.success(shareUri(call.argument<String>("uri"), call.argument<String>("name")))
                "copy" -> {
                    val text = call.argument<String>("text").orEmpty()
                    val cb = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                    cb.setPrimaryClip(ClipData.newPlainText("AZ Downloader", text))
                    result.success(true)
                }
                else -> result.notImplemented()
            }
        }
    }

    override fun onResume() {
        super.onResume()
        if (Build.VERSION.SDK_INT >= 33 &&
            checkSelfPermission("android.permission.POST_NOTIFICATIONS") != PackageManager.PERMISSION_GRANTED
        ) requestPermissions(arrayOf("android.permission.POST_NOTIFICATIONS"), REQUEST_NOTIFY)
    }

    override fun onDestroy() {
        super.onDestroy()
    }

    private fun needsLegacyPermission() =
        Build.VERSION.SDK_INT <= Build.VERSION_CODES.P &&
            checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED

    private fun save(call: MethodCall, result: MethodChannel.Result) {
        val path = call.argument<String>("path")
        val name = call.argument<String>("name")
        val mime = call.argument<String>("mime") ?: "application/octet-stream"
        val kind = call.argument<String>("kind") ?: "file"
        if (path == null || name == null) {
            result.error("invalid", "missing path or name", null)
            return
        }
        if (needsLegacyPermission()) {
            pendingResult?.error("busy", "another save is pending", null)
            pendingResult = result
            pendingCall = call
            requestPermissions(arrayOf(Manifest.permission.WRITE_EXTERNAL_STORAGE), REQUEST_STORAGE)
            return
        }
        deliver(path, name, mime, kind, result)
    }

    private fun deliver(
        path: String,
        name: String,
        mime: String,
        kind: String,
        result: MethodChannel.Result,
        cleanup: (() -> Unit)? = null,
    ) {
        Thread {
            var saved: String? = null
            var message = "could not publish"
            try {
                saved = publish(path, name, mime, kind)
            } catch (e: Exception) {
                message = e.message ?: message
            } finally {
                cleanup?.invoke()
            }
            val out = saved
            val error = message
            runOnUiThread {
                if (out != null) result.success(out) else result.error("storage", error, null)
            }
        }.start()
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode != REQUEST_STORAGE) return
        val result = pendingResult
        val call = pendingCall
        pendingResult = null
        pendingCall = null
        if (result == null || call == null) return
        if (grantResults.firstOrNull() == PackageManager.PERMISSION_GRANTED) {
            deliver(
                call.argument<String>("path") ?: return,
                call.argument<String>("name") ?: return,
                call.argument<String>("mime") ?: "application/octet-stream",
                call.argument<String>("kind") ?: "file",
                result,
            )
        } else {
            result.error("permission", "storage permission denied", null)
        }
    }

    private fun safeName(name: String): String {
        val cleaned = name.replace(Regex("[/\\\\:*?\"<>|\\u0000-\\u001f]"), "_").trim().trim('.')
        return cleaned.ifEmpty { "az-media" }
    }

    private fun publish(path: String, name: String, mime: String, kind: String): String {
        val src = File(path)
        if (!src.exists()) throw IOException("source file missing")
        if (src.length() == 0L) throw IOException("empty source")
        val safe = safeName(name)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val collection = when (kind) {
                "video" -> MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
                "image" -> MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
                "audio" -> MediaStore.Audio.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
                else -> MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
            }
            val folder = when (kind) {
                "video" -> Environment.DIRECTORY_MOVIES
                "image" -> Environment.DIRECTORY_PICTURES
                "audio" -> Environment.DIRECTORY_MUSIC
                else -> Environment.DIRECTORY_DOWNLOADS
            }
            val values = ContentValues().apply {
                put(MediaStore.MediaColumns.DISPLAY_NAME, safe)
                put(MediaStore.MediaColumns.MIME_TYPE, mime)
                put(MediaStore.MediaColumns.RELATIVE_PATH, "$folder/AZ Downloader")
                put(MediaStore.MediaColumns.IS_PENDING, 1)
            }
            val uri = contentResolver.insert(collection, values) ?: throw IOException("insert failed")
            contentResolver.openOutputStream(uri)?.use { out ->
                src.inputStream().use { input -> input.copyTo(out) }
            } ?: throw IOException("open failed")
            values.clear()
            values.put(MediaStore.MediaColumns.IS_PENDING, 0)
            contentResolver.update(uri, values, null, null)
            return uri.toString()
        }
        val folder = when (kind) {
            "video" -> Environment.DIRECTORY_MOVIES
            "image" -> Environment.DIRECTORY_PICTURES
            "audio" -> Environment.DIRECTORY_MUSIC
            else -> Environment.DIRECTORY_DOWNLOADS
        }
        val dir = File(Environment.getExternalStoragePublicDirectory(folder), "AZ Downloader")
        if (!dir.exists() && !dir.mkdirs()) throw IOException("mkdir failed")
        val base = safe.substringBeforeLast('.', safe)
        val ext = if (safe.contains('.')) "." + safe.substringAfterLast('.') else ""
        var dst = File(dir, safe)
        var n = 2
        while (dst.exists()) dst = File(dir, "$base (${n++})$ext")
        src.copyTo(dst, overwrite = false)
        MediaScannerConnection.scanFile(this, arrayOf(dst.absolutePath), arrayOf(mime), null)
        return dst.absolutePath
    }

    private fun viewUri(raw: String?): Boolean {
        val uri = raw?.let { Uri.parse(it) } ?: return false
        val intent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, contentResolver.getType(uri) ?: "*/*")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        return try {
            startActivity(Intent.createChooser(intent, null))
            true
        } catch (e: Exception) {
            false
        }
    }

    private fun shareUri(raw: String?, name: String?): Boolean {
        val uri = raw?.let { Uri.parse(it) } ?: return false
        val intent = Intent(Intent.ACTION_SEND).apply {
            type = contentResolver.getType(uri) ?: "*/*"
            putExtra(Intent.EXTRA_STREAM, uri)
            if (!name.isNullOrBlank()) putExtra(Intent.EXTRA_TITLE, name)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            clipData = ClipData.newUri(contentResolver, name ?: "AZ", uri)
        }
        return try {
            startActivity(Intent.createChooser(intent, name))
            true
        } catch (e: Exception) {
            false
        }
    }

    override fun onNewIntent(intent: Intent) { super.onNewIntent(intent); setIntent(intent); receive(intent) }

    private companion object {
        const val REQUEST_STORAGE = 41
        const val REQUEST_NOTIFY = 43
    }
}
