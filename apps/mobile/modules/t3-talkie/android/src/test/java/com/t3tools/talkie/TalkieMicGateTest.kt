package com.t3tools.talkie

import java.nio.ByteBuffer
import java.nio.ByteOrder
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class TalkieMicGateTest {
  private val gate = TalkieMicGate()
  private var sequence = 0

  // Codes 4, 0, 0, C, 8, 8 return to the original predictor and step after six samples.
  private fun packet(seq: Int, index: Int = 64, bias: Int = 0) = ByteArray(166).apply {
    this[0] = 0xa0.toByte()
    this[1] = seq.toByte()
    this[2] = (seq shr 8).toByte()
    this[3] = bias.toByte()
    this[4] = (bias shr 8).toByte()
    this[5] = index.toByte()
    if (index != 0) {
      for (i in 6 until 165 step 3) {
        this[i] = 4
        this[i + 1] = 0xc0.toByte()
        this[i + 2] = 0x88.toByte()
      }
      this[165] = 4
    }
  }

  private fun feed(index: Int, bias: Int = 0) = gate.accept(packet(sequence++, index, bias), -40)

  @Test
  fun meterAndLittleEndianPcmExcludeDcAndKeepTheOnsetAcrossRingWrap() {
    repeat(20) { assertFalse(feed(0, -27000)) }
    assertEquals(-90, gate.level)
    repeat(10) { assertFalse(feed(25)) }
    repeat(2) { assertFalse(feed(64, -10000)) }
    assertEquals(-25, gate.level)
    assertFalse(gate.capturing)
    assertEquals(0, gate.durationMs)
    assertFalse(feed(64, -10000))
    assertTrue(gate.capturing)
    assertEquals(260, gate.durationMs)
    repeat(7) { assertFalse(feed(64, -10000)) }
    val pcm = ByteBuffer.wrap(gate.finish()).order(ByteOrder.LITTLE_ENDIAN)
    assertEquals(20 * 640, pcm.remaining())
    assertEquals(-56, pcm.short.toInt())
    pcm.position(10 * 640)
    for (sample in listOf(-2348, 1394, 1897, 2354, -1388, -1891)) {
      assertEquals(sample, pcm.short.toInt())
    }
  }

  @Test
  fun shortNoiseRearmsAndHysteresisKeepsQuietSpeechUntilSustainedSilence() {
    repeat(3) { assertFalse(feed(64)) }
    repeat(35) { assertFalse(feed(0)) }
    assertFalse(gate.capturing)
    repeat(10) { assertFalse(feed(64)) }
    repeat(40) { assertFalse(feed(42)) }
    assertEquals(-43, gate.level)
    repeat(34) { assertFalse(feed(0)) }
    assertTrue(feed(0))
    assertFalse(gate.capturing)
    assertEquals((10 + 10 + 40 + 8) * 20, gate.durationMs)
    assertEquals(gate.durationMs * 32, gate.finish().size)
  }

  @Test
  fun stoppingAfterJustAClickReturnsNoAudio() {
    repeat(5) { feed(64) }
    assertTrue(gate.finish().isEmpty())
  }

  @Test
  fun totalLengthIsBoundedEvenWithContinuousLoudInput() {
    repeat(2999) { assertFalse(feed(86, -16000)) }
    assertTrue(feed(86, -16000))
    assertFalse(feed(86, -16000))
    assertEquals(60_000, gate.durationMs)
    assertEquals(1_920_000, gate.finish().size)
  }

  @Test
  fun aMissingDuplicatedOrCorruptPacketInvalidatesTheWholeUtterance() {
    for (bad in listOf(
      packet(9), packet(11), packet(266), packet(10).copyOf(165),
      packet(10).apply { this[0] = 0 },
      packet(10).apply { this[5] = 89 },
      packet(10).apply { this[165] = 0x10 },
    )) {
      val stream = TalkieMicGate()
      repeat(10) { stream.accept(packet(it), -40) }
      assertThrows(IllegalArgumentException::class.java) { stream.accept(bad, -40) }
      assertTrue(stream.finish().isEmpty())
    }
  }
}
