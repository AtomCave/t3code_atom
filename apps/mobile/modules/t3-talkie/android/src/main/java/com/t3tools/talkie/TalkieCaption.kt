package com.t3tools.talkie

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.os.Build
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import android.text.TextUtils

internal object TalkieCaption {
  private const val WIDTH = 288
  private const val HEIGHT = 152
  private const val MARKER = 0xB1.toByte()
  private const val ROW_BYTES = WIDTH / 8
  private const val ROWS_PER_PACKET = 4
  private val spaces = Regex("\\s+")

  fun packets(text: String): List<ByteArray> {
    val value = text.trim().replace(spaces, " ")
    if (value.isBlank()) return listOf(byteArrayOf(MARKER, 0, 0))
    val layout = fit(value)
    val height = layout.height.coerceIn(24, HEIGHT)
    val bitmap = Bitmap.createBitmap(WIDTH, height, Bitmap.Config.ARGB_8888)
    val pixels = IntArray(WIDTH * height)
    try {
      val canvas = Canvas(bitmap)
      canvas.drawColor(Color.BLACK)
      canvas.translate(0f, ((height - layout.height) / 2).toFloat())
      layout.draw(canvas)
      bitmap.getPixels(pixels, 0, WIDTH, 0, 0, WIDTH, height)
    } finally {
      bitmap.recycle()
    }
    return pack(pixels, height)
  }

  private fun fit(value: String): StaticLayout {
    val paint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
      color = Color.WHITE
      typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
    }
    fun layout(lines: Int): StaticLayout {
      val builder = StaticLayout.Builder.obtain(value, 0, value.length, paint, WIDTH)
        .setAlignment(if (paint.textSize >= 24f) Layout.Alignment.ALIGN_CENTER else Layout.Alignment.ALIGN_NORMAL)
        .setLineSpacing(1f, 1f)
        .setMaxLines(lines)
        .setEllipsize(TextUtils.TruncateAt.END)
      if (Build.VERSION.SDK_INT >= 28) builder.setUseLineSpacingFromFallbacks(true)
      return builder.build()
    }
    for (size in 26 downTo 18 step 2) {
      paint.textSize = size.toFloat()
      val candidate = layout(if (size >= 24) 3 else HEIGHT / size)
      if (candidate.height <= HEIGHT && candidate.getEllipsisCount(candidate.lineCount - 1) == 0) {
        return candidate
      }
    }
    paint.textSize = 16f
    // Measure actual fallback fonts, including the last line's descent, before committing the ellipsis.
    var lines = HEIGHT / 16
    var candidate = layout(lines)
    while (candidate.height > HEIGHT && lines > 1) candidate = layout(--lines)
    return candidate
  }

  private fun pack(pixels: IntArray, height: Int): List<ByteArray> =
    (0 until height step ROWS_PER_PACKET).map { row ->
      val bytes = minOf(ROWS_PER_PACKET, height - row) * ROW_BYTES
      val packet = ByteArray(3 + bytes)
      packet[0] = MARKER
      packet[1] = row.toByte()
      packet[2] = height.toByte()
      var pixel = row * WIDTH
      for (i in 0 until bytes) {
        var bits = 0
        for (bit in 0 until 8) {
          if ((pixels[pixel++] and 0xff) >= 96) bits = bits or (0x80 ushr bit)
        }
        packet[3 + i] = bits.toByte()
      }
      packet
    }
}
