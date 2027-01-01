package com.margelo.nitro.app.t3platform

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import com.t3tools.talkie.TalkieCentral

object AndroidTalkie : DefaultLifecycleObserver {
  private var app: Context? = null
  private var central: TalkieCentral? = null
  private var listener: ((String) -> Unit)? = null
  private var launcher: ActivityResultLauncher<Array<String>>? = null
  private var pending: (() -> Unit)? = null

  fun attach(activity: ComponentActivity) {
    app = activity.applicationContext
    launcher = activity.activityResultRegistry.register(
      "t3_talkie_permissions", activity, ActivityResultContracts.RequestMultiplePermissions(),
    ) { finishRequest() }
    activity.lifecycle.addObserver(this)
  }

  override fun onResume(owner: LifecycleOwner) {
    if (pending != null) finishRequest() else central?.publish()
  }

  override fun onPause(owner: LifecycleOwner) {
    central?.stopTest()
  }

  override fun onDestroy(owner: LifecycleOwner) {
    launcher = null
    // Nitro retains its JS session when Android recreates the activity.
    if ((owner as Activity).isChangingConfigurations) return
    app = null
    pending = null
    listener = null
    central?.close()
    central = null
  }

  private fun session(context: Context) = central ?: TalkieCentral(context) { json ->
    listener?.invoke(json)
  }.also { central = it }

  fun setListener(next: ((String) -> Unit)?) {
    val context = app ?: return
    listener = next
    if (next != null) session(context).publish()
  }

  fun command(action: String, id: String) {
    val context = app ?: return
    if (pending != null) return
    val client = session(context)
    val permissions = when {
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && action == "scan" ->
        arrayOf(Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT)
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && action == "connect" ->
        arrayOf(Manifest.permission.BLUETOOTH_CONNECT)
      action == "scan" -> arrayOf(Manifest.permission.ACCESS_FINE_LOCATION)
      else -> emptyArray()
    }
    val request = launcher
    val granted = permissions.all { context.checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED }
    if (request == null || granted) {
      client.command(action, id)
      return
    }
    pending = { client.command(action, id) }
    try {
      request.launch(permissions)
    } catch (_: RuntimeException) {
      finishRequest()
    }
  }

  private fun finishRequest() {
    val run = pending
    pending = null
    run?.invoke()
  }
}
