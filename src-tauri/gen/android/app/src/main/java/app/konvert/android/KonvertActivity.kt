package app.konvert.android

import android.content.Intent
import android.os.Bundle
import android.system.Os
import android.util.Log
import android.graphics.Color
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.yausername.ffmpeg.FFmpeg
import com.yausername.youtubedl_android.YoutubeDL
import java.io.File

class KonvertActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    // Light icons on the dark bars, whatever the phone's theme
    enableEdgeToEdge(SystemBarStyle.dark(Color.TRANSPARENT), SystemBarStyle.dark(Color.TRANSPARENT))
    prepareTools()
    super.onCreate(savedInstanceState)
    // The page stays between the status bar and the navigation bar
    ViewCompat.setOnApplyWindowInsetsListener(findViewById(android.R.id.content)) { v, insets ->
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
      v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
      WindowInsetsCompat.CONSUMED
    }
    takeShared(intent)
    // The Back button puts Konvert in the background instead of closing it: downloads go on
    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        moveTaskToBack(true)
      }
    })
  }

  // Android closes Konvert when its icon changes. So only when the person has left it with nothing
  // in progress, and not for a file picker or a sign-in page Konvert opened itself
  private var comingBack = false

  override fun startActivityForResult(intent: Intent, requestCode: Int, options: Bundle?) {
    comingBack = true
    super.startActivityForResult(intent, requestCode, options)
  }

  override fun onStart() {
    super.onStart()
    comingBack = false
  }

  override fun onStop() {
    super.onStop()
    if (!comingBack && !isChangingConfigurations && !Icons.busy) Icons.apply(this)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    takeShared(intent)
  }

  // Python, yt-dlp's helpers and ffmpeg travel inside the app: unpacked once,
  // then the Rust engine finds them through these environment variables
  private fun prepareTools() {
    try {
      YoutubeDL.getInstance().init(applicationContext)
      FFmpeg.getInstance().init(applicationContext)
    } catch (e: Exception) {
      Log.e("Konvert", "tools", e)
    }
    Os.setenv("KONVERT_ANDROID_NATIVE", applicationInfo.nativeLibraryDir, true)
    Os.setenv("KONVERT_ANDROID_TOOLS", File(noBackupFilesDir, "youtubedl-android").absolutePath, true)
    Os.setenv("KONVERT_ANDROID_CACHE", cacheDir.absolutePath, true)
    Os.setenv("KONVERT_ANDROID_SHARE", File(filesDir, "shared-link.txt").absolutePath, true)
    // The engine takes it at start and removes it: its helpers never see it
    DeviceKey.get(this, File(dataDir, "device.key"))?.let { Os.setenv("KONVERT_ANDROID_KEY", it, true) }
  }

  // A link shared to Konvert (from YouTube, TikTok, the browser…): left for the engine to download
  private fun takeShared(intent: Intent?) {
    val opened = intent?.data
    if (intent?.action == Intent.ACTION_VIEW && opened?.scheme == "konvert" && opened.host == "add") {
      File(filesDir, "shared-link.txt").writeText(opened.toString().take(200))
      return
    }
    if (intent?.action != Intent.ACTION_SEND) return
    val text = intent.getStringExtra(Intent.EXTRA_TEXT) ?: return
    val link = Regex("https?://\\S+").find(text)?.value ?: return
    if (link.length > 2000) return
    File(filesDir, "shared-link.txt").writeText(link)
  }
}
