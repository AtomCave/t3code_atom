package com.t3tools.talkie

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.BluetoothStatusCodes
import android.bluetooth.le.BluetoothLeScanner
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.location.LocationManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.ParcelUuid
import android.os.SystemClock
import android.provider.Settings
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject

private val SERVICE = UUID.fromString("5f410000-f7c1-4aaa-a4f4-d0c21be70001")
private val UP = UUID.fromString("5f410001-f7c1-4aaa-a4f4-d0c21be70001")
private val DOWN = UUID.fromString("5f410002-f7c1-4aaa-a4f4-d0c21be70001")
private val CCCD = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb")
private const val SAVED = "readyAddress"
private const val ASR = "asrUrl"
private const val THRESHOLD = "micThreshold"
private const val MIN_MTU = 166 + 3
private const val MAX_DEVICES = 24
private val CAPTION_INTERRUPTS = setOf("startMic", "startRecording", "playTest", "playMusic")

@SuppressLint("MissingPermission")
class TalkieCentral(context: Context, private val emit: (String) -> Unit) {
  private enum class Step { CONNECT, MTU, SERVICES, BOND, SUBSCRIBE, HELLO, READY, CONNECTED }

  private val app = context.applicationContext
  private val main = Handler(Looper.getMainLooper())
  private val prefs = app.getSharedPreferences("T3Talkie", Context.MODE_PRIVATE)
  private val devices = linkedMapOf<String, Int>()
  private var savedId = prefs.getString(SAVED, "").orEmpty().takeIf {
    BluetoothAdapter.checkBluetoothAddress(it)
  }.orEmpty()
  private var status = "idle"
  private var activeId = ""
  private var scan: Pair<BluetoothLeScanner, ScanCallback>? = null
  private var gatt: BluetoothGatt? = null
  private var step = Step.CONNECT
  private var ready = false
  private var watching = false
  private var timer: Runnable? = null
  private var speaker: TalkieSpeakerTest? = null
  private var threshold = prefs.getInt(THRESHOLD, -38).coerceIn(-65, -10)
  private var asr = prefs.getString(ASR, "").orEmpty().takeIf(TalkieAsr::valid).orEmpty()
  private var micTimer: Runnable? = null
  private val captionPackets = ArrayDeque<ByteArray>()
  private var captionWriting = false
  private var afterCaption: String? = null
  private var deferredMic: String? = null
  private val captionTimeout = Runnable { finish("timeout") }
  private val mic = TalkieMicTest(
    send = ::sendMic,
    schedule = { delay, task ->
      cancelMicTimer()
      micTimer = Runnable { checked(false) { task() } }.also { main.postDelayed(it, delay) }
    },
    cancelTimer = ::cancelMicTimer,
    now = SystemClock::elapsedRealtime,
    disconnect = { finish("timeout") },
    publish = { snapshot() },
    post = { task -> main.post { task() } },
    onTranscript = ::showCaption,
    onStatus = { status -> display(listOf("ASR:$status".toByteArray())) },
    onButtonStopped = { speaker?.received("CANCEL") },
  )

  private fun sendMic(command: String) {
    // A hardware press can interrupt the last display or speaker write before its GATT ack.
    if (captionWriting || speaker?.writing == true) deferredMic = command
    else checked(false) { gatt?.let { write(it, command.toByteArray(), false) } }
  }

  private fun showCaption(text: String) {
    if (step != Step.CONNECTED || speaker?.busy != false || mic.active) return
    display(TalkieCaption.packets(text))
  }

  private fun display(packets: List<ByteArray>) {
    if (step != Step.CONNECTED || speaker?.busy != false) return
    captionPackets.clear()
    captionPackets.addAll(packets)
    if (!captionWriting) checked(false) { nextCaptionPacket() }
  }

  private fun nextCaptionPacket() {
    main.removeCallbacks(captionTimeout)
    captionWriting = false
    val link = gatt ?: return
    val resume = afterCaption
    afterCaption = null
    if (resume != null) return command(resume, activeId)
    val data = captionPackets.removeFirstOrNull() ?: return
    captionWriting = true
    main.postDelayed(captionTimeout, 2500)
    write(link, data, false)
  }

  private fun interruptCaption() {
    captionPackets.clear()
    afterCaption = null
  }

  private fun cancelMicTimer() {
    micTimer?.let { main.removeCallbacks(it) }
    micTimer = null
  }

  fun publish() {
    if (watching) checked(scan != null) { snapshot() } else snapshot()
  }

