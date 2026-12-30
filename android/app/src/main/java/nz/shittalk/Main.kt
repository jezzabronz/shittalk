package nz.shittalk

import android.Manifest.permission.BLUETOOTH_CONNECT
import android.Manifest.permission.CAMERA
import android.Manifest.permission.POST_NOTIFICATIONS
import android.Manifest.permission.RECORD_AUDIO
import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.app.DownloadManager
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager.PERMISSION_GRANTED
import android.graphics.Color
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.provider.Settings
import android.util.Base64
import android.util.Log
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.inputmethod.EditorInfo
import android.webkit.*
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import android.window.OnBackInvokedDispatcher
import androidx.core.content.IntentCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLDecoder
import kotlin.concurrent.thread

/** The one window: Sh!ttalk itself in a web view, and whatever only the phone can do around it. */
class Main : Activity() {
    private lateinit var store: Store
    private lateinit var frame: FrameLayout
    private var web: WebView? = null
    private var page: JavaScriptReplyProxy? = null       // how we talk to the page
    private var ready = false                            // signed in and drawn
    private val waiting = ArrayList<JSONObject>()        // what to tell the page once it is
    private val shared = HashMap<String, Files.Shared>()
    private var choosing: ValueCallback<Array<Uri>>? = null; private var many = false; private var photo: Uri? = null
    private val asking = HashMap<Int, (Boolean) -> Unit>(); private var askNo = 100
    private var full: View? = null; private var fullDone: WebChromeClient.CustomViewCallback? = null
    private val saving = HashMap<Int, Files.Saving>()
    private var callSince = 0L; private var front = false; private var calling: JSONObject? = null

