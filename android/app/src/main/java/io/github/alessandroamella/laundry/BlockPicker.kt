package io.github.alessandroamella.laundry

import android.app.Activity
import android.appwidget.AppWidgetManager
import android.content.Intent
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.widget.ArrayAdapter
import android.widget.TextView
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
            adapter = object : ArrayAdapter<Map.Entry<Int, Block>>(context, android.R.layout.simple_list_item_2, android.R.id.text1, blocks) {
                override fun getView(pos: Int, convert: View?, parent: ViewGroup): View {
                    val v = super.getView(pos, convert, parent)
                    val (num, b) = blocks[pos]
                    v.findViewById<TextView>(android.R.id.text1).text = b.name
                    v.findViewById<TextView>(android.R.id.text2).text =
                        "${b.address}\n#$num · ${b.washers} washers, ${b.dryers} dryers"
                    return v
                }
            }
            setOnItemClickListener { _, _, pos, _ ->
                LaundryWidget.choose(this@BlockPicker, id, blocks[pos].key)
                setResult(RESULT_OK, result)
                finish()
            }
        })
    }
}
