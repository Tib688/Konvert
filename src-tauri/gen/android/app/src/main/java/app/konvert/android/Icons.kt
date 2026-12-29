package app.konvert.android

import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager
import android.util.Log

// The app icon has the colour chosen in Konvert: each colour is a launcher entry, only one is on
object Icons {
  private val names = mapOf(
    "lime" to "MainActivity",
    "orange" to "IconOrange",
    "pink" to "IconPink",
    "violet" to "IconViolet",
    "blue" to "IconBlue",
    "mint" to "IconMint",
  )

  // Something is downloading, converting or signing in
  @Volatile
  var busy = false

  fun choose(c: Context, color: String) {
    if (color in names) c.getSharedPreferences("icon", Context.MODE_PRIVATE).edit().putString("color", color).apply()
  }

  fun apply(c: Context) {
    val color = c.getSharedPreferences("icon", Context.MODE_PRIVATE).getString("color", null) ?: return
    val pm = c.packageManager
    fun set(name: String, on: Boolean) {
      val part = ComponentName(c.packageName, "app.konvert.android.$name")
      val state = if (on) PackageManager.COMPONENT_ENABLED_STATE_ENABLED else PackageManager.COMPONENT_ENABLED_STATE_DISABLED
      if (pm.getComponentEnabledSetting(part) == state) return
      // Untouched entries: the first is on, the others are off
      if (pm.getComponentEnabledSetting(part) == PackageManager.COMPONENT_ENABLED_STATE_DEFAULT && on == (name == "MainActivity")) return
      pm.setComponentEnabledSetting(part, state, PackageManager.DONT_KILL_APP)
    }
    try {
      // The new one first: Konvert is never missing from the Home Screen
      set(names.getValue(color), true)
      names.filterKeys { it != color }.values.forEach { set(it, false) }
    } catch (e: Exception) {
      Log.w("Konvert", "icon", e)
    }
  }
}
