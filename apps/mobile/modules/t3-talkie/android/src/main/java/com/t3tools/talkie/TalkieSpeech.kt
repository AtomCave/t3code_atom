package com.t3tools.talkie

internal class TalkieReplyAudio {
  private val parts = ArrayDeque<ByteArray>()
  var buffering = false
    private set

  fun append(frames: ByteArray, more: Boolean) {
    parts.addLast(frames)
    buffering = more
  }

  fun clear() {
    parts.clear()
    buffering = false
  }

  fun take(): List<ByteArray>? {
    // CosyVoice can be slower than playback. No BLE stream may start on a partial reply.
    if (buffering || parts.isEmpty()) return null
    var count = 0
    return buildList {
      while (parts.isNotEmpty()) {
        val frames = parts.first().size / 166
        // Both the frame sequence and the final STOP count must fit a uint16.
        if (count + frames > 65535) break
        add(parts.removeFirst())
        count += frames
      }
    }
  }
}

internal fun validReplyAudio(audio: ByteArray): Boolean {
  if (audio.size !in 166..(45 * 50 * 166) || audio.size % 166 != 0) return false
  for (offset in audio.indices step 166) {
    val sequence = (audio[offset + 1].toInt() and 255) or ((audio[offset + 2].toInt() and 255) shl 8)
    if (audio[offset] != 0xa0.toByte() || sequence != offset / 166 ||
      audio[offset + 5].toInt() !in 0..88) return false
  }
  return true
}