  private fun snapshot(next: String = status) {
    status = next
    val items = JSONArray()
    for ((id, rssi) in devices) {
      items.put(JSONObject().put("id", id).put("rssi", rssi))
    }
    val json = JSONObject().put("status", status).put("devices", items)
      .put("savedId", savedId).put("activeId", activeId)
      .put("mic", JSONObject()
        .put("configured", asr.isNotEmpty()).put("url", asr)
        .put("threshold", threshold).put("level", mic.level)
        .put("durationMs", mic.durationMs).put("phase", mic.phase).put("manual", mic.manual)
        .put("text", mic.text).put("issue", mic.issue))
    speaker?.let {
      json.put("audio", JSONObject()
        .put("volume", it.volume)
        .put("playback", it.state.name.lowercase())
        .put("track", it.track.name.lowercase()))
    }
    emit(json.toString())
  }

  fun command(action: String, id: String) {
    // A new audio operation supersedes the image, but its in-flight ATT write still needs an ack.
    if (captionWriting && id == activeId && action in CAPTION_INTERRUPTS) {
      captionPackets.clear()
      afterCaption = action
      return
    }
    if ((action == "stopMic" || action == "stopTest") && (id.isEmpty() || id == activeId)) {
      afterCaption = null
    }
    when (action) {
      "scan" -> checked(true) { adapter ->
        if (scan != null || gatt != null) return@checked snapshot()
        devices.clear()
        startScan(adapter)
      }
      "stop" -> if (scan != null) checked(true) {
        finish(if (devices.isEmpty()) "idle" else "found")
      } else publish()
      "connect" -> checked(false) { adapter ->
        if (id.isEmpty() || (id != savedId && id !in devices)) {
          return@checked if (watching) snapshot() else snapshot("notFound")
        }
        if (id == activeId) return@checked snapshot()
        close()
        watch()
        activeId = id
        val device = adapter.getRemoteDevice(id)
        gatt = device.connectGatt(app, false, callbacks, BluetoothDevice.TRANSPORT_LE)
        if (gatt == null) return@checked finish("failed")
        advance(Step.CONNECT)
      }
      "disconnect" -> finish("idle")
      "playTest", "playMusic" -> if (id == activeId && speaker != null && !mic.active) checked(false) {
        speaker?.play(
          if (action == "playMusic") TalkieSpeakerTest.Track.MUSIC else TalkieSpeakerTest.Track.VOICE
        )
      }
      "stopTest" -> if (id.isEmpty() || id == activeId) stopSpeaker()
      "startMic", "startRecording" -> if (id == activeId && speaker?.busy == false) checked(false) {
        mic.start(asr, manual = action == "startRecording")
      }
      "finishRecording" -> if (id == activeId && mic.manual) checked(false) { mic.finishRecording() }
      "stopMic" -> if ((id.isEmpty() || id == activeId) && mic.active) checked(false) {
        mic.cancel()
      }
      "micThreshold" -> id.toIntOrNull()?.takeIf { it in -65..-10 }?.let {
        threshold = it
        prefs.edit().putInt(THRESHOLD, it).apply()
        snapshot()
      }
      "clearMic" -> if (!mic.active) {
        mic.reset()
        showCaption("")
        snapshot()
      }
      "saveAsr", "clearAsr" -> if (!mic.active) {
        if (mic.text.isNotEmpty()) showCaption("")
        val url = if (action == "clearAsr") "" else id.trim()
        if (action == "saveAsr" && !TalkieAsr.valid(url)) mic.reset("invalid")
        else {
          asr = url
          prefs.edit().putString(ASR, url).apply()
          mic.reset()
        }
        snapshot()
      }
      "testVolume" -> if (speaker != null) checked(false) {
        id.toIntOrNull()?.let { speaker?.adjust(it) }
      }
      "forget" -> {
        val disconnect = savedId.isNotEmpty() && savedId == activeId
        savedId = ""
        prefs.edit().remove(SAVED).apply()
        if (disconnect || !watching) finish("idle") else publish()
      }
    }
  }

  private fun stopSpeaker() {
    if (speaker?.state == TalkieSpeakerTest.State.PLAYING) checked(false) { speaker?.stop() }
  }

  fun stopTest() {
    afterCaption = null
    stopSpeaker()
    if (mic.active) checked(false) { mic.cancel() }
  }

