package io.github.alessandroamella.laundry

import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.SystemClock
import android.util.SizeF
import android.view.View
import android.widget.RemoteViews
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import kotlin.concurrent.thread

const val BASE = "https://laundry-skjoldhoy.vercel.app"
const val DEFAULT_BLOCK = 9533
/** Older than this, the cached data is hidden: countdowns from hours ago mean nothing. */
const val STALE_MS = 30 * 60_000L

class Block(val name: String, val address: String, val washers: Int, val dryers: Int)

val BLOCKS = linkedMapOf(
    9528 to Block("Blok 1", "Spobjergvej 8", 4, 2),
    9529 to Block("Blok 3", "Spobjergvej 32", 4, 2),
    9530 to Block("Blok 5", "Spobjergvej 50", 4, 2),
    9531 to Block("Blok 11", "Spobjergvej 88", 5, 2),
    9532 to Block("Blok 17", "Spobjergvej 155", 5, 2),
    9533 to Block("Blok 23", "Spobjergvej 115", 5, 2),
)

/**
 * No background polling (except while a machine is watched, see Watch.kt): data is fetched when the widget is added/configured or the refresh
 * button is tapped. Countdowns run locally (Chronometer); when one reaches zero an alarm redraws
 * the widget from the cached data, without touching the network.
 */
class LaundryWidget : AppWidgetProvider() {

    override fun onUpdate(ctx: Context, mgr: AppWidgetManager, ids: IntArray) {
        for (id in ids) {
            if (prefs(ctx).contains("json_$id")) render(ctx, id) else ctx.sendBroadcast(intent(ctx, ACTION_REFRESH, id))
        }
    }

    override fun onDeleted(ctx: Context, ids: IntArray) {
        val edit = prefs(ctx).edit()
        for (id in ids) {
            listOf("laundry", "json", "at", "err").forEach { edit.remove("${it}_$id") }
            ctx.getSystemService(AlarmManager::class.java).cancel(pending(ctx, ACTION_TICK, id))
        }
        edit.apply()
    }

    override fun onReceive(ctx: Context, intent: Intent) {
        super.onReceive(ctx, intent)
        val id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
        if (id == AppWidgetManager.INVALID_APPWIDGET_ID) return
        when (intent.action) {
            ACTION_TICK -> render(ctx, id)
            ACTION_REFRESH -> {
                val done = goAsync()
                render(ctx, id, loading = true)
                thread {
                    try {
                        fetch(ctx, id)
                        render(ctx, id)
                    } finally {
                        done.finish()
                    }
                }
            }
        }
    }

    companion object {
        const val ACTION_REFRESH = "io.github.alessandroamella.laundry.REFRESH"
        const val ACTION_TICK = "io.github.alessandroamella.laundry.TICK"

        fun prefs(ctx: Context) = ctx.getSharedPreferences("widgets", Context.MODE_PRIVATE)

        fun choose(ctx: Context, id: Int, block: Int) {
            prefs(ctx).edit().putInt("laundry_$id", block).remove("json_$id").remove("at_$id").remove("err_$id").apply()
            ctx.sendBroadcast(intent(ctx, ACTION_REFRESH, id))
        }

        private fun intent(ctx: Context, action: String, id: Int) =
            Intent(ctx, LaundryWidget::class.java).setAction(action).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id)

        private fun pending(ctx: Context, action: String, id: Int) = PendingIntent.getBroadcast(
            ctx, id, intent(ctx, action, id), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )

        /** GET the block's state; null on any failure. */
        fun download(block: Int): String? = try {
            val conn = URL("$BASE/api/widget?laundry=$block").openConnection() as HttpURLConnection
            conn.connectTimeout = 8_000
            conn.readTimeout = 8_000
            val body = conn.inputStream.bufferedReader().use { it.readText() }
            JSONObject(body).getJSONArray("machines")
            body
        } catch (e: Exception) {
            null
        }

        fun ids(ctx: Context): IntArray =
            AppWidgetManager.getInstance(ctx).getAppWidgetIds(ComponentName(ctx, LaundryWidget::class.java))

        /** Fresh data fetched elsewhere (the watcher): hand it to every widget showing that block. */
        fun store(ctx: Context, block: Int, body: String) {
            val p = prefs(ctx)
            val edit = p.edit()
            for (id in ids(ctx)) if (p.getInt("laundry_$id", DEFAULT_BLOCK) == block) {
                edit.putString("json_$id", body).putLong("at_$id", System.currentTimeMillis()).putBoolean("err_$id", false)
            }
            edit.commit()
        }

        fun renderAll(ctx: Context) = ids(ctx).forEach { render(ctx, it) }

        private fun fetch(ctx: Context, id: Int) {
            val p = prefs(ctx)
            val now = System.currentTimeMillis()
            // ignore repeated taps; the server only refreshes once a minute anyway
            if (p.contains("json_$id") && now - p.getLong("at_$id", 0) < 20_000) return
            val body = download(p.getInt("laundry_$id", DEFAULT_BLOCK))
            if (body != null) p.edit().putString("json_$id", body).putLong("at_$id", now).putBoolean("err_$id", false).apply()
            else p.edit().putBoolean("err_$id", true).apply()
        }

        private fun since(t: Long, now: Long): String {
            val zone = ZoneId.systemDefault()
            val then = Instant.ofEpochMilli(t).atZone(zone)
            val today = Instant.ofEpochMilli(now).atZone(zone).toLocalDate()
            val time = then.format(DateTimeFormatter.ofPattern("HH:mm"))
            return when (then.toLocalDate()) {
                today -> "at $time"
                today.minusDays(1) -> "yesterday at $time"
                else -> then.format(DateTimeFormatter.ofPattern("d MMM")) + " at $time"
            }
        }

