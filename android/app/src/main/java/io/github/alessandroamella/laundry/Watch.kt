package io.github.alessandroamella.laundry

import android.Manifest
import android.app.Activity
import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.util.TypedValue
import android.view.Gravity
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import org.json.JSONObject
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import kotlin.concurrent.thread

/** Reminder this many minutes before a washer's timer ends. */
const val LEAD_MIN = 5
private const val MIN = 60_000L
/** A watched machine that never starts is dropped after this. */
private const val START_TIMEOUT = 15 * MIN
/** Safety net: stop watching anything after this. */
private const val MAX_WATCH = 5 * 60 * MIN

/** A machine being followed: remind LEAD_MIN before its end, ring when it goes from busy to free. */
class Watch(
    val block: Int,
    val n: Int,
    val kind: String,
    val since: Long,
    var busy: Boolean = false,
    var reminded: Boolean = false,
    var end: Long = 0,
) {
    val key get() = "$block:$n"
    val label get() = (if (kind == "dryer") "Dryer" else "Washer") + " $n"

    fun json(): JSONObject = JSONObject()
        .put("block", block).put("n", n).put("kind", kind).put("since", since)
        .put("busy", busy).put("reminded", reminded).put("end", end)

    companion object {
        fun from(o: JSONObject) = Watch(
            o.getInt("block"), o.getInt("n"), o.optString("kind", "washer"), o.getLong("since"),
            o.optBoolean("busy"), o.optBoolean("reminded"), o.optLong("end"),
        )
    }
}

object Watches {
    private const val CH_STATUS = "watching"
    private const val CH_REMIND = "reminder"
    private const val CH_ALARM = "alarm"
    private const val ID_STATUS = 1
    const val ACTION_CHECK = "io.github.alessandroamella.laundry.CHECK"
    const val ACTION_STOP = "io.github.alessandroamella.laundry.STOP"
    const val ACTION_DISMISS = "io.github.alessandroamella.laundry.DISMISS"
    const val ACTION_SNOOZE = "io.github.alessandroamella.laundry.SNOOZE"
    const val ACTION_RING = "io.github.alessandroamella.laundry.RING"

    private val lock = Any()

    private fun prefs(ctx: Context) = ctx.getSharedPreferences("watch", Context.MODE_PRIVATE)

    fun load(ctx: Context): LinkedHashMap<String, Watch> {
        val o = runCatching { JSONObject(prefs(ctx).getString("watches", "{}")!!) }.getOrDefault(JSONObject())
        val map = LinkedHashMap<String, Watch>()
        for (k in o.keys()) runCatching { map[k] = Watch.from(o.getJSONObject(k)) }
        return map
    }

    private fun save(ctx: Context, map: Map<String, Watch>) {
        val o = JSONObject()
        map.forEach { (k, w) -> o.put(k, w.json()) }
        prefs(ctx).edit().putString("watches", o.toString()).commit()
    }

    /** Returns true if the machine is now watched, false if it was removed. */
    fun toggle(ctx: Context, block: Int, n: Int, kind: String): Boolean = synchronized(lock) {
        val map = load(ctx)
        val key = "$block:$n"
        val on = map.remove(key) == null
        if (on) map[key] = Watch(block, n, kind, System.currentTimeMillis())
        save(ctx, map)
        on
    }

    fun stopAll(ctx: Context) {
        synchronized(lock) { save(ctx, emptyMap()) }
        alarms(ctx).cancel(receiver(ctx, ACTION_CHECK, 0))
        nm(ctx).cancel(ID_STATUS)
        LaundryWidget.renderAll(ctx)
    }

    private fun nm(ctx: Context) = ctx.getSystemService(NotificationManager::class.java)
    private fun alarms(ctx: Context) = ctx.getSystemService(AlarmManager::class.java)

    fun receiver(ctx: Context, action: String, code: Int, extras: Intent.() -> Unit = {}): PendingIntent =
        PendingIntent.getBroadcast(
            ctx, code, Intent(ctx, WatchReceiver::class.java).setAction(action).apply(extras),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )

    private fun site(ctx: Context) =
        PendingIntent.getActivity(ctx, 0, Intent(Intent.ACTION_VIEW, Uri.parse(BASE)), PendingIntent.FLAG_IMMUTABLE)

    /**
     * setAlarmClock rather than setExact: it is the one alarm that wakes the phone out of Doze on time and
     * with network, and the clock icon in the status bar doubles as "something is being watched".
     */
    private fun schedule(ctx: Context, at: Long, op: PendingIntent) =
        alarms(ctx).setAlarmClock(AlarmManager.AlarmClockInfo(at, site(ctx)), op)

