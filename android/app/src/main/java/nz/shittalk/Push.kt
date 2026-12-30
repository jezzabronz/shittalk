package nz.shittalk

import android.content.Context
import android.util.Log
import org.json.JSONObject
import org.unifiedpush.android.connector.FailedReason
import org.unifiedpush.android.connector.PushService
import org.unifiedpush.android.connector.UnifiedPush
import org.unifiedpush.android.connector.data.PushEndpoint
import org.unifiedpush.android.connector.data.PushMessage
import kotlin.concurrent.thread

/** Notifications from our server. They come through Google, but only this phone can read them. */
class Push : PushService() {
    override fun onNewEndpoint(endpoint: PushEndpoint, instance: String) {
        val keys = endpoint.pubKeySet ?: return
        Store(this).push = JSONObject().put("endpoint", endpoint.url).put("keys", JSONObject().put("p256dh", keys.pubKey).put("auth", keys.auth)).toString()
        tellServer(applicationContext)
    }
    override fun onMessage(message: PushMessage, instance: String) {
        if (!message.decrypted) return
        val n = runCatching { JSONObject(message.content.decodeToString()) }.getOrNull() ?: return
        if (Main.looking) return   // it is on the screen already
        Notes.show(applicationContext, n)
    }
    override fun onRegistrationFailed(reason: FailedReason, instance: String) { Log.w("shittalk", "no notifications: $reason"); Main.pushed(false, reason.name) }
    override fun onUnregistered(instance: String) { Store(this).push = "" }

    companion object {
        fun on(context: Context, key: String) {
            UnifiedPush.saveDistributor(context, context.packageName)
            runCatching { UnifiedPush.register(context, vapid = key) }.onFailure { Log.w("shittalk", "could not register", it); Main.pushed(false, "INTERNAL_ERROR") }
        }
        fun tellServer(context: Context) = thread {
            val store = Store(context); if (store.push.isEmpty()) return@thread
            runCatching { store.api("POST", "/api/push", JSONObject(store.push)) }.onSuccess { Main.pushed(true) }.onFailure { Log.w("shittalk", "server didn't take the address: ${it.message}"); Main.pushed(false, "SERVER") }
        }
        /** Before signing out, so that nothing arrives for whoever was here. */
        fun off(context: Context, done: () -> Unit) = thread {
            val store = Store(context)
            if (store.push.isNotEmpty()) runCatching { store.api("DELETE", "/api/push", JSONObject().put("endpoint", JSONObject(store.push).getString("endpoint"))) }
            store.push = ""; runCatching { UnifiedPush.unregister(context) }; done()
        }
    }
}
