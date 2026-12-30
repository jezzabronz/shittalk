package nz.shittalk

import android.content.ContentValues
import android.content.Context
import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.net.Uri
import android.os.Environment
import android.provider.MediaStore
import android.provider.OpenableColumns
import androidx.core.content.FileProvider
import java.io.File
import java.io.OutputStream

/** Pictures and other files on their way in and out. */
object Files {
    fun out(context: Context, name: String): File = File(context.cacheDir, "out/" + System.nanoTime()).apply { mkdirs() }.resolve(safe(name))
    fun uri(context: Context, file: File): Uri = FileProvider.getUriForFile(context, context.packageName + ".files", file)
    fun safe(name: String) = name.replace(Regex("[\\\\/:*?\"<>|\\p{Cntrl}]"), "").trim('.', ' ').takeLast(120).ifEmpty { "file" }
    /** Copies from earlier days that nobody needs any more. */
    fun tidy(context: Context) { for (dir in listOf("out", "shared")) File(context.cacheDir, dir).listFiles()?.filter { System.currentTimeMillis() - it.lastModified() > 86_400_000 }?.forEach { it.deleteRecursively() } }

    fun name(context: Context, uri: Uri): String = runCatching { context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) it.getString(0) else null } }.getOrNull() ?: uri.lastPathSegment ?: "file"
    fun type(context: Context, uri: Uri): String = context.contentResolver.getType(uri) ?: "application/octet-stream"
    private fun odd(type: String) = type == "image/heic" || type == "image/heif" || type == "image/avif"
    /** Some phones keep pictures in a form most computers can't show. Those become an ordinary JPEG. */
    fun plain(context: Context, uri: Uri): Uri {
        if (!odd(type(context, uri))) return uri
        return runCatching { val f = out(context, name(context, uri).substringBeforeLast('.') + ".jpg"); jpeg(context, uri, f); uri(context, f) }.getOrDefault(uri)
    }
    private fun jpeg(context: Context, uri: Uri, to: File) {
        val b = ImageDecoder.decodeBitmap(ImageDecoder.createSource(context.contentResolver, uri)) { d, i, _ -> d.allocator = ImageDecoder.ALLOCATOR_SOFTWARE; val most = maxOf(i.size.width, i.size.height); if (most > 6000) d.setTargetSampleSize(2) }
        to.outputStream().use { b.compress(Bitmap.CompressFormat.JPEG, 92, it) }
    }
    class Shared(val file: File, val name: String, val type: String)
    /** Something shared from another app: copied, because our right to read it ends when that app is gone. */
    fun take(context: Context, uri: Uri, n: Int): Shared {
        val dir = File(context.cacheDir, "shared/" + System.nanoTime()).apply { mkdirs() }; val type = type(context, uri); val name = safe(name(context, uri)); val f = File(dir, n.toString())
        if (odd(type)) runCatching { jpeg(context, uri, f) }.onSuccess { return Shared(f, name.substringBeforeLast('.') + ".jpg", "image/jpeg") }
        (context.contentResolver.openInputStream(uri) ?: error("empty")).use { i -> f.outputStream().use(i::copyTo) }
        return Shared(f, name, type)
    }
    /** A new file in the phone's Downloads. */
    class Saving(private val context: Context, name: String, type: String) {
        private val uri = context.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, ContentValues().apply { put(MediaStore.Downloads.DISPLAY_NAME, safe(name)); put(MediaStore.Downloads.MIME_TYPE, type); put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS); put(MediaStore.Downloads.IS_PENDING, 1) })!!
        val to: OutputStream = context.contentResolver.openOutputStream(uri)!!
        fun done() { to.close(); context.contentResolver.update(uri, ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }, null, null) }
        fun drop() { runCatching { to.close() }; context.contentResolver.delete(uri, null, null) }
    }
}
