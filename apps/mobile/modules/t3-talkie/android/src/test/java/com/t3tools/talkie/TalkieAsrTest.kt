package com.t3tools.talkie

import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Test

class TalkieAsrTest {
  @Test
  fun cancelledOrDuplicateRepliesCannotFinishAnotherPress() {
    val pcm = byteArrayOf(1, -128, -1, 127)
    val replies = mutableListOf<Pair<String, String>>()
    val asr = TalkieAsr { _, sent -> assertSame(pcm, sent) }
    val cancel = asr.transcribe("old", pcm) { text, error -> replies.add(text to error) }
    cancel()
    asr.transcribe("current", pcm) { text, error -> replies.add(text to error) }
    cancel()
    asr.finish("old", "stale", "")
    asr.finish("current", " 你好 ", "")
    asr.finish("current", "duplicate", "")
    assertEquals(listOf("你好" to ""), replies)
  }

  @Test
  fun emptyAndFailedResultsNeverSubmitText() {
    val asr = TalkieAsr { _, _ -> }
    val replies = mutableListOf<Pair<String, String>>()
    for (issue in listOf("", "network")) {
      asr.transcribe("id", byteArrayOf(0, 0)) { text, error -> replies.add(text to error) }
      asr.finish("id", if (issue.isEmpty()) " " else "ignored", issue)
    }
    assertEquals(listOf("" to "noSpeech", "" to "network"), replies)
  }
}
