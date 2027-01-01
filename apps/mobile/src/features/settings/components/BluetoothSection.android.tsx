import {
  initialTalkieState,
  parseTalkieState,
  talkieView,
  type TalkieAction,
} from "@t3tools/client-runtime/talkie";
import { requireOptionalNativeModule } from "expo";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useState } from "react";
import { ActivityIndicator, Linking, PermissionsAndroid, Platform, View } from "react-native";
import { ListRow } from "../../../components/ui/ListRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { SliderRow } from "../../../components/ui/SliderRow";
import { SettingsSection } from "./SettingsSection";

interface TalkieModule {
  addListener(event: "state", listener: (event: { snapshot: string }) => void): { remove(): void };
  publish(): Promise<void>;
  command(action: string, id: string): Promise<void>;
}

const native = requireOptionalNativeModule<TalkieModule>("T3Talkie");

async function execute(
  action: TalkieAction["action"] | "testVolume" | "playTest" | "playMusic" | "stopTest",
  id: string,
) {
  if (action === "settings") return Linking.openSettings();
  const { BLUETOOTH_CONNECT, BLUETOOTH_SCAN, ACCESS_FINE_LOCATION } =
    PermissionsAndroid.PERMISSIONS;
  if (action === "scan") {
    await PermissionsAndroid.requestMultiple(
      Number(Platform.Version) >= 31 ? [BLUETOOTH_SCAN, BLUETOOTH_CONNECT] : [ACCESS_FINE_LOCATION],
    );
  } else if (action === "connect" && Number(Platform.Version) >= 31) {
    await PermissionsAndroid.request(BLUETOOTH_CONNECT);
  }
  // Native checks the current grants, including denial or revocation during the request.
  await native?.command(action, id);
}

const icons = {
  scan: "magnifyingglass",
  stop: "xmark.circle",
  connect: "antenna.radiowaves.left.and.right",
  disconnect: "xmark.circle",
  forget: "trash",
  settings: "gearshape",
} as const;

export function BluetoothSection() {
  const gt = useGT();
  const m = useMessages();
  const [state, setState] = useState(initialTalkieState);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The native GATT connection outlives this screen.
  useEffect(() => {
    if (!native) return;
    const subscription = native.addListener("state", ({ snapshot }) =>
      setState(parseTalkieState(snapshot)),
    );
    void native.publish().catch(() => setState({ ...initialTalkieState, status: "failed" }));
    return () => {
      subscription.remove();
      void native.command("stopTest", "").catch(() => undefined);
    };
  }, []);

  const view = talkieView(native ? state : { ...initialTalkieState, status: "unsupported" });
  const { audio } = view;
  function send(action: Parameters<typeof execute>[0], id: string) {
    void execute(action, id).catch(() => setState({ ...state, status: "failed" }));
  }
  return (
    <>
      <SettingsSection
        title={gt`BLE connections`}
        separated
        {...(view.hint ? { footer: m(view.hint) } : {})}
      >
        <View accessibilityLiveRegion="polite">
          <ListRowLayout
            icon={view.connected ? "checkmark.circle.fill" : "antenna.radiowaves.left.and.right"}
            label={view.title}
            description={m(view.message)}
            accessory={view.busy ? <ActivityIndicator size="small" /> : null}
          />
        </View>
        {view.actions.map((item) => (
          <ListRow
            key={item.action + item.id}
            icon={icons[item.action]}
            label={m(item.label)}
            {...(item.detail ? { description: item.detail } : {})}
            tone={item.action === "forget" ? "danger" : "default"}
            onPress={() => send(item.action, item.id)}
          />
        ))}
      </SettingsSection>
      {audio ? (
        <SettingsSection
          title={m(audio.title)}
          separated
          {...(audio.hint ? { footer: m(audio.hint) } : {})}
          problem={audio.problem ? m(audio.problem) : undefined}
        >
          <SliderRow
            icon="speaker.wave.2"
            label={m(audio.volumeLabel)}
            valueLabel={audio.valueLabel}
            min={audio.min}
            max={audio.max}
            step={audio.step}
            value={audio.volume}
            onChange={(value) => send("testVolume", String(value))}
          />
          {audio.rows.map((row) => (
            <ListRow
              key={row.key}
              icon={row.action === "stopTest" ? "stop.fill" : "play.fill"}
              tone={row.action === "stopTest" ? "danger" : "default"}
              label={m(row.label)}
              {...(row.detail ? { description: row.detail } : {})}
              disabled={row.disabled}
              onPress={() => send(row.action, state.activeId)}
            />
          ))}
        </SettingsSection>
      ) : null}
    </>
  );
}
