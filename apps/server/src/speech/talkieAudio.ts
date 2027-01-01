import * as NodeBuffer from "node:buffer";

const samplesPerFrame = 320;
const sampleRate = 16_000;
const steps = [
  7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73,
  80, 88, 97, 107, 118, 130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494,
  544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499,
  2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487,
  12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767,
];
const indexChange = [-1, -1, -1, -1, 2, 4, 6, 8];

export function talkieSegments(text: string) {
  const parts: string[] = [];
  const chars = Array.from(text.trim());
  for (let start = 0; start < chars.length;) {
    let end = Math.min(start + 56, chars.length);
    if (end < chars.length) {
      for (const boundary of ["。！？!?；;\n", "，、：, "]) {
        let cut = end - 1;
        while (cut >= start + 14 && !boundary.includes(chars[cut]!)) cut--;
        if (cut >= start + 14) {
          end = cut + 1;
          break;
        }
      }
    }
    const part = chars.slice(start, end).join("").trim();
    if (part) parts.push(part);
    start = end;
  }
  return parts;
}

function readPcm(wav: NodeBuffer.Buffer) {
  if (wav.toString("ascii", 0, 4) !== "RIFF" || wav.toString("ascii", 8, 12) !== "WAVE")
    throw new Error("Expected WAV from CosyVoice");
  let rate = 0;
  for (let pos = 12; pos + 8 <= wav.length;) {
    const chunk = wav.toString("ascii", pos, pos + 4);
    const length = wav.readUInt32LE(pos + 4);
    pos += 8;
    if (pos + length > wav.length) break;
    if (chunk === "fmt " && length >= 16) {
      if (
        wav.readUInt16LE(pos) !== 1 ||
        wav.readUInt16LE(pos + 2) !== 1 ||
        wav.readUInt16LE(pos + 14) !== 16
      )
        break;
      rate = wav.readUInt32LE(pos + 4);
    }
    if (
      chunk === "data" &&
      rate >= 8000 &&
      rate <= 48000 &&
      length > 0 &&
      length % 2 === 0 &&
      length <= rate * 2 * 45
    ) {
      const count = length / 2;
      const samples = new Int16Array(Math.floor((count * sampleRate) / rate));
      for (let n = 0; n < samples.length; n++) {
        const offset = (n * rate) / sampleRate;
        const i = Math.floor(offset);
        const a = wav.readInt16LE(pos + i * 2);
        const b = wav.readInt16LE(pos + Math.min(i + 1, count - 1) * 2);
        samples[n] = Math.round(a + (b - a) * (offset - i));
      }
      return samples;
    }
    pos += length + (length % 2);
  }
  throw new Error("Invalid CosyVoice mono PCM16 stream");
}

// Match the welcome clip's active speech level. Ignore pauses and soften peaks before IMA quantization.
function levelVoice(samples: Int16Array) {
  const power: number[] = [];
  let peak = 0;
  for (let i = 0; i < samples.length; i += samplesPerFrame) {
    let sum = 0;
    const end = Math.min(samples.length, i + samplesPerFrame);
    for (let j = i; j < end; j++) sum += samples[j]! ** 2;
    power.push(sum / (end - i));
    peak = Math.max(peak, power[power.length - 1]!);
  }
  const active = power.filter((e) => e > Math.max(peak * 0.003, 1024));
  if (!active.length) throw new Error("CosyVoice returned silence");
  const rms = Math.sqrt(active.reduce((a, b) => a + b, 0) / active.length);
  const gain = Math.min(8, 10600 / rms);
  for (let i = 0; i < samples.length; i++) {
    const y = samples[i]! * gain;
    samples[i] = Math.round(
      Math.abs(y) <= 16600
        ? y
        : Math.sign(y) * (16600 + 6600 * Math.tanh((Math.abs(y) - 16600) / 6600)),
    );
  }
}

// One independent 20 ms packet per BLE write, with the predictor in the header.
export function encodeTalkieAudio(wav: NodeBuffer.Buffer) {
  const samples = readPcm(wav);
  levelVoice(samples);
  const frames = Math.ceil(samples.length / samplesPerFrame);
  const out = NodeBuffer.Buffer.alloc(frames * 166);
  let index = 0;
  for (let seq = 0; seq < frames; seq++) {
    const start = seq * samplesPerFrame;
    const pos = seq * 166;
    let predicted = samples[start]!;
    out[pos] = 0xa0;
    out.writeUInt16LE(seq, pos + 1);
    out.writeInt16LE(predicted, pos + 3);
    out[pos + 5] = index;
    for (let i = 1; i < samplesPerFrame; i++) {
      const diff = (samples[start + i] ?? 0) - predicted;
      const step = steps[index]!;
      let remaining = Math.abs(diff);
      let code = diff < 0 ? 8 : 0;
      let delta = step >> 3;
      for (let bit = 0; bit < 3; bit++) {
        const part = step >> bit;
        if (remaining >= part) {
          code |= 4 >> bit;
          remaining -= part;
          delta += part;
        }
      }
      predicted = Math.max(-32768, Math.min(32767, predicted + (code < 8 ? delta : -delta)));
      index = Math.max(0, Math.min(88, index + indexChange[code & 7]!));
      const offset = pos + 6 + ((i - 1) >> 1);
      out[offset] = i % 2 === 1 ? code : out[offset]! | (code << 4);
    }
  }
  return out;
}
