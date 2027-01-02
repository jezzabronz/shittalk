package nz.shittalk

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.PendingIntent.FLAG_IMMUTABLE
import android.app.PendingIntent.FLAG_MUTABLE
import android.app.PendingIntent.FLAG_UPDATE_CURRENT
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.webkit.CookieManager
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationCompat.MessagingStyle
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import androidx.core.app.RemoteInput
import androidx.core.graphics.drawable.IconCompat
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import kotlin.concurrent.thread

/** What people see when the app isn't open: messages, which they can answer right there, and calls. */
object Notes {
    const val CALL = 1   // the call going on
    fun channels(context: Context) {
        val m = context.getSystemService(NotificationManager::class.java)
        m.createNotificationChannel(NotificationChannel("messages", "Messages", NotificationManager.IMPORTANCE_HIGH).apply { enableVibration(true); enableLights(true) })
        m.createNotificationChannel(NotificationChannel("rings", "Someone is calling", NotificationManager.IMPORTANCE_HIGH).apply {
            enableVibration(true); vibrationPattern = longArrayOf(0, 700, 500, 700, 500, 700)
            setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE), AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE).build())
        })
        m.createNotificationChannel(NotificationChannel("call", "The call you are in", NotificationManager.IMPORTANCE_LOW))
    }
    fun open(context: Context, channel: Int, answer: Boolean = false): PendingIntent = PendingIntent.getActivity(context, channel * 2 + if (answer) 1 else 0,
        Intent(context, Main::class.java).setAction("open").putExtra("channel", channel).putExtra("answer", answer).putExtra("own", Store(context).secret).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), FLAG_IMMUTABLE or FLAG_UPDATE_CURRENT)
    private fun act(context: Context, what: String, channel: Int, flag: Int = FLAG_IMMUTABLE, thread: Int = 0) = PendingIntent.getBroadcast(context, channel, Intent(context, Actions::class.java).setAction(what).putExtra("channel", channel).putExtra("thread", thread), flag or FLAG_UPDATE_CURRENT)
    private fun post(context: Context, tag: String, n: Notification) { try { NotificationManagerCompat.from(context).notify(tag, 0, n) } catch (_: SecurityException) { /* not allowed to */ } }

    fun show(context: Context, n: JSONObject) {
        channels(context); val id = n.optInt("channel"); val tag = n.optString("tag").ifEmpty { "c$id" }; val title = n.optString("title", "Sh!tTalk"); val body = n.optString("body")
        if (tag.startsWith("ring")) return ring(context, n, id, tag, title)
        val who = person(context, n.optString("from").ifEmpty { title }, n.optString("face"), n.optInt("hue"))
        val me = Person.Builder().setName("You").build()
        val before = NotificationManagerCompat.from(context).activeNotifications.find { it.tag == tag }?.notification
        val style = before?.let { MessagingStyle.extractMessagingStyleFromNotification(it) } ?: MessagingStyle(me)
        n.optString("room").takeIf { it.isNotEmpty() }?.let { style.setConversationTitle("#$it").setGroupConversation(true) }
        style.addMessage(body, n.optLong("at").takeIf { it > 0 } ?: System.currentTimeMillis(), who)
        post(context, tag, message(context, id, style, n.optInt("thread"), n.optJSONArray("suggest")?.let { a -> List(minOf(a.length(), 3)) { a.optString(it).take(40) }.filter(String::isNotEmpty) }.orEmpty()).setLargeIcon(who.icon?.let { it.toIcon(context) }).extend(NotificationCompat.WearableExtender()).build())
    }
    private fun message(context: Context, id: Int, style: MessagingStyle, thread: Int = 0, say: List<String> = emptyList()): NotificationCompat.Builder {
        val reply = NotificationCompat.Action.Builder(R.drawable.reply, "Reply", act(context, "reply", id, FLAG_MUTABLE, thread)).addRemoteInput(RemoteInput.Builder("text").setLabel("Message").apply { if (say.isNotEmpty()) setChoices(say.toTypedArray<CharSequence>()) }.build())
            .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_REPLY).setAllowGeneratedReplies(true).build()
        return NotificationCompat.Builder(context, "messages").setSmallIcon(R.drawable.badge).setColor(0xFF8AA300.toInt()).setStyle(style).setAutoCancel(true).setCategory(Notification.CATEGORY_MESSAGE)
            .setContentIntent(open(context, id)).addAction(reply).setPriority(NotificationCompat.PRIORITY_HIGH)
    }
    private fun ring(context: Context, n: JSONObject, id: Int, tag: String, title: String) {
        if (n.optLong("at") > 0 && System.currentTimeMillis() - n.getLong("at") > 60_000) return   // it rang while the phone was off
        val who = person(context, n.optString("from").ifEmpty { title }, n.optString("face"), n.optInt("hue"))
        val note = NotificationCompat.Builder(context, "rings").setSmallIcon(R.drawable.call).setColor(0xFF8AA300.toInt()).setContentTitle(title).setContentText("Tap to answer").setLargeIcon(who.icon?.toIcon(context))
            .setCategory(Notification.CATEGORY_CALL).setPriority(NotificationCompat.PRIORITY_MAX).setAutoCancel(true).setTimeoutAfter(30_000).setContentIntent(open(context, id, true))
            .addAction(0, "Not now", act(context, "ignore", id)).addAction(R.drawable.call, "Answer", open(context, id, true)).build()
        note.flags = note.flags or Notification.FLAG_INSISTENT; post(context, tag, note)
    }
    /** After answering from the notification: shows what was sent, or why it wasn't. */
    fun answered(context: Context, id: Int, text: String, problem: String?, thread: Int = 0) {
        val old = NotificationManagerCompat.from(context).activeNotifications.find { it.tag == "c$id" }?.notification ?: return
        val style = MessagingStyle.extractMessagingStyleFromNotification(old) ?: return
        if (problem == null) style.addMessage(text, System.currentTimeMillis(), null as Person?) else style.addMessage("Not sent: $text ($problem)", System.currentTimeMillis(), null as Person?)
        post(context, "c$id", message(context, id, style, thread).setOnlyAlertOnce(true).setSilent(true).build())
    }
    fun gone(context: Context, id: Int) { NotificationManagerCompat.from(context).run { cancel("c$id", 0); cancel("ring$id", 0) } }
    fun gone(context: Context) = NotificationManagerCompat.from(context).run { activeNotifications.filter { it.tag != null }.forEach { cancel(it.tag, it.id) } }

    private val faces = HashMap<String, Bitmap>()
    private fun person(context: Context, name: String, face: String, hue: Int): Person {
        val pic = face.takeIf { Regex("[\\w-]{10,60}").matches(it) }?.let { faces[it] ?: runCatching { fetch(context, it) }.getOrNull()?.also { b -> faces[face] = b } } ?: letter(name, hue)
        return Person.Builder().setName(name).setKey(name).setIcon(IconCompat.createWithBitmap(pic)).build()
    }
    private fun fetch(context: Context, id: String): Bitmap? {
        val base = Store(context).here; val c = URL("$base/files/$id").openConnection() as HttpURLConnection
        try {
            c.connectTimeout = 3000; c.readTimeout = 3000; CookieManager.getInstance().getCookie(base)?.let { c.setRequestProperty("cookie", it) }
            if (c.responseCode != 200 || c.contentLength > 2_000_000) return null
            return c.inputStream.use(BitmapFactory::decodeStream)?.let { round(it) }
        } finally { c.disconnect() }
    }
    private fun blank(draw: Canvas.(Paint) -> Unit) = Bitmap.createBitmap(192, 192, Bitmap.Config.ARGB_8888).also { Canvas(it).draw(Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)) }
    private fun round(b: Bitmap) = blank { p -> val s = Bitmap.createScaledBitmap(b, 192, 192, true); p.shader = android.graphics.BitmapShader(s, android.graphics.Shader.TileMode.CLAMP, android.graphics.Shader.TileMode.CLAMP); drawCircle(96f, 96f, 96f, p) }
    private fun letter(name: String, hue: Int) = blank { p ->
        p.color = Color.HSVToColor(floatArrayOf(hue.toFloat(), .55f, .62f)); drawCircle(96f, 96f, 96f, p)
        p.color = Color.WHITE; p.textSize = 96f; p.textAlign = Paint.Align.CENTER; p.typeface = Typeface.DEFAULT_BOLD; drawText(name.take(1).uppercase(), 96f, 130f, p)
    }
}

/** The buttons on our notifications. */
class Actions : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val id = intent.getIntExtra("channel", 0)
        when (intent.action) {
            "ignore" -> Notes.gone(context, id)
            "mute", "leave" -> Main.tell(JSONObject().put("t", intent.action))
            "reply" -> {
                val text = RemoteInput.getResultsFromIntent(intent)?.getCharSequence("text")?.toString()?.trim().orEmpty(); if (text.isEmpty()) return
                val under = intent.getIntExtra("thread", 0); val wait = goAsync(); val app = context.applicationContext
                thread {
                    val problem = runCatching { Store(app).api("POST", "/api/channels/$id/messages", JSONObject().put("text", text).put("files", org.json.JSONArray()).apply { if (under > 0) put("thread", under) }) }.exceptionOrNull()
                    Notes.answered(app, id, text, problem?.let { if (it is Store.Refused) it.message else "no connection" }, under); wait.finish()
                }
            }
        }
    }
}
