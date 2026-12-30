import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { msg } from "gt-i18n";

const State = Schema.Struct({
  status: Schema.Literals([
    "idle",
    "scanning",
    "found",
    "notFound",
    "connecting",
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
});

type TalkieState = typeof State.Type;

export const initialTalkieState: TalkieState = {
  status: "idle",
  devices: [],
  savedId: "",
  activeId: "",
};

const decodeState = Schema.decodeUnknownOption(Schema.fromJsonString(State));

export function parseTalkieState(json: string): TalkieState {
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

const DEVICE_NAME = "AI Talkie";

function deviceName(id: string) {
  return id ? `${DEVICE_NAME} · ${id.slice(-5)}` : DEVICE_NAME;
}

export function talkieView({ status, activeId, savedId, devices }: TalkieState) {
  const pending = status === "connecting" || status === "pairing" || status === "handshake";
  const scanning = status === "scanning";
  const connected = status === "connected";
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
    title: deviceName(connected || pending ? activeId : ""),
    message: status === "idle" && savedId ? msg("Not connected") : messages[status],
    hint:
      !savedId && !pending && !connected && status !== "unsupported"
        ? msg(
            "For first pairing, open the ESP32 serial monitor at 115200 baud to see the six-digit PIN.",
          )
        : "",
    busy: pending || scanning,
    connected,
    actions,
  };
}
