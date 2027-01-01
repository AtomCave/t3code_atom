package com.t3tools.talkie

import kotlin.math.log10
import kotlin.math.roundToInt

internal const val RECORD_SECONDS = 60

/** One continuous MIC stream. Each BLE packet is a self-contained 20 ms IMA block. */
internal class TalkieMicGate(val manual: Boolean = false) {
  internal companion object {
    const val SAMPLES = 320
    const val PCM_BYTES = SAMPLES * 2
    const val FRAME_MS = 20
    const val ATTACK = 3
    const val HISTORY = 200 / FRAME_MS + ATTACK
    const val MIN_SPEECH = 160 / FRAME_MS
    const val RELEASE = 700 / FRAME_MS
    const val TAIL = 160 / FRAME_MS
    const val LIMIT = RECORD_SECONDS * 1000 / FRAME_MS
    internal val steps = intArrayOf(
      7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66,
      73, 80, 88, 97, 107, 118, 130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449,
      494, 544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272,
      2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493,
      10442, 11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767,
    )
    internal val indexChange = intArrayOf(-1, -1, -1, -1, 2, 4, 6, 8)
  }

  private val samples = IntArray(SAMPLES)
  private val history = ByteArray(HISTORY * PCM_BYTES)
  private var audio = ByteArray(0)
  private var sequence = 0
  private var frames = 0
  private var voiced = 0
  private var quiet = 0
  private var done = false
  private var db = -90

  val level: Int get() = db
  val durationMs: Int get() = frames * FRAME_MS
  val packets: Int get() = sequence
  val atLimit: Boolean get() = sequence >= LIMIT
  // The peripheral's wall-clock deadline may expire just before the last I2S block.
  val nearDeadline: Boolean get() = sequence >= LIMIT - 1000 / FRAME_MS
  val capturing: Boolean get() = frames > 0 && !done

  fun accept(frame: ByteArray, threshold: Int): Boolean {
    if (done) return false
    if (frame.size != 166 || frame[0] != 0xa0.toByte() ||
      ((frame[1].toInt() and 255) or ((frame[2].toInt() and 255) shl 8)) != sequence ||
      frame[5].toInt() !in steps.indices || (frame.last().toInt() and 0xf0) != 0
    ) {
      done = true
      frames = 0
      throw IllegalArgumentException("Invalid microphone packet at sequence $sequence")
    }
    val offset = (sequence % HISTORY) * PCM_BYTES
    db = decode(frame, offset)
    sequence++
    if (manual) {
      if (audio.isEmpty()) audio = ByteArray(LIMIT * PCM_BYTES)
      history.copyInto(audio, frames * PCM_BYTES, offset, offset + PCM_BYTES)
      frames++
      if (frames == LIMIT) complete()
      return done
    }
    val trigger = threshold.coerceIn(-65, -10)
    if (frames == 0) {
      voiced = if (db >= trigger) voiced + 1 else 0
      if (voiced < ATTACK) return false
      if (audio.isEmpty()) audio = ByteArray(LIMIT * PCM_BYTES)
      frames = minOf(HISTORY, sequence)
      val oldest = (sequence - frames) % HISTORY * PCM_BYTES
      val first = minOf(history.size - oldest, frames * PCM_BYTES)
      history.copyInto(audio, 0, oldest, oldest + first)
      history.copyInto(audio, first, 0, frames * PCM_BYTES - first)
      return false
    }

    history.copyInto(audio, frames * PCM_BYTES, offset, offset + PCM_BYTES)
    frames++
    if (db >= trigger) voiced++
    quiet = if (db < trigger - 3) quiet + 1 else 0
    if (frames < LIMIT && quiet < RELEASE) return false
    if (voiced < MIN_SPEECH && frames < LIMIT) {
      // A short bump must not end the test before the user speaks.
      frames = 0
      voiced = 0
      quiet = 0
      return false
    }
    complete()
    return true
  }

  private fun complete() {
    frames = when {
      manual -> if (frames < MIN_SPEECH) 0 else frames
      voiced < MIN_SPEECH -> 0
      else -> frames - maxOf(0, quiet - TAIL)
    }
    done = true
  }

  fun finish(): ByteArray {
    if (!done) complete()
    return audio.copyOf(frames * PCM_BYTES)
  }

  private fun decode(frame: ByteArray, offset: Int): Int {
    var predictor = (frame[3].toInt() and 255) or (frame[4].toInt() shl 8)
    var index = frame[5].toInt()
    samples[0] = predictor
    var sum = predictor
    for (i in 1 until SAMPLES) {
      val packed = frame[6 + (i - 1) / 2].toInt()
      val code = if (i % 2 == 1) packed and 15 else (packed ushr 4) and 15
      val step = steps[index]
      var delta = step shr 3
      if (code and 4 != 0) delta += step
      if (code and 2 != 0) delta += step shr 1
      if (code and 1 != 0) delta += step shr 2
      predictor = (predictor + if (code < 8) delta else -delta).coerceIn(-32768, 32767)
      index = (index + indexChange[code and 7]).coerceIn(0, steps.lastIndex)
      samples[i] = predictor
      sum += predictor
    }

    // Remove the mic's DC offset from both the meter and the PCM passed to recognition.
    val bias = (sum.toDouble() / SAMPLES).roundToInt()
    var energy = 0L
    for (i in samples.indices) {
      val sample = (samples[i] - bias).coerceIn(-32768, 32767)
      energy += sample.toLong() * sample
      history[offset + i * 2] = sample.toByte()
      history[offset + i * 2 + 1] = (sample shr 8).toByte()
    }
    if (energy == 0L) return -90
    return (10 * log10(energy / (SAMPLES * 32768.0 * 32768.0))).roundToInt().coerceIn(-90, 0)
  }
}
