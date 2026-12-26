package app.konvert.android

import android.app.Activity
import android.net.Uri
import android.provider.OpenableColumns
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin

@InvokeArg
class NameArgs {
  lateinit var uri: String
}

// Gives the real name of a file picked on the phone (the picker only returns a content:// address)
@TauriPlugin
class FilesPlugin(private val activity: Activity) : Plugin(activity) {
  @Command
  fun displayName(invoke: Invoke) {
    val args = invoke.parseArgs(NameArgs::class.java)
    var name = ""
    try {
      activity.contentResolver.query(Uri.parse(args.uri), arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
        if (c.moveToFirst()) name = c.getString(0) ?: ""
      }
    } catch (_: Exception) {
    }
    val ret = JSObject()
    ret.put("name", name)
    invoke.resolve(ret)
  }
}
