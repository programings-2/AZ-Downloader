package com.azstudio.az_downloader_pro

import android.Manifest
import android.content.ContentValues
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.MediaMetadataRetriever
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.provider.Settings
import android.util.Base64
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel
import java.io.ByteArrayOutputStream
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
                "statuses" -> statuses(result)
                "statusInfo" -> statusInfo(result)
                "saveStatus" -> saveStatus(call, result)
                "allFiles" -> {
                    openAllFiles()
                    result.success(true)
                }
                else -> result.notImplemented()
            }
        }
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

    private fun deliver(path: String, name: String, mime: String, kind: String, result: MethodChannel.Result) {
        try {
            result.success(publish(path, name, mime, kind))
        } catch (e: Exception) {
            result.error("storage", e.message ?: "could not publish", null)
        }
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

    private fun hasStorageAccess(): Boolean =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) Environment.isExternalStorageManager()
        else checkSelfPermission(Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED

    private fun openAllFiles() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            try {
                startActivity(
                    Intent(
                        Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
                        Uri.parse("package:$packageName"),
                    ),
                )
            } catch (e: Exception) {
                startActivity(Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION))
            }
        } else {
            requestPermissions(arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE), REQUEST_READ)
        }
    }

    private fun statusDirs(): List<File> {
        val root = Environment.getExternalStorageDirectory()
        return listOf(
            File(root, "Android/media/com.whatsapp/WhatsApp/Media/.Statuses"),
            File(root, "Android/media/com.whatsapp.w4b/WhatsApp Business/Media/.Statuses"),
            File(root, "WhatsApp/Media/.Statuses"),
            File(root, "WhatsApp Business/Media/.Statuses"),
        ).filter { it.isDirectory }
    }

    private fun thumbOf(f: File, video: Boolean): String? = try {
        val bmp = if (video) {
            val mmr = MediaMetadataRetriever()
            mmr.setDataSource(f.absolutePath)
            mmr.getFrameAtTime(0)
        } else {
            BitmapFactory.decodeFile(f.absolutePath, BitmapFactory.Options().apply { inSampleSize = 4 })
        }
        if (bmp == null) null
        else {
            val scale = 240f / maxOf(bmp.width, bmp.height).coerceAtLeast(1)
            val small = if (scale < 1f)
                Bitmap.createScaledBitmap(
                    bmp,
                    (bmp.width * scale).toInt().coerceAtLeast(1),
                    (bmp.height * scale).toInt().coerceAtLeast(1),
                    true,
                )
            else bmp
            val bos = ByteArrayOutputStream()
            small.compress(Bitmap.CompressFormat.JPEG, 72, bos)
            "data:image/jpeg;base64," + Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP)
        }
    } catch (e: Exception) {
        null
    }

    private fun collectStatuses(): List<Map<String, Any?>> {
        val out = ArrayList<Map<String, Any?>>()
        val exts = setOf("jpg", "jpeg", "png", "webp", "mp4")
        for (dir in statusDirs()) {
            val files = dir.listFiles() ?: continue
            for (f in files) {
                val ext = f.extension.lowercase()
                if (!f.isFile || ext !in exts) continue
                val video = ext == "mp4"
                out.add(
                    mapOf(
                        "path" to f.absolutePath,
                        "name" to f.name,
                        "kind" to if (video) "video" else "image",
                        "size" to f.length(),
                        "time" to f.lastModified(),
                        "thumb" to thumbOf(f, video),
                    ),
                )
            }
        }
        out.sortByDescending { (it["time"] as Long) }
        return if (out.size > 80) out.subList(0, 80) else out
    }

    private fun statuses(result: MethodChannel.Result) {
        if (!hasStorageAccess()) {
            result.error("permission", "storage access needed", null)
            return
        }
        Thread {
            try {
                val list = collectStatuses()
                runOnUiThread { result.success(list) }
            } catch (e: Exception) {
                runOnUiThread { result.error("storage", e.message ?: "failed", null) }
            }
        }.start()
    }

    private fun statusInfo(result: MethodChannel.Result) {
        Thread {
            try {
                val exts = setOf("jpg", "jpeg", "png", "webp", "mp4")
                val counts = LinkedHashMap<String, Int>()
                for (dir in statusDirs()) {
                    val key =
                        if (dir.absolutePath.contains("w4b") || dir.absolutePath.contains("Business"))
                            "business"
                        else "whatsapp"
                    val n = dir.listFiles()?.count { it.isFile && it.extension.lowercase() in exts } ?: 0
                    counts[key] = (counts[key] ?: 0) + n
                }
                val payload = mapOf(
                    "access" to hasStorageAccess(),
                    "sources" to counts.map { mapOf("app" to it.key, "count" to it.value) },
                )
                runOnUiThread { result.success(payload) }
            } catch (e: Exception) {
                runOnUiThread { result.error("storage", e.message ?: "failed", null) }
            }
        }.start()
    }

    private fun saveStatus(call: MethodCall, result: MethodChannel.Result) {
        val path = call.argument<String>("path")
        val name = call.argument<String>("name")
        val kind = call.argument<String>("kind") ?: "image"
        if (path == null || name == null) {
            result.error("invalid", "missing path or name", null)
            return
        }
        if (!hasStorageAccess()) {
            result.error("permission", "storage access needed", null)
            return
        }
        deliver(path, name, if (kind == "video") "video/mp4" else "image/jpeg", kind, result)
    }

    override fun onNewIntent(intent: Intent) { super.onNewIntent(intent); setIntent(intent); receive(intent) }

    private companion object {
        const val REQUEST_STORAGE = 41
        const val REQUEST_READ = 42
    }
}