  fun close() {
    cancelTimer()
    main.removeCallbacks(captionTimeout)
    interruptCaption()
    captionWriting = false
    deferredMic = null
    mic.reset()
    speaker?.close()
    speaker = null
    val previous = gatt
    gatt = null
    activeId = ""
    step = Step.CONNECT
    ready = false
    status = "idle"
    val scanning = scan
    scan = null
    if (watching) {
      watching = false
      app.unregisterReceiver(receiver)
    }
    if (scanning != null) runCatching { scanning.first.stopScan(scanning.second) }
    if (previous != null) {
      runCatching { previous.disconnect() }
      runCatching { previous.close() }
    }
  }

  private fun finish(reason: String) {
    close()
    snapshot(reason)
  }

  private fun allowed(permission: String) =
    app.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED

  @Suppress("DEPRECATION")
  private fun locationEnabled(): Boolean = if (Build.VERSION.SDK_INT >= 28) {
    app.getSystemService(LocationManager::class.java)?.isLocationEnabled == true
  } else {
    Settings.Secure.getInt(app.contentResolver, Settings.Secure.LOCATION_MODE, 0) !=
      Settings.Secure.LOCATION_MODE_OFF
  }

  private fun checked(scanning: Boolean, action: (BluetoothAdapter) -> Unit) {
    try {
      val permitted = if (Build.VERSION.SDK_INT >= 31) {
        allowed(Manifest.permission.BLUETOOTH_CONNECT) &&
          (!scanning || allowed(Manifest.permission.BLUETOOTH_SCAN))
      } else {
        !scanning || allowed(Manifest.permission.ACCESS_FINE_LOCATION)
      }
      if (!permitted) return finish("permission")
      val adapter = app.getSystemService(BluetoothManager::class.java)?.adapter
      when {
        adapter == null || !app.packageManager.hasSystemFeature(PackageManager.FEATURE_BLUETOOTH_LE) ->
          finish("unsupported")
        !adapter.isEnabled -> finish("bluetoothOff")
        scanning && Build.VERSION.SDK_INT < 31 && !locationEnabled() -> finish("locationOff")
        else -> action(adapter)
      }
    } catch (_: SecurityException) {
      finish("permission")
    } catch (_: IllegalStateException) {
      finish("failed")
    } catch (_: IllegalArgumentException) {
      finish("failed")
    }
  }

  private fun cancelTimer() {
    timer?.let { main.removeCallbacks(it) }
    timer = null
  }

  private fun schedule(delay: Long, action: () -> Unit) {
    cancelTimer()
    timer = Runnable { checked(scan != null) { action() } }.also { main.postDelayed(it, delay) }
  }

  private fun startScan(adapter: BluetoothAdapter) {
    val scanner = adapter.bluetoothLeScanner ?: return finish("bluetoothOff")
    val filter = ScanFilter.Builder().setServiceUuid(ParcelUuid(SERVICE)).build()
    val settings = ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build()
    val callback = object : ScanCallback() {
      override fun onScanResult(callbackType: Int, result: ScanResult) {
        main.post {
          if (scan?.second !== this) return@post
          checked(true) {
            val id = result.device.address
            if (id in devices) return@checked
            devices[id] = result.rssi
            if (devices.size >= MAX_DEVICES) finish("found") else snapshot()
          }
        }
      }

      override fun onScanFailed(errorCode: Int) {
        main.post {
          if (scan?.second === this) checked(true) {
            finish(if (errorCode == ScanCallback.SCAN_FAILED_FEATURE_UNSUPPORTED) "unsupported" else "failed")
          }
        }
      }
    }
    watch()
    scan = scanner to callback
    scanner.startScan(listOf(filter), settings, callback)
    schedule(12_000) { finish(if (devices.isEmpty()) "notFound" else "found") }
    snapshot("scanning")
  }

  @SuppressLint("UnspecifiedRegisterReceiverFlag")
  private fun watch() {
    val filter = IntentFilter(BluetoothAdapter.ACTION_STATE_CHANGED).apply {
      addAction(BluetoothDevice.ACTION_BOND_STATE_CHANGED)
    }
    if (Build.VERSION.SDK_INT >= 33) {
      // The Bluetooth system app sends these protected broadcasts from a separate UID.
      app.registerReceiver(receiver, filter, Context.RECEIVER_EXPORTED)
    } else {
      app.registerReceiver(receiver, filter)
    }
    watching = true
  }