    override fun onCreate(kept: Bundle?) {
        super.onCreate(kept); store = Store(this); now = this; Notes.channels(this); thread { Files.tidy(applicationContext) }
        WindowCompat.setDecorFitsSystemWindows(window, false)
        if (Build.VERSION.SDK_INT < 35) @Suppress("DEPRECATION") { window.statusBarColor = Color.TRANSPARENT; window.navigationBarColor = Color.TRANSPARENT }
        frame = FrameLayout(this).apply { setBackgroundColor(getColor(R.color.back)) }; setContentView(frame); bars(resources.configuration.uiMode and 0x30 != 0x20)
        ViewCompat.setOnApplyWindowInsetsListener(frame) { v, all ->
            val i = all.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
            if (full == null) v.setPadding(i.left, i.top, i.right, i.bottom) else v.setPadding(0, 0, 0, 0); WindowInsetsCompat.CONSUMED
        }
        if (Build.VERSION.SDK_INT >= 33) onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT) { back() }
        if (store.here.isEmpty()) setup() else show(store.here + "/")
        if (kept == null) arrived(intent)
    }
    override fun onNewIntent(i: Intent) { super.onNewIntent(i); intent = i; arrived(i) }
    override fun onResume() { super.onResume(); front = true; looking = ready; calling?.let(::call) }   // the microphone may have been allowed just now
    override fun onPause() { front = false; looking = false; CookieManager.getInstance().flush(); super.onPause() }
    override fun onDestroy() { if (now === this) now = null; looking = false; CallService.stop(this); web?.destroy(); super.onDestroy() }

    private fun bars(light: Boolean) = WindowCompat.getInsetsController(window, frame).run { isAppearanceLightStatusBars = light; isAppearanceLightNavigationBars = light }
    private fun toast(text: String) = Toast.makeText(this, text, Toast.LENGTH_LONG).show()
    private fun dp(n: Int) = (n * resources.displayMetrics.density).toInt()

    // ---------- The first time ----------
    private fun setup(problem: String = "") {
        web?.let { frame.removeView(it); it.destroy() }; web = null; page = null; ready = false; looking = false; frame.removeAllViews(); frame.setBackgroundColor(getColor(R.color.back))
        val bad = TextView(this).apply { text = problem; setTextColor(0xFFD8452E.toInt()); textSize = 15f }
        val box = EditText(this).apply { hint = "chat.example.com"; setSingleLine(); inputType = EditorInfo.TYPE_CLASS_TEXT or EditorInfo.TYPE_TEXT_VARIATION_URI; imeOptions = EditorInfo.IME_ACTION_GO; setText(store.here.removePrefix("https://")); contentDescription = "Address or invite link"; id = R.id.address }
        val go = Button(this).apply { text = "Connect"; isAllCaps = false; textSize = 17f; setTextColor(getColor(R.color.onzing)); backgroundTintList = android.content.res.ColorStateList.valueOf(getColor(R.color.zing)); id = R.id.connect }
        fun connect() {
            go.isEnabled = false; bad.text = ""
            find(box.text.toString()) { url, why -> go.isEnabled = true; if (url == null) bad.text = why else { val base = Store.origin(url); store.servers = listOf(base); store.here = base; show(url) } }
        }
        go.setOnClickListener { connect() }; box.setOnEditorActionListener { _, _, _ -> connect(); true }
        frame.addView(ScrollView(this).apply {
            isFillViewport = true
            addView(LinearLayout(context).apply {
                orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER_VERTICAL; setPadding(dp(28), dp(28), dp(28), dp(28))
                addView(ImageView(context).apply { setImageResource(R.mipmap.icon) }, LinearLayout.LayoutParams(dp(92), dp(92)))
                addView(TextView(context).apply { text = "Welcome to Sh!ttalk"; textSize = 28f; setTextColor(getColor(R.color.ink)); typeface = android.graphics.Typeface.DEFAULT_BOLD; setPadding(0, dp(18), 0, dp(8)) })
                addView(TextView(context).apply { text = "Paste your invite link, or type the address of your server."; textSize = 17f; setTextColor(getColor(R.color.dim)); setPadding(0, 0, 0, dp(18)) })
                addView(box, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT)); addView(bad); addView(go, LinearLayout.LayoutParams(MATCH_PARENT, dp(56)).apply { topMargin = dp(14) })
            })
        }, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
    }
    /** Makes an address of what somebody typed, and looks whether there is a Sh!ttalk there. */
    private fun find(typed: String, done: (String?, String) -> Unit) {
        val t = typed.trim(); val url = if (Regex("^https?://", RegexOption.IGNORE_CASE).containsMatchIn(t)) t else "https://$t"; val base = Store.origin(url)
        if (t.isEmpty() || base.isEmpty()) return done(null, if (url.startsWith("http://", true)) "The address has to start with https" else "That doesn't look like an address")
        thread {
            val ok = runCatching { store.api("GET", "/health", null, base).optBoolean("ok") }
            val join = Regex("#join=[\\w-]+").find(url)?.value.orEmpty()
            runOnUiThread { if (ok.getOrDefault(false)) done("$base/$join", "") else done(null, if (ok.isSuccess || ok.exceptionOrNull() is Store.Refused) "There is no Sh!ttalk at that address" else "Can't reach that address. Check it, and your internet.") }
        }
    }

    // ---------- The page ----------
    @SuppressLint("SetJavaScriptEnabled", "RequiresFeature")
    private fun show(url: String) {
        frame.removeAllViews(); web?.destroy(); ready = false; page = null
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return setup("Update \"Android System WebView\" in the Play Store first. This one is too old.")
        val w = WebView(this); web = w; frame.addView(w, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT)); w.setBackgroundColor(Color.TRANSPARENT)
        w.settings.run { javaScriptEnabled = true; domStorageEnabled = true; mediaPlaybackRequiresUserGesture = false; allowFileAccess = false; allowContentAccess = true; setGeolocationEnabled(false); mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW; userAgentString += " ShittalkApp/" + BuildConfig.VERSION_NAME }
        w.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false)   // a call goes on when something else is on the screen
        CookieManager.getInstance().setAcceptThirdPartyCookies(w, false); WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG || BuildConfig.INSPECT)
        w.webViewClient = Client(); w.webChromeClient = Chrome(); w.setDownloadListener { u, _, disposition, type, _ -> download(u, disposition, type) }
        w.isHapticFeedbackEnabled = true; listen(w); w.loadUrl(url)
    }
    @SuppressLint("RequiresFeature")
    private fun listen(w: WebView) {
        runCatching { WebViewCompat.removeWebMessageListener(w, "phoneApp") }
        WebViewCompat.addWebMessageListener(w, "phoneApp", store.servers.toSet()) { _, m, from, main, reply -> if (main && store.ours(from.toString())) { page = reply; runCatching { heard(JSONObject(m.data ?: "{}")) }.onFailure { Log.w("shittalk", "bad message", it) } } }
    }
    @SuppressLint("RequiresFeature") private fun say(m: JSONObject) { page?.let { p -> runCatching { p.postMessage(m.toString()) } } }
    /** Tells the page now, or once it is ready. */
    private fun later(m: JSONObject) { if (ready) say(m) else waiting.add(m) }

    private fun heard(m: JSONObject) {
        when (m.getString("t")) {
            "ready" -> { ready = true; looking = front; waiting.forEach(::say); waiting.clear() }
            "gate" -> { ready = false; looking = false; Notes.gone(this) }
            "look" -> { runCatching { frame.setBackgroundColor(Color.parseColor(m.getString("color"))) }; bars(!m.getBoolean("dark")) }
            "servers" -> { val a = m.getJSONArray("urls"); store.servers = (listOf(store.here) + (0 until minOf(a.length(), 12)).map { Store.origin(a.getString(it)) }).filter { it.isNotEmpty() } }
            "seen" -> Notes.gone(this, m.getInt("channel"))
            "push" -> notifications(m.getString("key"), m.optBoolean("ask"))
            "unpush" -> Push.off(applicationContext) { runOnUiThread { say(JSONObject().put("t", "unpushed")) } }
            "bells" -> startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, packageName))
            "call" -> call(m)
            "sound" -> soundTo()
            "home" -> moveTaskToBack(true)
            "change" -> setup()
            "save" -> save(m)
        }
    }

    private fun notifications(key: String, ask: Boolean) {
        val go = { ok: Boolean -> if (ok) Push.on(applicationContext, key) else pushed(false, "BLOCKED") }
        if (Build.VERSION.SDK_INT < 33 || checkSelfPermission(POST_NOTIFICATIONS) == PERMISSION_GRANTED) return go(getSystemService(android.app.NotificationManager::class.java).areNotificationsEnabled())
        if (store.asked && !ask) return go(false)
        store.asked = true; permit(arrayOf(POST_NOTIFICATIONS)) { go(checkSelfPermission(POST_NOTIFICATIONS) == PERMISSION_GRANTED) }
    }
    private fun permit(what: Array<String>, then: (Boolean) -> Unit) { val need = what.filter { checkSelfPermission(it) != PERMISSION_GRANTED }; if (need.isEmpty()) return then(true); val n = askNo++; asking[n] = then; requestPermissions(need.toTypedArray(), n) }
    override fun onRequestPermissionsResult(code: Int, what: Array<String>, said: IntArray) { asking.remove(code)?.invoke(said.isNotEmpty() && said.all { it == PERMISSION_GRANTED }) }

    // ---------- Calls ----------
    private fun call(m: JSONObject) {
        calling = m.takeIf { it.getBoolean("on") }
        if (calling == null) { callSince = 0; CallService.stop(this); volumeControlStream = AudioManager.USE_DEFAULT_STREAM_TYPE; if (Build.VERSION.SDK_INT >= 31) getSystemService(AudioManager::class.java).clearCommunicationDevice(); return }
        if (callSince == 0L) callSince = System.currentTimeMillis(); volumeControlStream = AudioManager.STREAM_VOICE_CALL
        CallService.update(this, m.optString("name"), m.optInt("channel"), m.optBoolean("muted"), m.optBoolean("video"), callSince)
    }
    /** Loudspeaker, earpiece, or whatever is plugged in or paired. */
    private fun soundTo() {
        if (Build.VERSION.SDK_INT < 31) {
            @Suppress("DEPRECATION") getSystemService(AudioManager::class.java).let { am -> AlertDialog.Builder(this).setTitle("Play the call on").setItems(arrayOf("Loudspeaker", "Earpiece or headset")) { _, i -> am.isSpeakerphoneOn = i == 0 }.show() }; return
        }
        permit(arrayOf(BLUETOOTH_CONNECT)) {
            val am = getSystemService(AudioManager::class.java); val all = am.availableCommunicationDevices; val now = am.communicationDevice?.id
            val name = { d: AudioDeviceInfo -> when (d.type) { AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> "Loudspeaker"; AudioDeviceInfo.TYPE_BUILTIN_EARPIECE -> "Earpiece"; AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_WIRED_HEADPHONES, AudioDeviceInfo.TYPE_USB_HEADSET -> "Headset"; else -> d.productName.toString() } }
            AlertDialog.Builder(this).setTitle("Play the call on").setSingleChoiceItems(all.map(name).toTypedArray(), all.indexOfFirst { it.id == now }) { d, i -> if (!am.setCommunicationDevice(all[i])) toast("That didn't work"); d.dismiss() }.show()
        }
    }

    // ---------- Pictures and files in ----------
    private fun choose(types: List<String>) {
        val pictures = types.isNotEmpty() && types.all { it.startsWith("image/") || it.startsWith("video/") }
        if (!pictures && types.isNotEmpty()) return files(if (types.all { it.startsWith("audio/") || it.startsWith(".") }) "audio/*" else "*/*")
        val items = if (pictures) listOf("Gallery" to { gallery(true) }, "Take a photo" to { shoot(false) }) else listOf("Photos and videos" to { gallery(false) }, "Take a photo" to { shoot(false) }, "Record a video" to { shoot(true) }, "Files" to { files("*/*") })
        AlertDialog.Builder(this).setTitle(if (pictures) "Choose a picture" else "Add to your message").setItems(items.map { it.first }.toTypedArray()) { _, i -> items[i].second() }.setOnCancelListener { chosen(emptyList()) }.show()
    }
    private fun chosen(all: List<Uri>) { val go = choosing ?: return; choosing = null; if (all.isEmpty()) return go.onReceiveValue(null); thread { val out = all.map { Files.plain(applicationContext, it) }.toTypedArray(); runOnUiThread { go.onReceiveValue(out) } } }
    private fun launch(i: Intent, code: Int, sorry: String) { try { @Suppress("DEPRECATION") startActivityForResult(i, code) } catch (_: ActivityNotFoundException) { chosen(emptyList()); toast(sorry) } }
    private fun gallery(onlyPictures: Boolean) {
        val i = if (Build.VERSION.SDK_INT >= 33) Intent(MediaStore.ACTION_PICK_IMAGES).apply { if (onlyPictures) type = "image/*"; if (many) putExtra(MediaStore.EXTRA_PICK_IMAGES_MAX, minOf(10, MediaStore.getPickImagesMaxLimit())) }
        else Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType(if (onlyPictures) "image/*" else "*/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE, many).apply { if (!onlyPictures) putExtra(Intent.EXTRA_MIME_TYPES, arrayOf("image/*", "video/*")) }
        launch(i, PICK, "There is no gallery on this phone")
    }
    private fun files(type: String) = launch(Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(type).putExtra(Intent.EXTRA_ALLOW_MULTIPLE, many), PICK, "There is nothing here to choose files with")
    private fun shoot(video: Boolean) = permit(arrayOf(CAMERA)) { ok ->
        if (!ok) { chosen(emptyList()); toast("Allow the camera in the phone's settings first"); return@permit }
        val to = Files.uri(this, Files.out(this, (if (video) "Video " else "Photo ") + java.text.SimpleDateFormat("yyyy-MM-dd HH.mm.ss", java.util.Locale.ROOT).format(java.util.Date()) + if (video) ".mp4" else ".jpg")); photo = to
        launch(Intent(if (video) MediaStore.ACTION_VIDEO_CAPTURE else MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, to).addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION), SHOOT, "There is no camera app on this phone")
    }
    @Deprecated("Deprecated in Java") override fun onActivityResult(code: Int, result: Int, data: Intent?) {
        if (result != RESULT_OK) return chosen(emptyList())
        if (code == SHOOT) chosen(listOfNotNull(photo)) else if (code == PICK) chosen(data?.clipData?.let { c -> (0 until c.itemCount).mapNotNull { c.getItemAt(it).uri } } ?: listOfNotNull(data?.data))
    }

    /** Opened from a notification, or something shared from another app. */
    private fun arrived(i: Intent) {
        if (i.action == "open" && i.getStringExtra("own") == store.secret) { val id = i.getIntExtra("channel", 0); Notes.gone(this, id); if (id > 0) later(JSONObject().put("t", if (i.getBooleanExtra("answer", false)) "answer" else "open").put("channel", id)) }
        else if (i.action == Intent.ACTION_SEND || i.action == Intent.ACTION_SEND_MULTIPLE) {
            val from = (if (i.action == Intent.ACTION_SEND) listOfNotNull(IntentCompat.getParcelableExtra(i, Intent.EXTRA_STREAM, Uri::class.java)) else IntentCompat.getParcelableArrayListExtra(i, Intent.EXTRA_STREAM, Uri::class.java).orEmpty())
                .filter { it.scheme == "content" && it.authority != "$packageName.files" }.take(10)   // never one of our own files, whoever asks
            val text = i.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()?.take(4000).orEmpty(); if (from.isEmpty() && text.isEmpty()) return
            if (store.here.isEmpty()) return toast("Connect to your server first, then share it again")
            thread {
                val list = JSONArray(); from.forEachIndexed { n, uri -> runCatching { Files.take(applicationContext, uri, n) }.onSuccess { val key = "/_phone/" + java.util.UUID.randomUUID(); synchronized(shared) { shared[key] = it }; list.put(JSONObject().put("url", key).put("name", it.name).put("type", it.type)) }.onFailure { Log.w("shittalk", "could not take a shared file", it) } }
                runOnUiThread { if (list.length() < from.size) toast("Couldn't read everything that was shared"); if (list.length() > 0 || text.isNotEmpty()) later(JSONObject().put("t", "share").put("files", list).put("text", text)) }
            }
        }
        i.action = null
    }

    // ---------- Files out ----------
    private fun download(url: String, disposition: String?, type: String?) {
        if (!store.ours(url)) return outside(Uri.parse(url))
        val name = Regex("filename\\*=UTF-8''([^;]+)", RegexOption.IGNORE_CASE).find(disposition.orEmpty())?.let { runCatching { URLDecoder.decode(it.groupValues[1].replace("+", "%2B"), "UTF-8") }.getOrNull() } ?: URLUtil.guessFileName(url, disposition, type)
        runCatching {
            getSystemService(DownloadManager::class.java).enqueue(DownloadManager.Request(Uri.parse(url)).setTitle(Files.safe(name)).setMimeType(type).addRequestHeader("cookie", CookieManager.getInstance().getCookie(url).orEmpty())
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED).setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, Files.safe(name)))
        }.onSuccess { toast("Downloading $name") }.onFailure { toast("Couldn't download that") }
    }
    /** Something the page made itself, sent over in pieces. */
    private fun save(m: JSONObject) {
        val id = m.getInt("id")
        runCatching {
            if (m.has("name")) saving[id] = Files.Saving(this, m.getString("name"), m.optString("type", "application/octet-stream"))
            val s = saving[id] ?: return; m.optString("data").takeIf { it.isNotEmpty() }?.let { s.to.write(Base64.decode(it, Base64.DEFAULT)) }
            if (m.optBoolean("end")) { s.done(); saving.remove(id); toast("Saved in Downloads") }
        }.onFailure { saving.remove(id)?.drop(); toast("Couldn't save that") }
        say(JSONObject().put("t", "saved").put("id", id))
    }
    private fun outside(u: Uri) { if (u.scheme in listOf("https", "http", "mailto", "tel")) try { startActivity(Intent(Intent.ACTION_VIEW, u).addCategory(Intent.CATEGORY_BROWSABLE)) } catch (_: ActivityNotFoundException) { toast("Nothing on this phone opens that") } }

    // ---------- Going back ----------
    private fun back() { if (full != null) fullDone?.onCustomViewHidden() else if (ready && web != null) say(JSONObject().put("t", "back")) else moveTaskToBack(true) }
    @SuppressLint("GestureBackNavigation", "MissingSuperCall") @Deprecated("Deprecated in Java") override fun onBackPressed() = back()

    private inner class Client : WebViewClient() {
        override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest): Boolean {
            val u = r.url.toString(); if (!r.isForMainFrame) return false
            if (store.ours(u)) { if (Store.origin(u) != store.here) listen(v); return false }
            outside(r.url); return true
        }
        override fun onPageStarted(v: WebView, url: String?, icon: android.graphics.Bitmap?) { ready = false; page = null; CallService.stop(this@Main); callSince = 0; calling = null; Store.origin(url).let { if (it in store.servers) store.here = it } }
        override fun shouldInterceptRequest(v: WebView, r: WebResourceRequest): WebResourceResponse? {
            val path = r.url.path ?: return null; if (!path.startsWith("/_phone/") || !store.ours(r.url.toString())) return null
            val f = synchronized(shared) { shared.remove(path) } ?: return WebResourceResponse("text/plain", "utf-8", 404, "Not here", emptyMap(), "".byteInputStream())
            return WebResourceResponse(f.type, null, 200, "OK", mapOf("content-length" to f.file.length().toString(), "cache-control" to "no-store"), f.file.inputStream())
        }
        override fun onReceivedError(v: WebView, r: WebResourceRequest, e: WebResourceError) { if (r.isForMainFrame) v.post { if (web === v) setup("Can't reach ${Uri.parse(store.here).host}. It may be your internet, or the server may be off. Try again in a moment.") } }
        override fun onRenderProcessGone(v: WebView, d: RenderProcessGoneDetail): Boolean { CallService.stop(this@Main); if (web === v) Handler(Looper.getMainLooper()).post { show(store.here + "/") }; return true }
    }
    private inner class Chrome : WebChromeClient() {
        override fun onPermissionRequest(r: PermissionRequest) {
            if (!store.ours(r.origin.toString())) return r.deny()
            val mic = PermissionRequest.RESOURCE_AUDIO_CAPTURE in r.resources; val cam = PermissionRequest.RESOURCE_VIDEO_CAPTURE in r.resources
            val need = buildList { if (mic) { add(RECORD_AUDIO); if (Build.VERSION.SDK_INT >= 31) add(BLUETOOTH_CONNECT) }; if (cam) add(CAMERA) }
            runOnUiThread { permit(need.toTypedArray()) {
                val may = r.resources.filter { when (it) { PermissionRequest.RESOURCE_AUDIO_CAPTURE -> checkSelfPermission(RECORD_AUDIO) == PERMISSION_GRANTED; PermissionRequest.RESOURCE_VIDEO_CAPTURE -> checkSelfPermission(CAMERA) == PERMISSION_GRANTED; PermissionRequest.RESOURCE_MIDI_SYSEX -> true; else -> false } }
                if (may.isEmpty()) { r.deny(); toast("Allow the ${if (mic) "microphone" else "camera"} in the phone's settings, under Apps, Sh!ttalk") } else r.grant(may.toTypedArray())
            } }
        }
        override fun onShowFileChooser(v: WebView, done: ValueCallback<Array<Uri>>, p: FileChooserParams): Boolean { choosing?.onReceiveValue(null); choosing = done; many = p.mode == FileChooserParams.MODE_OPEN_MULTIPLE; choose(p.acceptTypes.flatMap { it.split(',') }.map { it.trim() }.filter { it.isNotEmpty() }); return true }
        override fun onShowCustomView(v: View, done: CustomViewCallback) { fullDone = done; full = v; web?.visibility = View.INVISIBLE; frame.addView(v, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT)); frame.setBackgroundColor(Color.BLACK); WindowCompat.getInsetsController(window, frame).hide(WindowInsetsCompat.Type.systemBars()); frame.requestApplyInsets() }
        override fun onHideCustomView() { full?.let(frame::removeView); full = null; fullDone = null; web?.visibility = View.VISIBLE; WindowCompat.getInsetsController(window, frame).show(WindowInsetsCompat.Type.systemBars()); frame.requestApplyInsets() }
        override fun onConsoleMessage(m: ConsoleMessage): Boolean { if (BuildConfig.DEBUG) Log.d("shittalk-page", m.message()); return true }
    }

    companion object {
        private const val PICK = 1; private const val SHOOT = 2
        @SuppressLint("StaticFieldLeak") private var now: Main? = null
        /** Whether somebody has Sh!ttalk in front of them. */
        @Volatile var looking = false
        fun tell(m: JSONObject) { now?.let { a -> a.runOnUiThread { a.say(m) } } }
        fun pushed(on: Boolean, why: String = "") = tell(JSONObject().put("t", "pushed").put("on", on).put("why", why))
    }
}