    fun channels(ctx: Context) {
        val nm = nm(ctx)
        nm.createNotificationChannel(
            NotificationChannel(CH_STATUS, "Watching", NotificationManager.IMPORTANCE_LOW).apply {
                description = "Shown while a machine is being watched"
            },
        )
        nm.createNotificationChannel(
            NotificationChannel(CH_REMIND, "Almost done", NotificationManager.IMPORTANCE_HIGH).apply {
                description = "A few minutes before a washer ends"
            },
        )
        nm.createNotificationChannel(
            NotificationChannel(CH_ALARM, "Done (alarm)", NotificationManager.IMPORTANCE_HIGH).apply {
                description = "Rings like an alarm when a machine has finished"
                setSound(
                    Settings.System.DEFAULT_ALARM_ALERT_URI,
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_ALARM)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build(),
                )
                enableVibration(true)
                vibrationPattern = longArrayOf(0, 800, 400, 800, 400, 800)
                setBypassDnd(true)
                lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            },
        )
    }

    private fun hhmm(t: Long) = Instant.ofEpochMilli(t).atZone(ZoneId.systemDefault()).format(DateTimeFormatter.ofPattern("HH:mm"))

    /** Fetch every watched block, advance each watch, and schedule the next check. Runs off the main thread. */
    fun check(ctx: Context) = synchronized(lock) {
        channels(ctx)
        val map = load(ctx)
        val now = System.currentTimeMillis()
        var next = Long.MAX_VALUE
        val later = { delayMin: Int -> next = minOf(next, now + delayMin.coerceAtLeast(1) * MIN) }

        for (block in map.values.map { it.block }.distinct()) {
            val body = LaundryWidget.download(block)
            if (body != null) LaundryWidget.store(ctx, block, body)
            val json = body?.let { JSONObject(it) }
            val fetchedAt = json?.optString("fetchedAt")?.let { runCatching { Instant.parse(it).toEpochMilli() }.getOrNull() } ?: now
            val machines = json?.getJSONArray("machines")

            for (w in map.values.filter { it.block == block }) {
                if (now - w.since > MAX_WATCH) { map.remove(w.key); continue }
                if (machines == null) { later(2); continue } // offline: try again soon

                val m = (0 until machines.length()).map { machines.getJSONObject(it) }.firstOrNull { it.optInt("n") == w.n }
                if (m == null) { map.remove(w.key); continue }
                val min = if (m.isNull("min")) null else m.optInt("min")

                when {
                    m.optBoolean("free") && w.busy -> {
                        map.remove(w.key)
                        ring(ctx, w)
                    }
                    m.optBoolean("free") -> {
                        // watched before it was started: wait for it to go busy, but not forever
                        if (now - w.since > START_TIMEOUT) {
                            map.remove(w.key)
                            notify(ctx, 3000 + w.n, CH_REMIND, "${w.label} didn't start", "Stopped watching it.")
                        } else later(2)
                    }
                    else -> {
                        w.busy = true
                        if (min != null) {
                            w.end = fetchedAt + min * MIN
                            if (!w.reminded && w.kind == "washer" && min <= LEAD_MIN) {
                                w.reminded = true
                                notify(ctx, 2000 + w.n, CH_REMIND, "${w.label}: ~$min min left", "Ends around ${hhmm(w.end)}.")
                            }
                            // far from the reminder: check at half the remaining time; close to it, exactly then;
                            // past it, every 2 minutes (machines often run over their timer)
                            val toReminder = min - LEAD_MIN
                            later(
                                when {
                                    w.reminded || w.kind != "washer" || toReminder <= 0 -> 2
                                    toReminder > 4 -> toReminder / 2
                                    else -> toReminder
                                },
                            )
                        } else later(if (w.kind == "dryer") 3 else 2) // no timer: just poll
                    }
                }
            }
        }

        save(ctx, map)
        val op = receiver(ctx, ACTION_CHECK, 0)
        if (map.isEmpty() || next == Long.MAX_VALUE) {
            alarms(ctx).cancel(op)
            nm(ctx).cancel(ID_STATUS)
        } else {
            schedule(ctx, next, op)
            status(ctx, map.values)
        }
        LaundryWidget.renderAll(ctx)
    }

    private fun status(ctx: Context, ws: Collection<Watch>) {
        val text = ws.joinToString(" · ") {
            it.label + when {
                !it.busy -> " (waiting to start)"
                it.end > 0 -> " ~${hhmm(it.end)}"
                else -> " running"
            }
        }
        nm(ctx).notify(
            ID_STATUS,
            Notification.Builder(ctx, CH_STATUS)
                .setSmallIcon(R.drawable.ic_bell)
                .setContentTitle("Watching laundry")
                .setContentText(text)
                .setOngoing(true)
                .setContentIntent(site(ctx))
                .addAction(Notification.Action.Builder(null, "Stop all", receiver(ctx, ACTION_STOP, 0)).build())
                .build(),
        )
    }

    private fun notify(ctx: Context, id: Int, channel: String, title: String, text: String) =
        nm(ctx).notify(
            id,
            Notification.Builder(ctx, channel)
                .setSmallIcon(R.drawable.ic_bell)
                .setContentTitle(title)
                .setContentText(text)
                .setAutoCancel(true)
                .setContentIntent(site(ctx))
                .build(),
        )

    /** The finished alarm: full screen over the lock screen, alarm sound looping until dismissed. */
    fun ring(ctx: Context, label: String, n: Int) {
        channels(ctx)
        val id = 1000 + n
        val extras: Intent.() -> Unit = { putExtra("label", label).putExtra("n", n) }
        val full = PendingIntent.getActivity(
            ctx, id, Intent(ctx, AlarmActivity::class.java).apply(extras).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val notification = Notification.Builder(ctx, CH_ALARM)
            .setSmallIcon(R.drawable.ic_bell)
            .setContentTitle("$label is done")
            .setContentText("Dat' 'na mossa! 🧺")
            .setCategory(Notification.CATEGORY_ALARM)
            .setFullScreenIntent(full, true)
            .setContentIntent(full)
            .setOngoing(true)
            .setTimeoutAfter(10 * MIN)
            .addAction(Notification.Action.Builder(null, "OK", receiver(ctx, ACTION_DISMISS, id, extras)).build())
            .addAction(Notification.Action.Builder(null, "Snooze 5 min", receiver(ctx, ACTION_SNOOZE, id, extras)).build())
            .build()
        notification.flags = notification.flags or Notification.FLAG_INSISTENT // loop the sound
        nm(ctx).notify(id, notification)
    }

    private fun ring(ctx: Context, w: Watch) = ring(ctx, w.label, w.n)

    fun dismiss(ctx: Context, n: Int) = nm(ctx).cancel(1000 + n)

    fun snooze(ctx: Context, label: String, n: Int) {
        dismiss(ctx, n)
        schedule(ctx, System.currentTimeMillis() + LEAD_MIN * MIN, receiver(ctx, ACTION_RING, 1000 + n) {
            putExtra("label", label).putExtra("n", n)
        })
    }
}

class WatchReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        val label = intent.getStringExtra("label") ?: "Machine"
        val n = intent.getIntExtra("n", 0)
        when (intent.action) {
            Intent.ACTION_BOOT_COMPLETED, Watches.ACTION_CHECK -> {
                val done = goAsync()
                thread {
                    try { Watches.check(ctx) } finally { done.finish() }
                }
            }
            Watches.ACTION_STOP -> Watches.stopAll(ctx)
            Watches.ACTION_DISMISS -> Watches.dismiss(ctx, n)
            Watches.ACTION_SNOOZE -> Watches.snooze(ctx, label, n)
            Watches.ACTION_RING -> Watches.ring(ctx, label, n)
        }
    }
}

/** Invisible: started by tapping a machine on the widget. Toggles the watch, asking for permissions if needed. */
class WatchActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val uri = intent?.data
        val block = uri?.host?.toIntOrNull()
        val n = uri?.lastPathSegment?.toIntOrNull()
        if (block == null || n == null) return finish()
        val kind = uri?.getQueryParameter("kind") ?: "washer"
        val name = (if (kind == "dryer") "dryer" else "washer") + " $n"

        val on = Watches.toggle(this, block, n, kind)
        Toast.makeText(
            this,
            if (!on) "Stopped watching $name"
            else if (kind == "dryer") "🔔 Watching $name: alarm when it's done"
            else "🔔 Watching $name: reminder $LEAD_MIN min before, alarm when it's done",
            Toast.LENGTH_LONG,
        ).show()
        sendBroadcast(Intent(this, WatchReceiver::class.java).setAction(Watches.ACTION_CHECK))

        if (on && Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
        } else done(on)
    }

    override fun onRequestPermissionsResult(code: Int, permissions: Array<out String>, results: IntArray) = done(true)

    private fun done(on: Boolean) {
        // Android 14+: the full-screen alarm needs a permission the user may have to turn on by hand
        val nm = getSystemService(NotificationManager::class.java)
        if (on && Build.VERSION.SDK_INT >= 34 && !nm.canUseFullScreenIntent()) {
            Toast.makeText(this, "Allow full-screen alarms so it can ring like an alarm", Toast.LENGTH_LONG).show()
            startActivity(Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:$packageName")))
        }
        finish()
    }
}

/** Full-screen "machine done" alarm, shown over the lock screen. The sound comes from the notification. */
class AlarmActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setShowWhenLocked(true)
        setTurnScreenOn(true)
        val label = intent.getStringExtra("label") ?: "Machine"
        val n = intent.getIntExtra("n", 0)
        val dp = { v: Int -> TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics).toInt() }

        setContentView(LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(dp(32), dp(32), dp(32), dp(32))
            addView(TextView(context).apply {
                text = "$label is done"
                textSize = 34f
                gravity = Gravity.CENTER
            })
            addView(TextView(context).apply {
                text = "Dat' 'na mossa! 🧺"
                textSize = 20f
                gravity = Gravity.CENTER
                setPadding(0, dp(12), 0, dp(48))
            })
            addView(Button(context).apply {
                text = "OK"
                textSize = 20f
                setOnClickListener {
                    Watches.dismiss(this@AlarmActivity, n)
                    finish()
                }
            }, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(72)))
            addView(Button(context).apply {
                text = "Snooze $LEAD_MIN min"
                setOnClickListener {
                    Watches.snooze(this@AlarmActivity, label, n)
                    finish()
                }
            }, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(56)).apply { topMargin = dp(12) })
        })
    }
}
