package com.t3tools.talkie

/** Captures one button press (START/END) or one app-initiated test (MIC:ON/MIC:OFF). */
internal class TalkieMicTest(
  private val send: (String) -> Unit,
  private val schedule: (Long, () -> Unit) -> Unit,
  private val cancelTimer: () -> Unit,
  private val now: () -> Long,
  private val disconnect: () -> Unit,
  private val publish: () -> Unit,
  private val post: (() -> Unit) -> Unit,
  private val onTranscript: (String) -> Unit = {},
  private val onButtonTranscript: (String) -> Unit = {},
  private val onStatus: (String) -> Unit = {},
  private val onButtonStopped: () -> Unit = {},
  private val transcribe: (String, ByteArray, (String, String) -> Unit) -> (() -> Unit),
) {
  private enum class End { PHRASE, CANCEL, FAILURE, UNSUPPORTED }

  private var gate: TalkieMicGate? = null
  private var pending: String? = null
  private var opened = false
  private var button = false
  private var abortSent = false
  private var stopped = false
  private var ending: End? = null
  private var started = 0L
  private var lastFrame = 0L
  private var lastUpdate = 0L
  private var requestId = ""
  private var cancelUpload: (() -> Unit)? = null
  private var generation = 0

  val active get() = gate != null || phase == "transcribing"
  val manual get() = !button && gate?.manual == true
  val level get() = gate?.level ?: -90
  var phase = "idle"
    private set
  var durationMs = 0
    private set
  var text = ""
    private set
  var issue = ""
    private set

  fun reset(problem: String = "") {
    generation++
    cancelUpload?.invoke()
    cancelUpload = null
    cancelTimer()
    gate = null
    pending = null
    opened = false
    button = false
    abortSent = false
    stopped = false
    ending = null
    phase = if (problem.isEmpty()) "idle" else "error"
    text = ""
    issue = problem
    durationMs = 0
  }

  fun start(id: String, manual: Boolean = false) {
    if (active) return
    reset()
    requestId = id
    gate = TalkieMicGate(manual)
    phase = "starting"
    publish()
    write("MIC")
  }

  private fun write(command: String) {
    if (command == "ABORT") {
      if (abortSent) return
      abortSent = true
    }
    pending = command
    schedule(2_500, disconnect)
    send(command)
  }

  fun written(): Boolean {
    val command = pending ?: return false
    pending = null
    if (stopped || (command == "ABORT" && (!opened || button))) finish()
    else if (command == "MIC") {
      if (opened) watch()
      else schedule(2_500) { end(End.UNSUPPORTED) }
    }
    return true
  }

  private fun watch() {
    if (ending != null) return write("ABORT")
    schedule(2_000) {
      val time = now()
      if (time - lastFrame >= 2_000 || time - started >= 62_000) end(End.FAILURE)
      else watch()
    }
  }

  private fun open() {
    opened = true
    started = now()
    lastFrame = started
    lastUpdate = started
    phase = if (gate?.manual == true) "capturing" else "listening"
    publish()
    if (pending == null) watch()
  }

  fun received(message: String, buttonId: String? = null) {
    if (message == "START" && buttonId != null && pending == null) {
      reset()
      requestId = buttonId
      button = true
      gate = TalkieMicGate(manual = true)
      return open()
    }
    val input = gate ?: return
    if (button && message.startsWith("END:")) {
      stopped = true
      if (ending == null) {
        ending = if (input.packets > 0 && message == "END:${input.packets}") End.PHRASE else End.FAILURE
      }
      if (pending == null) finish()
      return
    }
    when (message) {
      "MIC:ON" -> if (!opened && !stopped) open()
      "MIC:OFF", "START", "BREAK", "CANCEL" -> {
        stopped = true
        if (ending != End.CANCEL) {
          if (message != "MIC:OFF" || !opened || button) ending = End.FAILURE
          else if (ending == null && input.nearDeadline) ending = End.PHRASE
        }
        if (pending == null) finish()
      }
    }
  }

  fun frame(data: ByteArray, threshold: Int) {
    val input = gate ?: return
    if (!opened || stopped || ending != null) return
    if (input.atLimit) return end(End.FAILURE)
    lastFrame = now()
    val done = try {
      input.accept(data, threshold)
    } catch (_: IllegalArgumentException) {
      return end(End.FAILURE)
    }
    durationMs = input.durationMs
    // At 3,000 packets the device closes the stream itself. Wait for END:n or MIC:OFF.
    if (input.atLimit) return publish()
    if (done) return end(End.PHRASE)
    val next = if (input.capturing) "capturing" else "listening"
    if (lastFrame - lastUpdate >= 100 || phase != next) {
      lastUpdate = lastFrame
      phase = next
      publish()
    }
  }

  private fun end(reason: End) {
    if (ending != End.CANCEL) ending = reason
    if (pending == null) write("ABORT")
  }

  fun finishRecording() {
    if (manual && opened && !stopped && ending == null) end(End.PHRASE)
  }

  fun cancel() {
    if (gate != null) {
      // MIC may still be queued on the peripheral. Wait for MIC:ON before sending ABORT.
      ending = End.CANCEL
      if (pending == null && opened && !stopped) write("ABORT")
    } else if (phase == "transcribing") {
      reset()
      onTranscript("")
      publish()
    }
  }

  private fun finish() {
    cancelTimer()
    val input = gate ?: return
    gate = null
    val fromButton = button
    if (button) onButtonStopped()
    button = false
    when (ending) {
      End.CANCEL -> reset()
      End.UNSUPPORTED -> reset("unsupported")
      End.FAILURE -> reset("capture")
      // An unexpected early stop must never submit a partial recording.
      null -> reset(if (input.capturing) "capture" else "quiet")
      End.PHRASE -> {
        val pcm = input.finish()
        durationMs = input.durationMs
        if (pcm.isEmpty()) reset("quiet")
        else if (requestId.isEmpty()) phase = "done"
        else {
          phase = "transcribing"
          val session = generation
          onStatus("BUSY")
          cancelUpload = transcribe(requestId, pcm) { result, problem ->
            post {
              if (session != generation || phase != "transcribing") return@post
              cancelUpload = null
              text = result
              issue = problem
              phase = if (problem.isEmpty()) "done" else "error"
              publish()
              if (problem.isEmpty() && result.isNotBlank()) {
                onTranscript(result)
                if (fromButton) onButtonTranscript(result)
              } else onStatus(if (problem == "noSpeech") "QUIET" else "FAIL")
            }
          }
        }
      }
    }
    if (phase == "done" && requestId.isEmpty()) onStatus("NONE")
    if (phase == "error") onStatus(if (issue == "quiet") "QUIET" else "FAIL")
    publish()
  }
}
