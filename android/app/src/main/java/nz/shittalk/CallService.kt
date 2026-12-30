package nz.shittalk

import android.Manifest.permission.CAMERA
import android.Manifest.permission.RECORD_AUDIO
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.PendingIntent.FLAG_IMMUTABLE
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager.PERMISSION_GRANTED
import android.content.pm.ServiceInfo
import android.os.IBinder
import android.os.PowerManager
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.Person
import androidx.core.app.ServiceCompat

/** Keeps a call going while you do something else or the screen is off, and shows that it is. */
class CallService : Service() {
    private var awake: PowerManager.WakeLock? = null
    override fun onBind(intent: Intent?): IBinder? = null
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent == null) { stopSelf(); return START_NOT_STICKY }
        self = this; show(intent)
        if (awake == null) awake = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "shittalk:call").apply { setReferenceCounted(false); acquire(12 * 3600_000L) }
        return START_NOT_STICKY
    }
    private fun show(intent: Intent) {
        val name = intent.getStringExtra("name").orEmpty(); val muted = intent.getBooleanExtra("muted", false); val since = intent.getLongExtra("since", System.currentTimeMillis()); val channel = intent.getIntExtra("channel", 0)
        fun act(what: String) = PendingIntent.getBroadcast(this, 0, Intent(this, Actions::class.java).setAction(what), FLAG_IMMUTABLE)
        val note = NotificationCompat.Builder(this, "call").setSmallIcon(R.drawable.call).setColor(0xFF8AA300.toInt()).setOngoing(true).setContentTitle(name).setContentText(if (muted) "You're muted" else "You're in this call")
            .setContentIntent(Notes.open(this, channel)).setUsesChronometer(true).setWhen(since).setShowWhen(true).setCategory(NotificationCompat.CATEGORY_CALL).setOnlyAlertOnce(true)
            .setStyle(NotificationCompat.CallStyle.forOngoingCall(Person.Builder().setName(name.ifEmpty { "Call" }).setImportant(true).build(), act("leave")))
            .addAction(0, if (muted) "Unmute" else "Mute", act("mute")).build()
        val may = { p: String -> checkSelfPermission(p) == PERMISSION_GRANTED }
        var type = ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
        if (android.os.Build.VERSION.SDK_INT >= 30) {
            if (may(RECORD_AUDIO)) type = type or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
            if (may(CAMERA) && intent.getBooleanExtra("video", false)) type = type or ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA
        }
        if (given != 0 && (type == given || !Main.looking)) { getSystemService(NotificationManager::class.java).notify(Notes.CALL, note); return }   // only a visible app may add the camera
        runCatching { ServiceCompat.startForeground(this, Notes.CALL, note, type); given = type }.onFailure {
            Log.w("shittalk", "call service: ${it.message}"); runCatching { ServiceCompat.startForeground(this, Notes.CALL, note, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK) }.onFailure { stopSelf() }
        }
    }
    override fun onTaskRemoved(rootIntent: Intent?) = stopSelf()   // swiped away: the page is gone, and the call with it
    override fun onDestroy() { awake?.release(); awake = null; given = 0; self = null; super.onDestroy() }
    companion object {
        private var given = 0
        private var self: CallService? = null
        fun update(context: Context, name: String, channel: Int, muted: Boolean, video: Boolean, since: Long) {
            val i = Intent(context, CallService::class.java).putExtra("name", name).putExtra("channel", channel).putExtra("muted", muted).putExtra("video", video).putExtra("since", since)
            self?.show(i) ?: runCatching { context.startForegroundService(i) }.onFailure { Log.w("shittalk", "call service: ${it.message}") }
        }
        fun stop(context: Context) { context.stopService(Intent(context, CallService::class.java)) }
    }
}
