package com.t3tools.talkie

import com.t3tools.talkie.TalkieSpeakerTest.State
import com.t3tools.talkie.TalkieSpeakerTest.Track
import java.io.File
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class TalkiePlaybackTest {
  private var time = 0L
  private var timer: (() -> Unit)? = null
  private val writes = mutableListOf<ByteArray>()
  private fun asset(track: Track) = File("src/main/assets", track.asset).readBytes()
  private val confirmations = mutableListOf<Boolean>()
  private val speaker = TalkieSpeakerTest(
    open = { File("src/main/assets", it).inputStream() },
    now = { time },
    send = { packet, _ -> writes.add(packet) },
    schedule = { delay, task ->
      timer = {
        time += delay
        task()
      }
    },
    cancelTimer = { timer = null },
    publish = {},
    onReplyFinished = { confirmations.add(it) },
  )

  private fun stream(track: Track = Track.VOICE) {
    speaker.play(track)
    speaker.play(if (track == Track.VOICE) Track.MUSIC else Track.VOICE)
    assertEquals(track, speaker.track)
    assertEquals("TEST:5", writes.single().decodeToString())
    assertEquals(track.frameCount * 166, asset(track).size)
    repeat(track.frameCount) { sequence ->
      speaker.written()
      timer?.invoke()
      val packet = writes.last()
      assertEquals(166, packet.size)
      assertEquals(0xa0.toByte(), packet[0])
      assertEquals(sequence, (packet[1].toInt() and 255) or (packet[2].toInt() shl 8))
      assertEquals(0, packet.last().toInt() and 0xf0)
    }
    speaker.written()
    assertEquals("STOP:${writes.size - 2}", writes.last().decodeToString())
  }

  @Test
  fun acceptsOnlyCompleteSequentialDesktopPackets() {
    val audio = asset(Track.VOICE)
    assertEquals(true, validReplyAudio(audio))
    assertEquals(false, validReplyAudio(audio.copyOf(audio.size - 1)))
    audio[167] = 4
    assertEquals(false, validReplyAudio(audio))
  }

  @Test
  fun waitsForTheEntireReplyThenStreamsAcrossPartsWithOneStartAndStop() {
    val audio = TalkieReplyAudio()
    val part = asset(Track.VOICE)
    val count = Track.VOICE.frameCount
    repeat(24) {
      audio.append(part, more = true)
      assertNull(audio.take())
    }
    audio.append(part, more = false)
    speaker.play(frames = requireNotNull(audio.take()))
    assertNull(audio.take())
    assertEquals("TEST:5", writes.single().decodeToString())
    repeat(count * 25) { sequence ->
      speaker.written()
      timer?.invoke()
      val frame = writes.last()
      val offset = sequence % count * 166
      assertEquals(sequence, (frame[1].toInt() and 255) or ((frame[2].toInt() and 255) shl 8))
      assertArrayEquals(part.copyOfRange(offset + 3, offset + 166), frame.copyOfRange(3, 166))
    }
    speaker.written()
    assertEquals("STOP:${count * 25}", writes.last().decodeToString())
    assertEquals(count * 25 + 2, writes.size)
    speaker.written()
    speaker.received("PLAYED")
    assertEquals(listOf(true), confirmations)
  }

  @Test
  fun discardsAnInterruptedReplyAndOnlySplitsAtTheFirmwareSequenceLimit() {
    val audio = TalkieReplyAudio()
    audio.append(asset(Track.VOICE), more = true)
    audio.clear()
    assertNull(audio.take())
    val part = ByteArray(2250 * 166)
    repeat(30) { audio.append(part, more = it != 29) }
    assertEquals(29, audio.take()?.size)
    assertEquals(1, audio.take()?.size)
    assertNull(audio.take())
  }

  @Test
  fun longRepliesOnlyAdvanceAfterPlaybackAndGattBothFinish() {
    val parts = listOf("第一段", "第二段")
    for ((index, part) in parts.withIndex()) {
      speaker.play(frames = listOf(ByteArray(166)))
      speaker.written()
      speaker.written()
      assertEquals("STOP:1", writes.last().decodeToString())
      if (index == 0) speaker.received("PLAYED") else speaker.written()
      assertEquals(index, confirmations.size)
      if (index == 0) speaker.written() else speaker.received("PLAYED")
      assertEquals(part, parts[confirmations.lastIndex])
      assertEquals(index + 1, confirmations.size)
      assertEquals(true, confirmations.last())
    }
    speaker.play(frames = listOf(ByteArray(166)))
    speaker.received("BREAK")
    speaker.received("PLAYED")
    assertEquals(false, confirmations.last())
  }

  @Test
  fun musicPlaysThroughTheLastFrameWithoutWrappingTheSequence() {
    stream(Track.MUSIC)
    assertEquals("STOP:4500", writes.last().decodeToString())
    assertEquals(89_940L, time)
    speaker.written()
    speaker.received("PLAYED")
    assertEquals(State.PLAYED, speaker.state)
    speaker.play(Track.VOICE)
    speaker.written()
    assertArrayEquals(asset(Track.VOICE).copyOfRange(0, 166), writes.last())
  }

  @Test
  fun testVolumeIsSentSeparatelyFromTheAudio() {
    val voice = asset(Track.VOICE)
    speaker.adjust(20)
    speaker.play()
    assertEquals("TEST:20", writes.single().decodeToString())
    speaker.written()
    assertArrayEquals(voice.copyOfRange(0, 166), writes.last())
    speaker.adjust(50)
    speaker.adjust(100)
    assertEquals(2, writes.size)
    speaker.written()
    assertEquals("VOL:100", writes.last().decodeToString())
    speaker.written()
    assertArrayEquals(voice.copyOfRange(166, 332), writes.last())
  }

  @Test
  fun stopWriteAloneDoesNotConfirmPlayback() {
    stream()
    speaker.written()
    assertEquals(State.PLAYING, speaker.state)
    requireNotNull(timer).invoke()
    assertEquals(State.FAILED, speaker.state)
  }

  @Test
  fun playedBeforeStopWriteCallbackStillCompletesTheTest() {
    stream()
    speaker.received("PLAYED")
    speaker.written()
    assertEquals(State.PLAYED, speaker.state)
    assertNull(timer)
  }

  @Test
  fun mutingDuringAWriteSendsAbortNextAndCannotRestartPlayback() {
    speaker.play()
    speaker.play()
    speaker.written()
    speaker.adjust(0)
    speaker.stop()
    assertEquals(2, writes.size)
    speaker.written()
    assertEquals("ABORT", writes.last().decodeToString())
    speaker.written()
    speaker.play()
    assertEquals(3, writes.size)
    assertEquals(State.IDLE, speaker.state)
    assertNull(timer)
  }

  @Test
  fun pushToTalkCancelsTheScheduledFrameAndKeepsTheMicrophoneFree() {
    speaker.play()
    repeat(4) { speaker.written() }
    requireNotNull(timer)
    speaker.received("BREAK")
    speaker.received("START")
    speaker.play()
    assertEquals(State.RECORDING, speaker.state)
    assertNull(timer)
    assertEquals(4, writes.size)
    speaker.received("END:5")
    assertEquals(State.IDLE, speaker.state)
  }
}
