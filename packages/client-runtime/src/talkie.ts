import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { msg } from "gt-i18n";

import { sameData } from "./state/sameData.ts";

const Audio = Schema.Struct({
  volume: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
  playback: Schema.Literals(["idle", "playing", "stopping", "played", "recording", "failed"]),
  track: Schema.optionalKey(Schema.Literals(["voice", "music"])),
});

const thresholdRange = { minimum: -65, maximum: -10 };
const Mic = Schema.Struct({
  configured: Schema.Boolean,
  manual: Schema.optionalKey(Schema.Boolean),
  phase: Schema.Literals([
    "idle",
    "starting",
    "listening",
    "capturing",
    "transcribing",
    "done",
    "error",
  ]),
  level: Schema.Number.check(Schema.isBetween({ minimum: -90, maximum: 0 })),
  threshold: Schema.Int.check(Schema.isBetween(thresholdRange)),
  durationMs: Schema.Number,
  text: Schema.String,
  issue: Schema.Literals([
    "",
    "unsupported",
    "capture",
    "quiet",
    "auth",
    "network",
    "quota",
    "asr",
    "noSpeech",
  ]),
});

const State = Schema.Struct({
  status: Schema.Literals([
    "idle",
    "scanning",
    "found",
    "notFound",
    "connecting",
    "reconnecting",
    "pairing",
    "handshake",
    "connected",
    "permission",
    "bluetoothOff",
    "locationOff",
    "unsupported",
    "failed",
    "timeout",
    "pairingFailed",
    "incompatible",
    "lost",
  ]),
  devices: Schema.Array(Schema.Struct({ id: Schema.String, rssi: Schema.Number })),
  savedId: Schema.String,
  activeId: Schema.String,
  screenSeconds: Schema.optionalKey(Schema.Int),
  pttMode: Schema.optionalKey(Schema.Literals(["hold", "tap"])),
  destination: Schema.optionalKey(Schema.String),
  voiceId: Schema.optionalKey(Schema.String),
  pcm: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(2_560_000))),
  buttonText: Schema.optionalKey(Schema.String),
  reply: Schema.optionalKey(Schema.Boolean),
  speechFailed: Schema.optionalKey(Schema.Boolean),
  synthesizing: Schema.optionalKey(Schema.Boolean),
  audio: Schema.optionalKey(Audio),
  mic: Schema.optionalKey(Mic),
});

export type TalkieState = typeof State.Type;

const initialTalkieState: TalkieState = {
  status: "idle",
  devices: [],
  savedId: "",
  activeId: "",
};

const decodeState = Schema.decodeUnknownOption(Schema.fromJsonString(State));

function parseTalkieState(json: string): TalkieState {
  return Option.getOrElse(decodeState(json), () => ({
    ...initialTalkieState,
    status: "failed" as const,
  }));
}

const messages = {
  idle: msg("Turn on your AI Talkie and keep it nearby."),
  scanning: msg("Searching for nearby AI Talkie devices…"),
  found: msg("Choose a device to connect."),
  notFound: msg("No AI Talkie found. Check the power and try again."),
  connecting: msg("Connecting…"),
  reconnecting: msg("Reconnecting…"),
  pairing: msg("Enter the six-digit PIN from the serial monitor in the Android pairing dialog."),
  handshake: msg("Waiting for the device to respond…"),
  connected: msg("Connected"),
  permission: msg(
    "Allow access to nearby devices or location in Android settings, then try again.",
  ),
  bluetoothOff: msg("Turn on Bluetooth, then try again."),
  locationOff: msg("Turn on location services to scan on this version of Android."),
  unsupported: msg("Bluetooth Low Energy is unavailable on this device."),
  failed: msg("Bluetooth connection failed. Try again."),
  timeout: msg("The device did not respond. Move closer and try again."),
  pairingFailed: msg("Pairing failed. Check the PIN and try again."),
  incompatible: msg("This device does not support the AI Talkie protocol."),
  lost: msg("Connection lost. Move closer and reconnect."),
} satisfies Record<TalkieState["status"], string>;

export interface TalkieAction {
  readonly action: "scan" | "stop" | "connect" | "disconnect" | "forget" | "settings";
  readonly id: string;
  readonly label: string;
  readonly detail: string;
}

