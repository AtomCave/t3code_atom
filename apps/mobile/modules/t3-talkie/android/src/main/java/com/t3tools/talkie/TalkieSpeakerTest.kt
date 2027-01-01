package com.t3tools.talkie

import java.io.DataInputStream
import java.io.IOException
import java.io.InputStream
import java.io.SequenceInputStream
import java.util.Collections

/** Plays pre-encoded assets and synthesized replies over the same paced GATT stream. */
internal class TalkieSpeakerTest(
  private val open: (String) -> InputStream,
  private val now: () -> Long,
  private val send: (data: ByteArray, streaming: Boolean) -> Unit,
  private val schedule: (Long, () -> Unit) -> Unit,
  private val cancelTimer: () -> Unit,
  private val publish: () -> Unit,
  private val onReplyFinished: (Boolean) -> Unit = {},
) {
  // Pre-encoded 20 ms BLE packets, including the sequence number and IMA predictor.
  enum class Track(val asset: String, val frameCount: Int) {
    VOICE("talkie/welcome.adpcm", 94),
    MUSIC("talkie/neon-ride.adpcm", 4_500),
  }

  enum class State { IDLE, PLAYING, STOPPING, PLAYED, RECORDING, FAILED }
  private enum class Write { TEST, VOL, FRAME, STOP, ABORT }

  private var pending: Write? = null
  private var frameCount = 0
  var reply = false
    private set
  private var sequence = 0
  private var sentVolume = 0
  private var started = 0L
  private var draining = false
  private var stream: DataInputStream? = null
  var track = Track.VOICE
    private set
  var volume = 5
    private set
  var state = State.IDLE
    private set
  val writing get() = pending != null
  val busy get() = writing ||
    state == State.PLAYING || state == State.STOPPING || state == State.RECORDING

  private fun update(next: State) {
    state = next
    if (next != State.PLAYING) close()
    if (pending == null) cancelTimer()
    publish()
    if (reply) {
      if (next == State.PLAYED && !writing) onReplyFinished(true)
      if (next == State.FAILED || next == State.STOPPING) onReplyFinished(false)
    }
  }

  fun adjust(value: Int) {
    if (value !in 0..100 || value == volume) return
    volume = value
    when {
      value == 0 && state == State.PLAYING -> stop()
      state == State.PLAYED || state == State.FAILED -> update(State.IDLE)
      else -> publish()
    }
  }

  fun play(selected: Track = Track.VOICE, frames: List<ByteArray>? = null) {
    if (volume == 0 || busy) return
    reply = frames != null
    frameCount = frames?.sumOf { it.size / 166 } ?: selected.frameCount
    if (frameCount == 0) return update(State.FAILED)
    track = selected
    stream = try {
      val input = if (frames == null) open(track.asset).buffered()
        else SequenceInputStream(Collections.enumeration(frames.map { it.inputStream() }))
      DataInputStream(input)
    } catch (_: IOException) {
      return update(State.FAILED)
    }
    sequence = 0
    draining = false
    update(State.PLAYING)
    write(Write.TEST)
  }

  fun stop() {
    if (state != State.PLAYING) return
    update(State.STOPPING)
    if (pending == null) write(Write.ABORT)
  }

  fun close() {
    val current = stream ?: return
    stream = null
    runCatching { current.close() }
  }

  private fun write(kind: Write) {
    val packet = when (kind) {
      Write.TEST, Write.VOL -> {
        sentVolume = volume
        "${kind.name}:$sentVolume".toByteArray()
      }
      Write.FRAME -> {
        val frame = ByteArray(166)
        val source = stream ?: return
        try {
          source.readFully(frame)
        } catch (_: IOException) {
          update(State.FAILED)
          return write(Write.ABORT)
        }
        // Every part starts at zero and every IMA packet has its own predictor.
        if (reply) {
          frame[1] = sequence.toByte()
          frame[2] = (sequence ushr 8).toByte()
        }
        sequence++
        frame
      }
      Write.STOP -> "STOP:$sequence".toByteArray()
      else -> kind.name.toByteArray()
    }
    pending = kind
    send(packet, kind == Write.FRAME)
  }

  // Even a no-response write needs Android's local completion before the next GATT operation.
  fun written() {
    val kind = pending ?: return
    pending = null
    cancelTimer()
    if (reply && state == State.PLAYED && kind == Write.STOP) return onReplyFinished(true)
    if (state == State.STOPPING) {
      if (kind == Write.ABORT) update(State.IDLE) else write(Write.ABORT)
      return
    }
    if (state != State.PLAYING) return
    if (kind == Write.STOP) {
      schedule(2_000) { update(State.FAILED) }
      return
    }
    if (sequence == frameCount) {
      close()
      draining = true
      write(Write.STOP)
      return
    }
    // Prefill three frames. After a stall, rebase the clock instead of flooding the board's queue.
    val time = now()
    started = maxOf(started, time - sequence * 20L)
    val delay = started + (sequence - 2) * 20L - time
    if (delay > 0) schedule(delay, ::nextFrame) else nextFrame()
  }

  private fun nextFrame() {
    // Coalesce slider changes without racing an outstanding GATT write.
    write(if (volume != sentVolume) Write.VOL else Write.FRAME)
  }

  fun received(message: String) {
    when {
      message == "START" -> update(State.RECORDING)
      state == State.RECORDING && (message.startsWith("END:") || message == "CANCEL") ->
        update(State.IDLE)
      state != State.PLAYING -> return
      message == "BREAK" || message == "CANCEL" -> update(State.FAILED)
      // PLAYED can arrive before Android acknowledges STOP.
      message == "PLAYED" && draining -> update(State.PLAYED)
    }
  }
}
