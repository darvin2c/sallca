package com.gestoria24.reparto

import android.annotation.SuppressLint
import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

private const val CHANNEL = "deliveries"
private const val REMINDER = 1

@SuppressLint("MissingPermission") // Sin el permiso, `areNotificationsEnabled` dice que no y no se llama.
fun showNotice(context: Context, id: Int, title: String, body: String) {
    val manager = NotificationManagerCompat.from(context)
    if (!manager.areNotificationsEnabled()) return
    if (Build.VERSION.SDK_INT >= 26) {
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL, "Entregas", NotificationManager.IMPORTANCE_DEFAULT),
        )
    }
    val open = context.packageManager.getLaunchIntentForPackage(context.packageName)
    val notice =
        NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_notice)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setAutoCancel(true)
            .setContentIntent(PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_IMMUTABLE))
            .build()
    manager.notify(id, notice)
}

/** Firebase manda datos: solo la instalación vinculada los muestra, incluso con la app cerrada. */
class NoticeService : FirebaseMessagingService() {
    override fun onMessageReceived(message: RemoteMessage) {
        val data = message.data
        val title = data["noticeTitle"] ?: return
        val body = data["noticeBody"] ?: return
        val device = data["device"] ?: return
        if (SafeStore.read(this, "courier.notice-device") != device) return
        // Cada aviso es otro: uno nuevo no tapa el anterior.
        showNotice(this, (message.messageId ?: "$title$body").hashCode() or 2, title, body)
    }
}

/** «Tu ubicación sigue en pausa», media hora después de pausar. */
class ReminderReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        showNotice(context, REMINDER, intent.getStringExtra("title") ?: return, intent.getStringExtra("body") ?: return)
    }
}

object Reminder {
    private fun pending(context: Context, intent: Intent) =
        PendingIntent.getBroadcast(
            context,
            0,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

    fun set(context: Context, title: String, body: String, seconds: Int) {
        val intent = Intent(context, ReminderReceiver::class.java).putExtra("title", title).putExtra("body", body)
        // Sin pedir la alarma exacta: unos minutos más o menos dan igual.
        context.getSystemService(AlarmManager::class.java)
            .setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, System.currentTimeMillis() + seconds * 1000L, pending(context, intent))
    }

    fun cancel(context: Context) {
        context.getSystemService(AlarmManager::class.java)
            .cancel(pending(context, Intent(context, ReminderReceiver::class.java)))
        NotificationManagerCompat.from(context).cancel(REMINDER)
    }
}
