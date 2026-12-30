package nz.shittalk

import android.content.Context
import android.content.SharedPreferences
import android.net.Uri
import android.webkit.CookieManager
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/** The little this app remembers by itself: which servers there are, and where Google delivers our notifications. */
class Store(context: Context) {
    private val kept: SharedPreferences = context.getSharedPreferences("shittalk", Context.MODE_PRIVATE)
    private fun text(key: String) = kept.getString(key, "") ?: ""
    private fun keep(key: String, value: String) = kept.edit().putString(key, value).apply()
    /** The server somebody typed in, or the one the page moved to since. */
    var here: String get() = text("here"); set(v) = keep("here", v)
    var push: String get() = text("push"); set(v) = keep("push", v)      // as the server wants it
    var asked: Boolean get() = kept.getBoolean("asked", false); set(v) = kept.edit().putBoolean("asked", v).apply()
    /** Goes along in our own notifications, so that no other app can make this one answer a call. */
    val secret: String get() = text("secret").ifEmpty { java.util.UUID.randomUUID().toString().also { keep("secret", it) } }
    /** The address typed in, and the slaves it told us about. Only these get to use the phone. */
    var servers: List<String>
        get() = JSONArray(text("servers").ifEmpty { "[]" }).let { a -> (0 until a.length()).map(a::getString) }
        set(v) = keep("servers", JSONArray(v.distinct()).toString())
    fun ours(url: String?) = origin(url).let { it.isNotEmpty() && it in servers }

    class Refused(val code: Int, text: String) : Exception(text)
    /** Asks our server something, signed in as whoever is signed in on the page. Not for the main thread. */
    fun api(method: String, path: String, body: JSONObject? = null, base: String = here): JSONObject {
        val c = URL(base + path).openConnection() as HttpURLConnection
        try {
            c.requestMethod = method; c.connectTimeout = 8000; c.readTimeout = 8000; c.instanceFollowRedirects = false
            c.setRequestProperty("x-shittalk", "1"); CookieManager.getInstance().getCookie(base)?.let { c.setRequestProperty("cookie", it) }
            if (body != null) { c.doOutput = true; c.setRequestProperty("content-type", "application/json"); c.outputStream.use { it.write(body.toString().toByteArray()) } }
            val said = (if (c.responseCode < 400) c.inputStream else c.errorStream)?.use { it.readBytes().decodeToString() }.orEmpty()
            val json = runCatching { JSONObject(said) }.getOrDefault(JSONObject())
            if (c.responseCode != 200) throw Refused(c.responseCode, json.optString("error", "The server answered ${c.responseCode}"))
            return json
        } finally { c.disconnect() }
    }

    companion object {
        /** https://name:port and nothing else. Empty for anything we wouldn't talk to. */
        fun origin(url: String?): String {
            val u = Uri.parse(url ?: return ""); val host = u.host?.lowercase() ?: return ""
            if (u.scheme != "https" && !(u.scheme == "http" && host == "localhost") || u.userInfo != null) return ""
            return "${u.scheme}://$host" + if (u.port > 0) ":${u.port}" else ""
        }
    }
}