        fun render(ctx: Context, id: Int, loading: Boolean = false) {
            val p = prefs(ctx)
            val block = p.getInt("laundry_$id", DEFAULT_BLOCK)
            val watched = Watches.load(ctx).keys
            val json = p.getString("json_$id", null)?.let { runCatching { JSONObject(it) }.getOrNull() }
            val error = p.getBoolean("err_$id", false)
            val now = System.currentTimeMillis()
            val fetchedAt = json?.optString("fetchedAt")?.let { runCatching { Instant.parse(it).toEpochMilli() }.getOrNull() }
                ?: p.getLong("at_$id", now)
            val stale = json != null && now - fetchedAt > STALE_MS
            val list = if (stale) null else json?.optJSONArray("machines")
            val machines = (0 until (list?.length() ?: 0)).map { list!!.getJSONObject(it) }
            // redraw when the data goes stale, or when the next countdown ends
            var nextEnd = if (json != null && !stale) fetchedAt + STALE_MS else Long.MAX_VALUE

            fun build(layout: Int, itemLayout: Int, tall: Boolean): RemoteViews {
                val rv = RemoteViews(ctx.packageName, layout)
                rv.setTextViewText(R.id.title, json?.optString("name")?.ifEmpty { null } ?: BLOCKS[block]?.name ?: "Laundry")
                rv.setTextViewText(
                    R.id.updated,
                    when {
                        loading -> "Updating"
                        error -> "Offline"
                        stale -> "Not updated"
                        else -> json?.optString("updated") ?: ""
                    },
                )
                rv.setOnClickPendingIntent(
                    android.R.id.background,
                    PendingIntent.getActivity(ctx, 0, Intent(Intent.ACTION_VIEW, Uri.parse(BASE)), PendingIntent.FLAG_IMMUTABLE),
                )
                rv.setOnClickPendingIntent(R.id.refresh, pending(ctx, ACTION_REFRESH, id))

                rv.setViewVisibility(R.id.empty, if (machines.isEmpty()) View.VISIBLE else View.GONE)
                rv.setViewVisibility(R.id.items, if (machines.isEmpty()) View.GONE else View.VISIBLE)
                rv.setTextViewText(
                    R.id.empty,
                    when {
                        loading -> "Loading…"
                        error -> "Couldn't reach the server. Tap ↻ to try again."
                        stale -> "Last update ${since(fetchedAt, now)}. Tap ↻ to refresh."
                        else -> "Tap ↻ to load"
                    },
                )

                rv.removeAllViews(R.id.items)
                for (m in machines) {
                    val free = m.optBoolean("free")
                    val dryer = m.optString("kind") == "dryer"
                    val end = if (m.isNull("min")) null else fetchedAt + m.optInt("min") * 60_000L
                    val item = RemoteViews(ctx.packageName, itemLayout)
                    item.setInt(R.id.item, "setBackgroundResource", if (free) R.drawable.tile_free else R.drawable.tile_busy)
                    item.setImageViewResource(
                        R.id.icon,
                        when {
                            dryer && free -> R.drawable.ic_dryer_free
                            dryer -> R.drawable.ic_dryer_busy
                            free -> R.drawable.ic_washer_free
                            else -> R.drawable.ic_washer_busy
                        },
                    )
                    item.setTextViewText(R.id.number, m.optString("n"))
                    // tap a machine to get a reminder before it ends and an alarm when it's done
                    val n = m.optInt("n")
                    item.setViewVisibility(R.id.bell, if ("$block:$n" in watched) View.VISIBLE else View.GONE)
                    item.setOnClickPendingIntent(
                        R.id.item,
                        PendingIntent.getActivity(
                            ctx, 0,
                            Intent(ctx, WatchActivity::class.java).setData(Uri.parse("watch://$block/$n?kind=${m.optString("kind")}")),
                            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
                        ),
                    )
                    if (tall) item.setTextViewText(R.id.kind, if (dryer) "Dryer" else "Washer")
                    if (!free && end != null && end > now) {
                        item.setChronometer(R.id.timer, SystemClock.elapsedRealtime() + (end - now), null, true)
                        item.setChronometerCountDown(R.id.timer, true)
                        item.setViewVisibility(R.id.timer, View.VISIBLE)
                        item.setViewVisibility(R.id.status, View.GONE)
                        nextEnd = minOf(nextEnd, end)
                    } else {
                        item.setTextViewText(
                            R.id.status,
                            when {
                                free -> "free"
                                end != null -> "done?"
                                else -> "in use"
                            },
                        )
                        item.setViewVisibility(R.id.timer, View.GONE)
                        item.setViewVisibility(R.id.status, View.VISIBLE)
                    }
                    rv.addView(R.id.items, item)
                }
                return rv
            }

            val views = RemoteViews(
                mapOf(
                    SizeF(160f, 60f) to build(R.layout.widget_wide, R.layout.tile, tall = false),
                    SizeF(110f, 190f) to build(R.layout.widget_tall, R.layout.row, tall = true),
                ),
            )
            AppWidgetManager.getInstance(ctx).updateAppWidget(id, views)

            // redraw (no network) when the next countdown ends, so it shows "done?" instead of going negative,
            // and when the data goes stale, so old countdowns are replaced by "Not updated"
            val alarms = ctx.getSystemService(AlarmManager::class.java)
            val tick = pending(ctx, ACTION_TICK, id)
            if (nextEnd == Long.MAX_VALUE) alarms.cancel(tick) else alarms.set(AlarmManager.RTC, nextEnd + 1_000, tick)
        }
    }
}
