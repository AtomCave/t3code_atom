package com.t3tools.talkie

import okio.Buffer
import okio.ByteString.Companion.encodeUtf8
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class TalkieAsrTest {
  @Test
  fun onlyExplicitHttpServersWithoutCredentialsQueriesOrFragmentsAreAccepted() {
    for (url in listOf(
      "localhost:8765", "http:///host", "http://:8765", "ftp://host", "http://host:99999",
      "http://user:pass@host", "https://@host", "http://host?token=a", "http://host#fragment",
      " http://host", "http://host/with space", "https://host\n",
    )) {
      assertFalse(url, TalkieAsr.valid(url))
    }
    assertTrue(TalkieAsr.valid("http://[::1]:8765"))
    val base = "https://server.local:8765/api"
    for (suffix in listOf("", "/", "/v1", "/v1/", "/v1/audio/transcriptions/")) {
      val request = checkNotNull(TalkieAsr.request(base + suffix, byteArrayOf(0, 0)))
      assertEquals("$base/v1/audio/transcriptions", request.url.toString())
    }
  }

  @Test
  fun sendsOneNonReplayableMultipartWavWithTheOriginalPcm() {
    val pcm = byteArrayOf(1, -128, -1, 127)
    val request = checkNotNull(TalkieAsr.request("http://localhost:8765", pcm))
    val body = checkNotNull(request.body)
    assertTrue(body.isOneShot())
    val data = Buffer()
    body.writeTo(data)
    assertEquals(body.contentLength(), data.size)
    val headers = data.readUtf8(data.indexOf("RIFF".encodeUtf8()))
    assertTrue(headers.contains("name=\"model\"\r\n"))
    assertTrue(headers.contains("\r\nqwen3-asr-0.6b\r\n"))
    assertTrue(headers.contains("name=\"file\"; filename=\"utterance.wav\""))
    assertTrue(headers.contains("Content-Type: audio/wav"))
    assertEquals("RIFF", data.readUtf8(4))
    assertEquals(36 + pcm.size, data.readIntLe())
    assertEquals("WAVEfmt ", data.readUtf8(8))
    assertEquals(16, data.readIntLe())
    assertEquals(1, data.readShortLe().toInt())
    assertEquals(1, data.readShortLe().toInt())
    assertEquals(16_000, data.readIntLe())
    assertEquals(32_000, data.readIntLe())
    assertEquals(2, data.readShortLe().toInt())
    assertEquals(16, data.readShortLe().toInt())
    assertEquals("data", data.readUtf8(4))
    assertEquals(pcm.size, data.readIntLe())
    assertArrayEquals(pcm, data.readByteArray(pcm.size.toLong()))
  }
}