export type TalkieCommand =
  | TalkieAction["action"]
  | "destination"
  | "work"
  | "speak"
  | "leaveSettings"
  | "leaveSpeakerTest"
  | "leaveMicTest"
  | "screenTimeout"
  | "pttMode"
  | "testVolume"
  | "playTest"
  | "playMusic"
  | "stopTest"
  | "startMic"
  | "stopMic"
  | "startRecording"
  | "finishRecording"
  | "micThreshold"
  | "clearMic"
  | "transcript";

const DEVICE_NAME = "AI Talkie";
const speakerTest = msg("Speaker test");
const screenTimeout = msg("Screen timeout");
const buttonMode = msg("Talk button mode");
const buttonModes = [
  { id: "hold", title: msg("Hold to talk") },
  { id: "tap", title: msg("Tap to start and stop") },
] as const;
const screenTimeouts = [
  { id: "30", title: msg("30 seconds") },
  { id: "60", title: msg("1 minute") },
  { id: "120", title: msg("2 minutes") },
  { id: "300", title: msg("5 minutes") },
  { id: "600", title: msg("10 minutes") },
  { id: "0", title: msg("Never") },
] as const;
const testVolume = msg("Test volume");
const playTest = msg("Play test sound");
const playWelcome = msg("Play welcome message");
const playMusic = msg("Play music");
const musicTitle = "Neon Ride";

export const talkieMicCopy = {
  title: msg("Microphone test"),
  threshold: msg("Speech threshold"),
  start: msg("Start mic test"),
  transcribe: msg("Start and transcribe"),
  record: msg("Start recording"),
  finish: msg("Finish recording"),
  manual: msg("Manual recording ignores the threshold and stops after 60 seconds."),
  cancel: msg("Cancel"),
  auto: msg(
    "Speak above the threshold. Recording stops after 0.7 seconds of silence or 60 seconds in total.",
  ),
  offline: msg("Voice conversation is off. Audio stays on this phone."),
  upload: msg(
    "Your desktop transcribes recordings locally. Only the physical talk button sends the text to AI Talkie.",
  ),
  clear: msg("Clear result"),
  copy: msg("Copy text"),
} as const;

const micPhases = {
  idle: msg("Input level"),
  starting: msg("Starting…"),
  listening: msg("Listening…"),
  capturing: msg("Recording…"),
  transcribing: msg("Transcribing…"),
  done: msg("Finished"),
  error: msg("Input level"),
} satisfies Record<typeof Mic.Type.phase, string>;

const micIssues = {
  "": "",
  unsupported: msg("Update the AI Talkie firmware to test the microphone."),
  capture: msg("Could not record audio. Check the microphone connection and try again."),
  quiet: msg("No speech detected. Speak closer to the microphone or lower the threshold."),
  auth: msg("The speech recognition server denied access."),
  network: msg("Could not reach the speech recognition server. Check the address and network."),
  quota: msg("The speech recognition server is busy. Try again later."),
  asr: msg("Could not transcribe this recording. Try again."),
  noSpeech: msg("No speech was recognized. Try speaking more clearly."),
} satisfies Record<typeof Mic.Type.issue, string>;

export const talkieSearchTerms = [
  "BLE",
  DEVICE_NAME,
  msg("Bluetooth"),
  msg("BLE connections"),
  screenTimeout,
  buttonMode,
  speakerTest,
  testVolume,
  playTest,
  playWelcome,
  playMusic,
  musicTitle,
  talkieMicCopy.title,
  talkieMicCopy.record,
  talkieMicCopy.finish,
  talkieMicCopy.threshold,
  msg("Local speech recognition"),
  "Qwen",
  "ASR",
  "dBFS",
] as const;

