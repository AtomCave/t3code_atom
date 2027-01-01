package com.t3tools.talkie

import java.io.IOException
import java.net.URI
import java.net.URISyntaxException
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import okhttp3.Call
import okhttp3.Callback
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.Response
import okio.BufferedSink
import org.json.JSONException
import org.json.JSONObject

internal object TalkieAsr {
  private const val MAX_REPLY = 64L * 1024
  private const val SAMPLE_RATE = 16_000
  private val client by lazy {
    OkHttpClient.Builder()
      .followRedirects(false)
      .followSslRedirects(false)
      .retryOnConnectionFailure(false)
      .connectTimeout(5, TimeUnit.SECONDS)
      .writeTimeout(15, TimeUnit.SECONDS)
      .readTimeout(60, TimeUnit.SECONDS)
      .callTimeout(75, TimeUnit.SECONDS)
      .build()
  }

  fun valid(url: String) = endpoint(url) != null

  private fun endpoint(url: String): HttpUrl? {
    if (url.any { it.isWhitespace() || it.isISOControl() }) return null
    val uri = try {
      URI(url)
    } catch (_: URISyntaxException) {
      return null
    }
    val authority = uri.rawAuthority ?: return null
    if (authority.isEmpty() || '@' in authority || authority.endsWith(':') ||
      uri.rawQuery != null || uri.rawFragment != null
    ) return null
    val base = url.toHttpUrlOrNull() ?: return null
    val path = base.encodedPath.trimEnd('/')
    val suffix = when {
      path.endsWith("/v1/audio/transcriptions") -> ""
      path.endsWith("/v1") -> "/audio/transcriptions"
      else -> "/v1/audio/transcriptions"
    }
    return base.newBuilder().encodedPath(path + suffix).build()
  }

  fun transcribe(
    url: String,
    pcm: ByteArray,
    complete: (text: String, issue: String) -> Unit,
  ): () -> Unit {
    val request = request(url, pcm)
    if (request == null || pcm.isEmpty() || pcm.size % 2 != 0 || pcm.size > SAMPLE_RATE * 2 * RECORD_SECONDS) {
      complete("", if (request == null) "invalid" else "capture")
      return {}
    }
    val call = client.newCall(request)
    val finished = AtomicBoolean(false)
    call.enqueue(object : Callback {
      override fun onFailure(call: Call, e: IOException) {
        if (finished.compareAndSet(false, true)) complete("", "network")
      }

      override fun onResponse(call: Call, response: Response) {
        val (text, issue) = try {
          response.use { result(it) }
        } catch (_: IOException) {
          "" to "network"
        } catch (_: JSONException) {
          "" to "asr"
        }
        if (finished.compareAndSet(false, true)) complete(text, issue)
      }
    })
    return { if (finished.compareAndSet(false, true)) call.cancel() }
  }

  internal fun request(url: String, pcm: ByteArray): Request? {
    val target = endpoint(url) ?: return null
    val wav = object : RequestBody() {
      override fun contentType() = "audio/wav".toMediaType()
      override fun contentLength() = 44L + pcm.size
      override fun writeTo(sink: BufferedSink) {
        sink.writeUtf8("RIFF").writeIntLe(36 + pcm.size).writeUtf8("WAVEfmt ")
        sink.writeIntLe(16).writeShortLe(1).writeShortLe(1)
        sink.writeIntLe(SAMPLE_RATE).writeIntLe(SAMPLE_RATE * 2).writeShortLe(2).writeShortLe(16)
        sink.writeUtf8("data").writeIntLe(pcm.size).write(pcm)
      }
    }
    val form = MultipartBody.Builder().setType(MultipartBody.FORM)
      .addFormDataPart("model", "qwen3-asr-0.6b")
      .addFormDataPart("file", "utterance.wav", wav)
      .build()
    // OkHttp can replay a 503 with Retry-After: 0 even when connection retries are off.
    val body = object : RequestBody() {
      override fun isOneShot() = true
      override fun contentType() = form.contentType()
      override fun contentLength() = form.contentLength()
      override fun writeTo(sink: BufferedSink) = form.writeTo(sink)
    }
    return Request.Builder().url(target).post(body).build()
  }

  private fun result(response: Response): Pair<String, String> {
    if (!response.isSuccessful) return "" to when (response.code) {
      401, 403 -> "auth"
      429, 503 -> "quota"
      else -> "asr"
    }
    val source = response.body?.source() ?: return "" to "asr"
    if (source.request(MAX_REPLY + 1)) return "" to "asr"
    val text = (JSONObject(source.readUtf8()).opt("text") as? String)?.trim() ?: return "" to "asr"
    return if (text.isEmpty()) "" to "noSpeech" else text to ""
  }
}
