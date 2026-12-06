package io.github.alessandroamella.laundry

import android.app.Activity
import android.appwidget.AppWidgetManager
import android.content.Intent
import android.os.Bundle
import android.widget.ArrayAdapter
import android.widget.ListView

/** Shown when the widget is added (or reconfigured): pick which block it follows. */
class BlockPicker : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val id = intent?.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
            ?: AppWidgetManager.INVALID_APPWIDGET_ID
        val result = Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id)
        setResult(RESULT_CANCELED, result)
        if (id == AppWidgetManager.INVALID_APPWIDGET_ID) return finish()

        val blocks = BLOCKS.entries.toList()
        setContentView(ListView(this).apply {
            adapter = ArrayAdapter(context, android.R.layout.simple_list_item_1, blocks.map { it.value })
            setOnItemClickListener { _, _, pos, _ ->
                LaundryWidget.choose(this@BlockPicker, id, blocks[pos].key)
                setResult(RESULT_OK, result)
                finish()
            }
        })
    }
}
