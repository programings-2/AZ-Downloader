package com.azstudio.az_downloader_pro

import android.Manifest
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ContentUris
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
import android.provider.DocumentsContract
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
                "statusPick" -> pickStatusFolder(result)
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

    private var treeResult: MethodChannel.Result? = null

    private fun statusTree(): Uri? = try {
        prefs.getString("statusTree", null)?.let { Uri.parse(it) }
    } catch (e: Exception) {
        null
    }

    private fun pickStatusFolder(result: MethodChannel.Result) {
        if (treeResult != null) {
            result.error("busy", "a folder picker is open", null)
            return
        }
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
            addFlags(
                Intent.FLAG_GRANT_READ_URI_PERMISSION or
                    Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION or
                    Intent.FLAG_GRANT_PREFIX_URI_PERMISSION,
            )
        }
        treeResult = result
        try {
            startActivityForResult(intent, REQUEST_TREE)
        } catch (e: Exception) {
            treeResult = null
            result.error("unsupported", "no folder picker", null)
        }
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != REQUEST_TREE) return
        val result = treeResult ?: return
        treeResult = null
        val uri = data?.data
        if (resultCode != RESULT_OK || uri == null) {
            result.success(null)
            return
        }
        try {
            contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
        } catch (_: Exception) {
        }
        prefs.edit().putString("statusTree", uri.toString()).apply()
        notifyStatuses()
        result.success(uri.toString())
    }

    private class TreeDoc(val id: String, val name: String, val dir: Boolean)

    private fun treeChildren(tree: Uri, dirId: String): List<TreeDoc> {
        val out = ArrayList<TreeDoc>()
        try {
            val children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, dirId)
            val cols = arrayOf(
                DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                DocumentsContract.Document.COLUMN_MIME_TYPE,
            )
            contentResolver.query(children, cols, null, null, null)?.use { c ->
                while (c.moveToNext()) {
                    val id = c.getString(0) ?: continue
                    val name = c.getString(1) ?: continue
                    val mime = c.getString(2) ?: ""
                    out.add(TreeDoc(id, name, mime == DocumentsContract.Document.MIME_TYPE_DIR))
                }
            }
        } catch (_: Exception) {
        }
        return out
    }

    private fun isMediaName(name: String) =
        name.substringAfterLast('.', "").lowercase() in setOf("jpg", "jpeg", "png", "webp", "mp4")

    // The picker can start anywhere from the storage root to the statuses folder itself.
    private fun findStatusDirs(tree: Uri, id: String, depth: Int, budget: IntArray): List<String> {
        if (depth > 6 || budget[0] <= 0) return emptyList()
        val out = ArrayList<String>()
        for (doc in treeChildren(tree, id)) {
            if (!doc.dir || budget[0] <= 0) continue
            budget[0] -= 1
            if (doc.name.equals(".Statuses", true) || doc.name.equals("Statuses", true)) {
                out.add(doc.id)
                continue
            }
            if (doc.name.equals("data", true) || doc.name.equals("obb", true)) continue
            out.addAll(findStatusDirs(tree, doc.id, depth + 1, budget))
        }
        return out
    }

    private fun treeDirs(tree: Uri): List<String> {
        val root = try {
            DocumentsContract.getTreeDocumentId(tree)
        } catch (e: Exception) {
            return emptyList()
        }
        val found = findStatusDirs(tree, root, 0, intArrayOf(300))
        if (found.isNotEmpty()) return found
        val kids = treeChildren(tree, root)
        return if (kids.any { !it.dir && isMediaName(it.name) }) listOf(root) else emptyList()
    }

    private class TreeFile(val uri: Uri, val name: String, val size: Long, val time: Long, val video: Boolean)

    private fun treeFiles(tree: Uri, dirId: String): List<TreeFile> {
        val out = ArrayList<TreeFile>()
        for (doc in treeChildren(tree, dirId)) {
            if (doc.dir || !isMediaName(doc.name)) continue
            var size = 0L
            var time = 0L
            try {
                val cols = arrayOf(
                    DocumentsContract.Document.COLUMN_SIZE,
                    DocumentsContract.Document.COLUMN_LAST_MODIFIED,
                )
                contentResolver.query(DocumentsContract.buildDocumentUriUsingTree(tree, doc.id), cols, null, null, null)
                    ?.use { c -> if (c.moveToFirst()) { size = c.getLong(0); time = c.getLong(1) } }
            } catch (_: Exception) {
            }
            out.add(
                TreeFile(
                    DocumentsContract.buildDocumentUriUsingTree(tree, doc.id),
                    doc.name,
                    size,
                    time,
                    doc.name.substringAfterLast('.').lowercase() == "mp4",
                ),
            )
        }
        return out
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

    private fun encodeThumb(bmp: Bitmap?): String? {
        if (bmp == null) return null
        return try {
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
        } catch (e: Exception) {
            null
        }
    }

    private val thumbs = LinkedHashMap<String, String>()

    private fun cached(key: String, make: () -> String?): String? {
        synchronized(thumbs) { thumbs[key]?.let { return it } }
        val data = make() ?: return null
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

    private fun thumbOf(f: File, video: Boolean): String? = encodeThumb(
        try {
            if (video) {
                val mmr = MediaMetadataRetriever()
                mmr.setDataSource(f.absolutePath)
                mmr.getFrameAtTime(0)
            } else {
                BitmapFactory.decodeFile(f.absolutePath, BitmapFactory.Options().apply { inSampleSize = 4 })
            }
        } catch (e: Exception) {
            null
        },
    )

    private fun thumbOfUri(uri: Uri, video: Boolean): String? = encodeThumb(
        try {
            if (video) {
                val mmr = MediaMetadataRetriever()
                mmr.setDataSource(this, uri)
                mmr.getFrameAtTime(0)
            } else {
                contentResolver.openInputStream(uri)?.use {
                    BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = 4 })
                }
            }
        } catch (e: Exception) {
            null
        },
    )

    private fun thumbFor(f: File, video: Boolean): String? =
        cached(f.absolutePath + "@" + f.lastModified() + "@" + f.length()) { thumbOf(f, video) }

    private fun thumbForUri(uri: Uri, time: Long, video: Boolean): String? =
        cached(uri.toString() + "@" + time) { thumbOfUri(uri, video) }

    private class Row(
        val file: File?,
        val uri: Uri?,
        val video: Boolean,
        val map: Map<String, Any?>,
    )

    private fun rows(): List<Row> {
        val out = ArrayList<Row>()
        for (source in statusDirs()) {
            for (f in statusFiles(source.dir)) {
                val video = f.extension.lowercase() == "mp4"
                out.add(
                    Row(
                        f,
                        null,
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
        val tree = statusTree()
        if (tree != null) {
            for (dirId in treeDirs(tree)) {
                for (f in treeFiles(tree, dirId)) {
                    out.add(
                        Row(
                            null,
                            f.uri,
                            f.video,
                            mapOf(
                                "path" to f.uri.toString(),
                                "name" to f.name,
                                "kind" to if (f.video) "video" else "image",
                                "size" to f.size,
                                "time" to f.time,
                                "app" to "manual",
                            ),
                        ),
                    )
                }
            }
        }
        val seen = out.mapTo(HashSet()) { it.map["name"] as String }
        for (item in mediaStoreStatuses()) {
            if (item.name in seen) continue
            out.add(
                Row(
                    null,
                    item.uri,
                    item.name.substringAfterLast('.').lowercase() == "mp4",
                    mapOf(
                        "path" to item.uri.toString(),
                        "name" to item.name,
                        "kind" to if (item.name.substringAfterLast('.').lowercase() == "mp4") "video" else "image",
                        "size" to item.size,
                        "time" to item.time,
                        "app" to "media",
                    ),
                ),
            )
        }
        return out.sortedByDescending { it.map["time"] as Long }
    }

    private class MediaRow(val uri: Uri, val name: String, val size: Long, val time: Long)

    // Last resort: MediaStore sometimes indexes a status the filesystem refuses to list.
    private fun mediaStoreStatuses(): List<MediaRow> {
        val out = ArrayList<MediaRow>()
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return out
        val collections = listOf(
            MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL),
            MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL),
        )
        for (collection in collections) {
            try {
                val cols = arrayOf(
                    MediaStore.MediaColumns._ID,
                    MediaStore.MediaColumns.DISPLAY_NAME,
                    MediaStore.MediaColumns.SIZE,
                    MediaStore.MediaColumns.DATE_MODIFIED,
                )
                contentResolver.query(
                    collection,
                    cols,
                    MediaStore.MediaColumns.RELATIVE_PATH + " LIKE ?",
                    arrayOf("%.Statuses%"),
                    MediaStore.MediaColumns.DATE_MODIFIED + " DESC",
                )?.use { c ->
                    while (c.moveToNext() && out.size < 80) {
                        val name = c.getString(1) ?: continue
                        if (!isMediaName(name)) continue
                        out.add(
                            MediaRow(
                                ContentUris.withAppendedId(collection, c.getLong(0)),
                                name,
                                c.getLong(2),
                                c.getLong(3) * 1000,
                            ),
                        )
                    }
                }
            } catch (_: Exception) {
            }
        }
        return out
    }

    private fun collectStatuses(): List<Map<String, Any?>> {
        val all = rows()
        val page = if (all.size > 80) all.subList(0, 80) else all
        return page.mapIndexed { i, row ->
            val thumb = when {
                i >= 40 -> null
                row.file != null -> thumbFor(row.file, row.video)
                else -> thumbForUri(row.uri!!, row.map["time"] as Long, row.video)
            }
            row.map + ("thumb" to thumb)
        }
    }

    private fun statuses(result: MethodChannel.Result) {
        if (!hasStorageAccess() && statusTree() == null) {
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
                        // A scoped-storage device reports the folder but refuses to list it.
                        val listed = if (exists) source.dir.listFiles() else null
                        mapOf(
                            "app" to source.app,
                            "path" to source.dir.absolutePath,
                            "exists" to exists,
                            "readable" to (listed != null),
                            "count" to (listed?.count { it.isFile } ?: 0),
                        )
                    }
                    .toMutableList()
                val tree = statusTree()
                val manual = if (tree != null) treeDirs(tree).flatMap { treeFiles(tree, it) } else emptyList()
                if (tree != null) {
                    counts["manual"] = manual.size
                    dirs.add(
                        mapOf(
                            "app" to "manual",
                            "path" to tree.toString(),
                            "exists" to true,
                            "readable" to true,
                            "count" to manual.size,
                        ),
                    )
                }
                val files = statusDirs().flatMap { statusFiles(it.dir) }
                val total = files.size + manual.size
                val newest = (files.maxOfOrNull { it.lastModified() } ?: 0L)
                    .coerceAtLeast(manual.maxOfOrNull { it.time } ?: 0L)
                val payload = mapOf(
                    "access" to hasStorageAccess(),
                    "total" to total,
                    "newest" to newest,
                    "sdk" to Build.VERSION.SDK_INT,
                    "mode" to accessMode(),
                    "tree" to (tree != null),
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
        val mime = if (kind == "video") "video/mp4" else "image/jpeg"
        if (path.startsWith("content:")) {
            // SAF sources cannot be opened as files; stage a copy in cache first.
            val ext = name.substringAfterLast('.', if (kind == "video") "mp4" else "jpg")
            val temp = File(cacheDir, "az-status-${System.nanoTime()}.$ext")
            Thread {
                try {
                    contentResolver.openInputStream(Uri.parse(path))?.use { input ->
                        temp.outputStream().use { input.copyTo(it) }
                    } ?: throw IOException("open failed")
                    if (temp.length() == 0L) throw IOException("empty source")
                    deliver(temp.absolutePath, name, mime, kind, result) { temp.delete() }
                } catch (e: Exception) {
                    temp.delete()
                    runOnUiThread { result.error("storage", e.message ?: "copy failed", null) }
                }
            }.start()
            return
        }
        if (!hasStorageAccess()) {
            result.error("permission", "storage access needed", null)
            return
        }
        deliver(path, name, mime, kind, result)
    }

    override fun onNewIntent(intent: Intent) { super.onNewIntent(intent); setIntent(intent); receive(intent) }

    private companion object {
        const val REQUEST_STORAGE = 41
        const val REQUEST_READ = 42
        const val REQUEST_NOTIFY = 43
        const val REQUEST_TREE = 44
    }
}