function testControls(
  { volume, playback, track }: typeof Audio.Type,
  testingMic: boolean,
  reply: boolean,
  synthesizing: boolean,
  tapMode: boolean,
) {
  const stopping = playback === "stopping";
  const active = playback === "playing" || stopping || synthesizing;
  const speaking = synthesizing || (active && reply);
  const recording = playback === "recording";
  function row(key: "voice" | "music", label: string, detail: string) {
    const current = !speaking && active && key === (track ?? "voice");
    return {
      key,
      action: current ? "stopTest" : key === "music" ? "playMusic" : "playTest",
      label: current ? (stopping ? msg("Stopping…") : msg("Stop test")) : label,
      detail,
      disabled: stopping || recording || (active ? !current : testingMic || volume === 0),
    } as const;
  }
  return {
    title: speakerTest,
    volumeLabel: testVolume,
    volume,
    valueLabel: `${volume}%`,
    min: 0,
    max: 100,
    step: 1,
    rows: speaking
      ? [
          {
            key: "reply",
            label: msg("Stop playback"),
            detail: "",
            action: "stopTest",
            disabled: stopping,
          } as const,
        ]
      : track
        ? [
            row("voice", playWelcome, "欢迎使用 AI Talkie · 0:02"),
            row("music", playMusic, `${musicTitle} · 1:30`),
          ]
        : [row("voice", playTest, "")],
    hint: recording
      ? tapMode
        ? micPhases.capturing
        : msg("Release the talk button before testing the speaker.")
      : volume === 0
        ? msg("Raise the volume to play the test sound.")
        : reply || synthesizing
          ? ""
          : playback === "played"
            ? msg("AI Talkie finished playing the test sound.")
            : track
              ? ""
              : msg("AI Talkie will say “欢迎使用 AI Talkie” in Mandarin."),
    problem: playback === "failed" ? msg("Playback was interrupted. Try again.") : "",
  } as const;
}

function micControls(
  mic: typeof Mic.Type,
  playback: typeof Audio.Type.playback | undefined,
  connected: boolean,
) {
  const { phase, configured, threshold, text, issue, manual } = mic;
  const active =
    phase === "starting" ||
    phase === "listening" ||
    phase === "capturing" ||
    phase === "transcribing";
  const speakerBusy = playback === "playing" || playback === "stopping" || playback === "recording";
  const rows: {
    action: "startRecording" | "finishRecording" | "startMic" | "stopMic";
    icon: "mic" | "stop.fill" | "waveform" | "xmark.circle";
    label: string;
    detail?: string;
    disabled?: boolean;
  }[] = [];
  if (active) {
    if (manual && phase !== "transcribing") {
      rows.push({
        action: "finishRecording",
        icon: "stop.fill",
        label: talkieMicCopy.finish,
        detail: talkieMicCopy.manual,
        disabled: phase !== "capturing",
      });
    }
    rows.push({ action: "stopMic", icon: "xmark.circle", label: talkieMicCopy.cancel });
  } else {
    if (manual !== undefined) {
      rows.push({
        action: "startRecording",
        icon: "mic",
        label: talkieMicCopy.record,
        detail: talkieMicCopy.manual,
      });
    }
    rows.push({
      action: "startMic",
      icon: "waveform",
      label: configured ? talkieMicCopy.transcribe : talkieMicCopy.start,
      detail: talkieMicCopy.auto,
    });
  }
  return {
    active,
    showTest: connected || active || Boolean(text),
    configured,
    text,
    slider: {
      value: threshold,
      valueLabel: `${threshold} dBFS`,
      min: thresholdRange.minimum,
      max: thresholdRange.maximum,
      step: 1,
    },
    rows,
    disabled: !active && (!connected || speakerBusy),
    problem: micIssues[issue],
  } as const;
}

export type TalkieMic = ReturnType<typeof micControls>;

function micMeter(mic: typeof Mic.Type | undefined) {
  if (!mic) return null;
  const { phase, level, threshold, durationMs } = mic;
  const measuring = phase === "listening" || phase === "capturing";
  const seconds = Math.floor(durationMs / 1000);
  const elapsed = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  const reading = measuring ? `${Math.round(level)} dBFS` : "";
  const percent = (db: number) => `${((db + 90) / 90) * 100}%` as const;
  return {
    phase: micPhases[phase],
    reading:
      durationMs > 0 ? (measuring ? `${elapsed} · ${reading}` : elapsed) : reading || "– dBFS",
    fill: percent(measuring ? level : -90),
    marker: percent(threshold),
    above: measuring && level >= threshold,
  };
}

