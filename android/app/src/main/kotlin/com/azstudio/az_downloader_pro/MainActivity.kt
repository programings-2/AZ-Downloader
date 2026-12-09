package com.azstudio.az_downloader_pro

import android.Manifest
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.MediaMetadataRetriever
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.FileObserver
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
    private val watchers = ArrayList<FileObserver>()
    private var lastNotify = 0L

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
                "statusWatch" -> {
                    startStatusWatch()
                    result.success(watchers.size)
                }
                "saveStatus" -> saveStatus(call, result)
                "allFiles" -> result.success(openAllFiles())
                "copy" -> {
                    val text = call.argument<String>("text").orEmpty()
                    val cb = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                    cb.setPrimaryClip(ClipData.newPlainText("AZ Downloader", text))
                    result.success(true)
                }
                else -> result.notImplemented()
            }
        }
        startStatusWatch()
    }

    override fun onResume() {
        super.onResume()
        startStatusWatch()
        if (Build.VERSION.SDK_INT >= 33 &&
            checkSelfPermission("android.permission.POST_NOTIFICATIONS") != PackageManager.PERMISSION_GRANTED
        ) requestPermissions(arrayOf("android.permission.POST_NOTIFICATIONS"), REQUEST_NOTIFY)
    }

    override fun onDestroy() {
        stopStatusWatch()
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

    private fun deliver(path: String, name: String, mime: String, kind: String, result: MethodChannel.Result) {
        Thread {
            var saved: String? = null
            var message = "could not publish"
            try {
                saved = publish(path, name, mime, kind)
            } catch (e: Exception) {
                message = e.message ?: message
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
        if (requestCode == REQUEST_READ) {
            notifyStatuses()
            return
        }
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

    private fun openAllFiles(): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val direct = Intent(
                Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
                Uri.parse("package:$packageName"),
            )
            try {
                startActivity(direct)
                return true
            } catch (_: Exception) {
            }
            return try {
                startActivity(Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION))
                true
            } catch (_: Exception) {
                false
            }
        }
        requestPermissions(arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE), REQUEST_READ)
        return true
    }

    private fun accessMode() =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) "allfiles" else "storage"

    private data class StatusSource(val app: String, val dir: File)

    private fun isBusiness(pkg: String) =
        pkg.contains("w4b", true) || pkg.contains("business", true)

    private fun storageRoots(): List<File> {
        val out = LinkedHashMap<String, File>()
        val primary = Environment.getExternalStorageDirectory()
        out[primary.absolutePath] = primary
        File("/storage").listFiles()?.forEach { v ->
            if (v.name == "emulated" || v.name == "self" || !v.isDirectory || !v.canRead()) return@forEach
            if (!out.containsKey(v.absolutePath)) out[v.absolutePath] = v
        }
        return out.values.toList()
    }

    private fun statusDirsUnder(dir: File, depth: Int): List<File> {
        if (depth > 2) return emptyList()
        val out = ArrayList<File>()
        for (child in dir.listFiles().orEmpty()) {
            if (!child.isDirectory) continue
            if (child.name.equals(".Statuses", true) || child.name.equals("Statuses", true))
                out.add(child)
            else out.addAll(statusDirsUnder(child, depth + 1))
        }
        return out
    }

    private fun statusCandidates(): List<StatusSource> {
        val seen = LinkedHashMap<String, StatusSource>()
        fun add(app: String, dir: File) {
            if (!seen.containsKey(dir.absolutePath)) seen[dir.absolutePath] = StatusSource(app, dir)
        }
        for (root in storageRoots()) {
            File(root, "Android/media").listFiles()?.forEach { pkg ->
                pkg.listFiles()?.forEach { app ->
                    for (dir in statusDirsUnder(app, 0))
                        add(if (isBusiness(pkg.name)) "business" else "whatsapp", dir)
                }
            }
            add("whatsapp", File(root, "Android/media/com.whatsapp/WhatsApp/Media/.Statuses"))
            add("business", File(root, "Android/media/com.whatsapp.w4b/WhatsApp Business/Media/.Statuses"))
            add("whatsapp", File(root, "WhatsApp/Media/.Statuses"))
            add("business", File(root, "WhatsApp Business/Media/.Statuses"))
        }
        return seen.values.toList()
    }

    private fun statusDirs(): List<StatusSource> = statusCandidates().filter { it.dir.isDirectory }

    private fun statusFiles(dir: File): List<File> {
        val exts = setOf("jpg", "jpeg", "png", "webp", "mp4")
        return dir.listFiles()?.filter { it.isFile && it.extension.lowercase() in exts }.orEmpty()
    }

    private fun mediaRoots(): List<File> {
        val out = LinkedHashMap<String, File>()
        fun add(dir: File) {
            if (dir.isDirectory && !out.containsKey(dir.absolutePath)) out[dir.absolutePath] = dir
        }
        for (root in storageRoots()) {
            File(root, "Android/media").listFiles()?.forEach { pkg ->
                pkg.listFiles()?.forEach { app -> add(File(app, "Media")) }
            }
            add(File(root, "Android/media/com.whatsapp/WhatsApp/Media"))
            add(File(root, "Android/media/com.whatsapp.w4b/WhatsApp Business/Media"))
            add(File(root, "WhatsApp/Media"))
            add(File(root, "WhatsApp Business/Media"))
        }
        return out.values.toList()
    }

    @Suppress("DEPRECATION")
    private fun watchDir(dir: File, statusesOnly: Boolean) {
        val mask = FileObserver.CREATE or FileObserver.MOVED_TO or FileObserver.CLOSE_WRITE or
            FileObserver.DELETE or FileObserver.MOVED_FROM
        val observer = object : FileObserver(dir.absolutePath, mask) {
            override fun onEvent(event: Int, path: String?) {
                if (statusesOnly && (path == null || !path.contains("statuses", true))) return
                notifyStatuses()
            }
        }
        try {
            observer.startWatching()
            watchers.add(observer)
        } catch (_: Throwable) {
        }
    }

    private fun notifyStatuses() {
        val now = System.currentTimeMillis()
        if (now - lastNotify < 700) return
        lastNotify = now
        runOnUiThread { media?.invokeMethod("statusesChanged", null) }
    }

    private fun startStatusWatch() {
        stopStatusWatch()
        for (s in statusDirs()) watchDir(s.dir, false)
        for (m in mediaRoots()) watchDir(m, true)
    }

    private fun stopStatusWatch() {
        for (w in watchers) {
            try {
                w.stopWatching()
            } catch (_: Throwable) {
            }
        }
        watchers.clear()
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

    private val thumbs = LinkedHashMap<String, String>()

    private fun thumbFor(f: File, video: Boolean): String? {
        val key = f.absolutePath + "@" + f.lastModified() + "@" + f.length()
        synchronized(thumbs) { thumbs[key]?.let { return it } }
        val data = thumbOf(f, video) ?: return null
        synchronized(thumbs) {
            thumbs[key] = data
            val it = thumbs.keys.iterator()
            while (thumbs.size > 120 && it.hasNext()) {
                it.next()
                it.remove()
            }
        }
        return data
    }

    private fun collectStatuses(): List<Map<String, Any?>> {
        val found = ArrayList<Triple<File, Boolean, Map<String, Any?>>>()
        for (source in statusDirs()) {
            for (f in statusFiles(source.dir)) {
                val video = f.extension.lowercase() == "mp4"
                found.add(
                    Triple(
                        f,
                        video,
                        mapOf(
                            "path" to f.absolutePath,
                            "name" to f.name,
                            "kind" to if (video) "video" else "image",
                            "size" to f.length(),
                            "time" to f.lastModified(),
                            "app" to source.app,
                        ),
                    ),
                )
            }
        }
        found.sortByDescending { it.third["time"] as Long }
        val page = if (found.size > 80) found.subList(0, 80) else found
        return page.mapIndexed { i, entry ->
            if (i < 40) entry.third + ("thumb" to thumbFor(entry.first, entry.second))
            else entry.third + ("thumb" to null)
        }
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
                val counts = LinkedHashMap<String, Int>()
                for (source in statusDirs()) {
                    counts[source.app] = (counts[source.app] ?: 0) + statusFiles(source.dir).size
                }
                val primary = Environment.getExternalStorageDirectory().absolutePath
                val dirs = statusCandidates()
                    .filter { it.dir.isDirectory || it.dir.absolutePath.startsWith(primary) }
                    .map { source ->
                        val exists = source.dir.isDirectory
                        val files = if (exists) statusFiles(source.dir) else emptyList()
                        mapOf(
                            "app" to source.app,
                            "path" to source.dir.absolutePath,
                            "exists" to exists,
                            "readable" to (exists && source.dir.canRead()),
                            "count" to files.size,
                        )
                    }
                val files = statusDirs().flatMap { statusFiles(it.dir) }
                val payload = mapOf(
                    "access" to hasStorageAccess(),
                    "total" to files.size,
                    "newest" to (files.maxOfOrNull { it.lastModified() } ?: 0L),
                    "sdk" to Build.VERSION.SDK_INT,
                    "mode" to accessMode(),
                    "sources" to counts.map { mapOf("app" to it.key, "count" to it.value) },
                    "dirs" to dirs,
                    "watching" to watchers.isNotEmpty(),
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
        const val REQUEST_NOTIFY = 43
    }
}
