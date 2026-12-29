package app.konvert.android

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.OpenableColumns
import android.util.Log
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File

@InvokeArg
class NameArgs {
  lateinit var uri: String
}

@InvokeArg
class IconArgs {
  lateinit var color: String
}

@InvokeArg
class InstallArgs {
  lateinit var path: String
}

@InvokeArg
class WorkArgs {
  var text: String = ""
  var percent: Int = -1
  var ask: Boolean = true
}

// What the engine asks to the phone: file names, background work, installing an update
@TauriPlugin
class FilesPlugin(private val activity: Activity) : Plugin(activity) {
  private var asked = false

  // The picker only returns a content:// address: gives the file's real name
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

  // Keeps Konvert running while something is in progress (empty text: finished)
  @Command
  fun keepWorking(invoke: Invoke) {
    val args = invoke.parseArgs(WorkArgs::class.java)
    Icons.busy = args.text.isNotEmpty()
    try {
      if (args.text.isEmpty()) {
        activity.stopService(Intent(activity, WorkService::class.java))
      } else {
        if (args.ask) askNotifications()
        val i = Intent(activity, WorkService::class.java).putExtra("text", args.text).putExtra("percent", args.percent)
        if (!WorkService.update(activity, args.text, args.percent)) ContextCompat.startForegroundService(activity, i)
      }
    } catch (e: Exception) {
      // Refused by the phone: the download goes on as long as Konvert is open
      Log.w("Konvert", "background", e)
    }
    invoke.resolve()
  }

  // Asked once, at the first download, when it makes sense
  private fun askNotifications() {
    if (asked || Build.VERSION.SDK_INT < 33) return
    asked = true
    if (ContextCompat.checkSelfPermission(activity, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
      ActivityCompat.requestPermissions(activity, arrayOf(Manifest.permission.POST_NOTIFICATIONS), 41)
    }
  }

  @Command
  fun icon(invoke: Invoke) {
    Icons.choose(activity, invoke.parseArgs(IconArgs::class.java).color)
    invoke.resolve()
  }

  // Android shows its own confirmation, and refuses a file that is not signed with Konvert's key
  @Command
  fun installApk(invoke: Invoke) {
    try {
      val file = File(invoke.parseArgs(InstallArgs::class.java).path)
      val uri = FileProvider.getUriForFile(activity, activity.packageName + ".fileprovider", file)
      activity.startActivity(
        Intent(Intent.ACTION_VIEW)
          .setDataAndType(uri, "application/vnd.android.package-archive")
          .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
      )
      invoke.resolve()
    } catch (e: Exception) {
      Log.w("Konvert", "install", e)
      invoke.reject("Konvert n’a pas pu se remplacer tout seul. Télécharge la nouvelle version sur GitHub.")
    }
  }
}