function deviceName(id: string) {
  return id ? `${DEVICE_NAME} · ${id.slice(-5)}` : DEVICE_NAME;
}

function talkieView({
  status,
  activeId,
  savedId,
  screenSeconds,
  pttMode,
  devices,
  audio,
  mic,
  destination,
  reply,
  speechFailed,
  synthesizing,
}: TalkieState) {
  const waitingForBluetooth = status === "bluetoothOff" && Boolean(activeId);
  const pending =
    status === "connecting" ||
    status === "reconnecting" ||
    status === "pairing" ||
    status === "handshake" ||
    waitingForBluetooth;
  const scanning = status === "scanning";
  const connected = status === "connected";
  const microphone = mic ? micControls(mic, audio?.playback, connected) : null;
  const deviceSettings = connected
    ? (
        [
          {
            action: "pttMode",
            icon: "mic",
            label: buttonMode,
            options: buttonModes,
            value: pttMode,
          },
          {
            action: "screenTimeout",
            icon: "moon",
            label: screenTimeout,
            options: screenTimeouts,
            value: String(screenSeconds),
          },
        ] as const
      ).flatMap((setting) => {
        const selected = setting.options.find((option) => option.id === setting.value);
        return selected ? [{ ...setting, selected }] : [];
      })
    : [];
  const actions: TalkieAction[] = [];
  const add = (action: TalkieAction["action"], label: string, id = "", detail = "") =>
    actions.push({ action, label, id, detail });

  if (connected || pending) {
    add("disconnect", connected ? msg("Disconnect") : msg("Cancel"));
  } else if (status !== "unsupported") {
    if (status === "permission") add("settings", msg("Open settings"));
    if (savedId) add("connect", msg("Reconnect"), savedId, deviceName(savedId));
    for (const device of devices) {
      if (device.id === savedId) continue;
      add("connect", msg("Connect"), device.id, `${deviceName(device.id)} · ${device.rssi} dBm`);
    }
    if (scanning) add("stop", msg("Stop scanning"));
    else add("scan", msg("Scan for devices"));
    if (savedId && !scanning) add("forget", msg("Forget saved device"));
  }

  return {
    activeId,
    destination,
    speechFailed,
    title: deviceName(connected || pending ? activeId : ""),
    message: status === "idle" && savedId ? msg("Not connected") : messages[status],
    hint:
      connected && !audio
        ? msg("Update the Android app to test the speaker.")
        : connected && pttMode === "tap"
          ? msg(
              "Press once to record and again to stop. Recording stops automatically after 60 seconds.",
            )
          : !savedId && !pending && !connected && status !== "unsupported"
            ? msg(
                "For first pairing, open the ESP32 serial monitor at 115200 baud to see the six-digit PIN.",
              )
            : "",
    busy: (pending && !waitingForBluetooth) || scanning,
    deviceSettings,
    settingsDisabled: Boolean(
      microphone?.active ||
      audio?.playback === "playing" ||
      audio?.playback === "stopping" ||
      audio?.playback === "recording",
    ),
    connected,
    audio:
      connected && audio
        ? testControls(
            audio,
            microphone?.active ?? false,
            reply ?? false,
            synthesizing ?? false,
            pttMode === "tap",
          )
        : null,
    mic: microphone,
    actions,
  };
}

// Level samples arrive ten times a second. Keep the settings snapshot stable while only the meter changes.
export function createTalkieStore(supported = true, onChange?: (state: TalkieState) => void) {
  let state = supported
    ? initialTalkieState
    : { ...initialTalkieState, status: "unsupported" as const };
  let view = talkieView(state);
  let meter = micMeter(state.mic);
  const listeners = new Set<() => void>();
  function update(next: TalkieState) {
    state = next;
    const nextView = talkieView(state);
    if (!sameData(view, nextView)) view = nextView;
    meter = micMeter(state.mic);
    onChange?.(state);
    for (const listener of listeners) listener();
  }
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getView: () => view,
    getMeter: () => meter,
    receive: (json: string) => update(parseTalkieState(json)),
    fail: () => update({ ...state, status: "failed" }),
  };
}

export type TalkieStore = ReturnType<typeof createTalkieStore>;