  private val receiver = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      if (!watching) return
      checked(scan != null) {
        val link = gatt ?: return@checked
        if (intent.action != BluetoothDevice.ACTION_BOND_STATE_CHANGED) return@checked
        @Suppress("DEPRECATION")
        val device = intent.getParcelableExtra<BluetoothDevice>(BluetoothDevice.EXTRA_DEVICE)
        if (device != link.device) return@checked
        when (link.device.bondState) {
          BluetoothDevice.BOND_NONE -> finish("pairingFailed")
          BluetoothDevice.BOND_BONDING -> if (step != Step.CONNECTED) advance(step)
          BluetoothDevice.BOND_BONDED -> {
            if (step == Step.BOND) subscribe(link)
            else if (status == "pairing") advance(step)
          }
        }
      }
    }
  }

  private fun advance(next: Step) {
    step = next
    // The firmware may initiate authentication as soon as the link opens, before discovery.
    val pairing = next == Step.BOND || gatt?.device?.bondState == BluetoothDevice.BOND_BONDING
    schedule(if (pairing) 75_000 else if (next == Step.CONNECT) 25_000 else 15_000) {
      finish("timeout")
    }
    val nextStatus = when {
      pairing -> "pairing"
      next == Step.SUBSCRIBE || next == Step.HELLO || next == Step.READY -> "handshake"
      else -> "connecting"
    }
    if (status != nextStatus) snapshot(nextStatus)
  }

  private fun onLink(link: BluetoothGatt, action: () -> Unit) {
    main.post { if (gatt === link) checked(false) { action() } }
  }

  private val callbacks = object : BluetoothGattCallback() {
    override fun onConnectionStateChange(link: BluetoothGatt, status: Int, newState: Int) = onLink(link) {
      if (newState == BluetoothProfile.STATE_DISCONNECTED || status != BluetoothGatt.GATT_SUCCESS) {
        val reason = when {
          step == Step.CONNECTED -> "lost"
          Build.VERSION.SDK_INT >= 35 && status == BluetoothGatt.GATT_CONNECTION_TIMEOUT -> "timeout"
          this@TalkieCentral.status == "pairing" ||
            status == BluetoothGatt.GATT_INSUFFICIENT_AUTHENTICATION -> "pairingFailed"
          else -> "failed"
        }
        finish(reason)
      } else if (newState == BluetoothProfile.STATE_CONNECTED && step == Step.CONNECT) {
        advance(Step.MTU)
        if (!link.requestMtu(247)) finish("failed")
      }
    }

    override fun onMtuChanged(link: BluetoothGatt, mtu: Int, status: Int) = onLink(link) {
      if (step != Step.MTU) return@onLink
      if (status != BluetoothGatt.GATT_SUCCESS) return@onLink finish("failed")
      if (mtu < MIN_MTU) return@onLink finish("incompatible")
      advance(Step.SERVICES)
      if (!link.discoverServices()) finish("failed")
    }

    override fun onServicesDiscovered(link: BluetoothGatt, status: Int) = onLink(link) {
      if (step != Step.SERVICES) return@onLink
      if (status != BluetoothGatt.GATT_SUCCESS) return@onLink finish("failed")
      val service = link.getService(SERVICE) ?: return@onLink finish("incompatible")
      val up = service.getCharacteristic(UP) ?: return@onLink finish("incompatible")
      val down = service.getCharacteristic(DOWN) ?: return@onLink finish("incompatible")
      if (up.properties and BluetoothGattCharacteristic.PROPERTY_NOTIFY == 0 ||
        down.properties and BluetoothGattCharacteristic.PROPERTY_WRITE == 0 ||
        up.getDescriptor(CCCD) == null
      ) return@onLink finish("incompatible")
      if (link.device.bondState == BluetoothDevice.BOND_BONDED) return@onLink subscribe(link)
      advance(Step.BOND)
      if (link.device.bondState == BluetoothDevice.BOND_NONE && !link.device.createBond() &&
        link.device.bondState == BluetoothDevice.BOND_NONE
      ) finish("pairingFailed")
    }

    override fun onDescriptorWrite(link: BluetoothGatt, descriptor: BluetoothGattDescriptor, status: Int) =
      onLink(link) {
        if (step != Step.SUBSCRIBE || descriptor.uuid != CCCD || descriptor.characteristic.uuid != UP) {
          return@onLink
        }
        if (writeSucceeded(link, status)) hello(link)
      }

    override fun onCharacteristicWrite(
      link: BluetoothGatt,
      characteristic: BluetoothGattCharacteristic,
      status: Int
    ) = onLink(link) {
      if (characteristic.uuid != DOWN) return@onLink
      if (!writeSucceeded(link, status)) return@onLink
      if (step == Step.CONNECTED) {
        if (captionWriting) nextCaptionPacket()
        else if (speaker?.writing == true) speaker?.written()
        else mic.written()
        deferredMic?.let {
          deferredMic = null
          sendMic(it)
        }
      } else if (step == Step.HELLO) {
        if (ready) connected(link) else advance(Step.READY)
      }
    }

    @Deprecated("Used on Android 12 and earlier")
    override fun onCharacteristicChanged(link: BluetoothGatt, characteristic: BluetoothGattCharacteristic) {
      @Suppress("DEPRECATION")
      val value = characteristic.value ?: return
      notification(link, characteristic, value)
    }

    override fun onCharacteristicChanged(
      link: BluetoothGatt,
      characteristic: BluetoothGattCharacteristic,
      value: ByteArray
    ) = notification(link, characteristic, value)
  }

  private fun notification(link: BluetoothGatt, characteristic: BluetoothGattCharacteristic, value: ByteArray) {
    if (characteristic.uuid != UP || value.isEmpty()) return
    if (value.size > 16 || value[0] == 0xa0.toByte()) {
      main.post { if (link === gatt && step == Step.CONNECTED) mic.frame(value, threshold) }
      return
    }
    val message = value.toString(Charsets.US_ASCII)
    onLink(link) {
      if (step == Step.CONNECTED) {
        if (message == "START" || message == "BREAK") interruptCaption()
        speaker?.received(message)
        mic.received(message, asr)
      } else if (message == "READY") {
        // Some phones deliver the notification before acknowledging the HELLO write.
        if (step == Step.HELLO) ready = true
        else if (step == Step.READY) connected(link)
      }
    }
  }

  private fun connected(link: BluetoothGatt) {
    if (link.device.bondState != BluetoothDevice.BOND_BONDED) return finish("pairingFailed")
    cancelTimer()
    step = Step.CONNECTED
    savedId = activeId
    prefs.edit().putString(SAVED, savedId).apply()
    speaker = TalkieSpeakerTest(
      open = { app.assets.open(it) },
      now = SystemClock::uptimeMillis,
      send = { data, streaming ->
        schedule(2_000) { finish("timeout") }
        write(link, data, streaming)
      },
      schedule = ::schedule,
      cancelTimer = ::cancelTimer,
      publish = { snapshot() },
    )
    snapshot("connected")
  }

  private fun writeSucceeded(link: BluetoothGatt, result: Int): Boolean {
    if (link.device.bondState != BluetoothDevice.BOND_BONDED ||
      result == BluetoothGatt.GATT_INSUFFICIENT_AUTHENTICATION ||
      result == BluetoothGatt.GATT_INSUFFICIENT_ENCRYPTION
    ) {
      finish("pairingFailed")
    } else if (result != BluetoothGatt.GATT_SUCCESS) {
      finish("failed")
    } else return true
    return false
  }

  @android.annotation.TargetApi(33)
  private fun sent(code: Int) {
    when (code) {
      BluetoothStatusCodes.SUCCESS -> Unit
      BluetoothStatusCodes.ERROR_MISSING_BLUETOOTH_CONNECT_PERMISSION,
      BluetoothStatusCodes.ERROR_BLUETOOTH_NOT_ALLOWED -> finish("permission")
      BluetoothStatusCodes.ERROR_BLUETOOTH_NOT_ENABLED -> finish("bluetoothOff")
      else -> finish("failed")
    }
  }

  @Suppress("DEPRECATION")
  private fun subscribe(link: BluetoothGatt) {
    val up = link.getService(SERVICE)?.getCharacteristic(UP) ?: return finish("incompatible")
    val cccd = up.getDescriptor(CCCD) ?: return finish("incompatible")
    advance(Step.SUBSCRIBE)
    if (!link.setCharacteristicNotification(up, true)) return finish("failed")
    val enable = BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
    if (Build.VERSION.SDK_INT >= 33) {
      sent(link.writeDescriptor(cccd, enable))
    } else {
      cccd.value = enable
      if (!link.writeDescriptor(cccd)) finish("failed")
    }
  }

  private fun hello(link: BluetoothGatt) {
    advance(Step.HELLO)
    write(link, "HELLO".toByteArray(), false)
  }

  @Suppress("DEPRECATION")
  private fun write(link: BluetoothGatt, value: ByteArray, streaming: Boolean) {
    val down = link.getService(SERVICE)?.getCharacteristic(DOWN) ?: return finish("incompatible")
    val type = if (streaming && down.properties and BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE != 0) {
      BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE
    } else BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT
    if (Build.VERSION.SDK_INT >= 33) {
      sent(link.writeCharacteristic(down, value, type))
    } else {
      down.writeType = type
      down.value = value
      if (!link.writeCharacteristic(down)) finish("failed")
    }
  }
}
