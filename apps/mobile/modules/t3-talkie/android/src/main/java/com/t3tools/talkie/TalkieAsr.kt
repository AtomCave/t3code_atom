package com.t3tools.talkie

/** One outstanding recording. Only the paired desktop's matching result can finish it. */
internal class TalkieAsr(private val send: (String, ByteArray) -> Unit) {
  private var pending = ""
  private var reply: ((String, String) -> Unit)? = null

  fun transcribe(id: String, pcm: ByteArray, complete: (String, String) -> Unit): () -> Unit {
    require(id.isNotEmpty() && pcm.isNotEmpty() && pcm.size % 2 == 0 && pcm.size <= RECORD_SECONDS * 32000)
    pending = id
    reply = complete
    send(id, pcm)
    return { if (pending == id) clear() }
  }

  fun finish(id: String, text: String, issue: String) {
    if (id != pending) return
    val callback = reply ?: return
    clear()
    val trimmed = text.trim()
    when {
      issue.isNotEmpty() -> callback("", issue)
      trimmed.isEmpty() -> callback("", "noSpeech")
      else -> callback(trimmed, "")
    }
  }

  private fun clear() {
    pending = ""
    reply = null
  }
}
