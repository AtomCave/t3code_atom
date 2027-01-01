package com.t3tools.talkie

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class TalkieMicSessionTest {
  private val writes = mutableListOf<String>()
  private val uploads = mutableListOf<(String, String) -> Unit>()
  private val lengths = mutableListOf<Int>()
  private val statuses = mutableListOf<String>()
  private val buttonMessages = mutableListOf<String>()
  private val captions = mutableListOf<String>()
  private var cancelled = false
  private val mic = TalkieMicTest(
    send = { writes.add(it) },
    schedule = { _, _ -> },
    cancelTimer = {},
    now = { 0L },
    disconnect = { error("Unexpected disconnect") },
    publish = {},
    post = { it() },
    onButtonTranscript = { buttonMessages.add(it) },
    onTranscript = { captions.add(it) },
    onStatus = { statuses.add(it) },
    transcribe = { _, pcm, complete ->
      check(pcm.isNotEmpty())
      lengths.add(pcm.size)
      uploads.add(complete)
      return@TalkieMicTest { cancelled = true }
    },
  )

  private fun frames(count: Int) {
    repeat(count) { n ->
      mic.frame(ByteArray(166).apply {
        this[0] = 0xa0.toByte()
        this[1] = n.toByte()
        this[2] = (n shr 8).toByte()
      }, -10)
    }
  }

  @Test
  fun physicalButtonSubmitsOnceAfterTheMatchingEndAndDiscardsStaleResults() {
    mic.received("START", "recording")
    frames(3000)
    assertEquals("capturing", mic.phase)
    assertFalse(mic.manual)
    assertEquals(60000, mic.durationMs)
    assertTrue(uploads.isEmpty())
    assertTrue(statuses.isEmpty())
    assertTrue(writes.isEmpty())
    mic.received("END:3000")
    mic.received("END:3000")
    assertEquals(listOf(1920000), lengths)
    assertEquals(listOf("BUSY"), statuses)
    mic.received("START", "recording")
    uploads.first()("old", "")
    assertTrue(captions.isEmpty())
    frames(30)
    mic.received("END:30")
    uploads.last()("new", "")
    assertEquals(listOf("new"), captions)
    speak()
    pause()
    mic.received("MIC:OFF")
    mic.written()
    uploads.last()("test", "")
    assertEquals(listOf("new", "test"), captions)
    assertEquals(listOf("new"), buttonMessages)
  }

  @Test
  fun missingButtonFramesCancelAndUnconfiguredAsrNeverUpload() {
    mic.received("START", "recording")
    frames(12)
    mic.received("END:13")
    assertEquals("capture", mic.issue)
    mic.received("START", "recording")
    frames(12)
    mic.cancel()
    assertEquals(listOf("ABORT"), writes)
    mic.written()
    assertFalse(mic.active)
    mic.received("END:12")
    mic.received("START", "")
    frames(12)
    mic.received("END:12")
    assertTrue(uploads.isEmpty())
    assertEquals(listOf("FAIL", "NONE"), statuses)
  }

  @Test
  fun deviceDeadlineClosesManualRecordingWithoutAnExtraAbort() {
    for (count in listOf(2997, 3000)) {
      mic.start("recording", manual = true)
      mic.written()
      mic.received("MIC:ON")
      frames(count)
      mic.received("MIC:OFF")
      assertEquals(count * 640, lengths.last())
      uploads.last()("", "network")
      assertEquals("FAIL", statuses.last())
    }
    assertEquals(listOf("MIC", "MIC"), writes)
  }

  private fun speak(id: String = "recording") {
    mic.start(id)
    mic.received("MIC:ON")
    assertTrue(mic.written())
    val data = File("src/main/assets/talkie/welcome.adpcm").readBytes()
    for (i in data.indices step 166) mic.frame(data.copyOfRange(i, i + 166), -38)
    assertEquals("capturing", mic.phase)
  }

  private fun pause() {
    val start = TalkieSpeakerTest.Track.VOICE.frameCount
    repeat(35) { offset ->
      val frame = ByteArray(166)
      frame[0] = 0xa0.toByte()
      frame[1] = (start + offset).toByte()
      mic.frame(frame, -38)
    }
    assertEquals("ABORT", writes.last())
  }

  @Test
  fun onlyACompletePhraseWithAnIdCanStartTranscription() {
    speak("")
    pause()
    mic.written()
    mic.received("MIC:OFF")
    assertEquals("done", mic.phase)
    assertTrue(mic.durationMs > 0)
    assertTrue(uploads.isEmpty())
    speak()
    pause()
    mic.received("MIC:OFF")
    assertTrue(uploads.isEmpty())
    mic.written()
    uploads.single()("hello", "")
    assertEquals("hello", mic.text)
    assertFalse(mic.active)
  }

  @Test
  fun earlyStopTimeoutAndPttNeverUploadPartialSpeech() {
    mic.start("recording")
    mic.cancel()
    mic.written()
    mic.received("MIC:ON")
    mic.received("MIC:OFF")
    mic.written()
    assertEquals(listOf("MIC", "ABORT"), writes)
    assertEquals("idle", mic.phase)
    speak()
    mic.received("MIC:OFF")
    assertEquals("capture", mic.issue)
    speak()
    pause()
    mic.received("MIC:OFF")
    mic.received("START")
    mic.written()
    assertTrue(uploads.isEmpty())
  }

  @Test
  fun manualRecordingKeepsQuietFramesAndRequiresFinishOrTheTimeLimit() {
    mic.start("recording", manual = true)
    mic.written()
    mic.received("MIC:ON")
    assertTrue(mic.manual)
    assertEquals("capturing", mic.phase)
    repeat(50) { n ->
      mic.frame(ByteArray(166).apply { this[0] = 0xa0.toByte(); this[1] = n.toByte() }, -10)
    }
    assertEquals(1000, mic.durationMs)
    assertTrue(uploads.isEmpty())
    mic.finishRecording()
    mic.finishRecording()
    assertEquals(listOf("MIC", "ABORT"), writes)
    mic.written()
    mic.received("MIC:OFF")
    assertEquals(1000, mic.durationMs)
    uploads.single()("ok", "")
    assertFalse(mic.active)
    assertFalse(mic.manual)
  }

  @Test
  fun cancelDuringManualFinishDiscardsTheClip() {
    mic.start("recording", manual = true)
    mic.received("MIC:ON")
    repeat(12) { n ->
      mic.frame(ByteArray(166).apply { this[0] = 0xa0.toByte(); this[1] = n.toByte() }, -10)
    }
    mic.finishRecording()
    mic.cancel()
    mic.written()
    mic.received("MIC:OFF")
    mic.written()
    assertEquals("idle", mic.phase)
    assertTrue(uploads.isEmpty())
  }

  @Test
  fun cancellingAnUploadInvalidatesLateResultsEvenDuringTheNextRequest() {
    repeat(2) { n ->
      speak()
      pause()
      mic.written()
      mic.received("MIC:OFF")
      if (n == 0) mic.cancel()
    }
    assertTrue(cancelled)
    uploads.first()("stale", "")
    assertEquals("transcribing", mic.phase)
    assertEquals("", mic.text)
    uploads.last()("current", "")
    assertEquals("current", mic.text)
  }
}
