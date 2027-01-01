import {
  createTalkieStore,
  talkieMicAddress,
  talkieMicCopy as copy,
  type TalkieCommand,
  type TalkieMic,
  type TalkieStore,
} from "@t3tools/client-runtime/talkie";
import { requireOptionalNativeModule } from "expo";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useState, useSyncExternalStore } from "react";
import { ActivityIndicator, Linking, PermissionsAndroid, Platform, View } from "react-native";
import { AppText } from "../../../components/ui/AppText";
import { ListInputRow } from "../../../components/ui/ListInputRow";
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

async function execute(action: TalkieCommand, id: string) {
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
  const [store] = useState(() => createTalkieStore(Boolean(native)));
  const view = useSyncExternalStore(store.subscribe, store.getView);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The native GATT connection outlives this screen.
  useEffect(() => {
    if (!native) return;
    const subscription = native.addListener("state", ({ snapshot }) => store.receive(snapshot));
    void native.publish().catch(store.fail);
    return () => {
      subscription.remove();
      void native.command("stopTest", "").catch(() => undefined);
      void native.command("stopMic", "").catch(() => undefined);
    };
  }, [store]);

  const { audio, mic } = view;
  function send(action: TalkieCommand, id: string) {
    void execute(action, id).catch(store.fail);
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
              onPress={() => send(row.action, view.activeId)}
            />
          ))}
        </SettingsSection>
      ) : null}
      {mic ? (
        <MicrophoneSettings
          key={mic.url}
          mic={mic}
          store={store}
          activeId={view.activeId}
          send={send}
        />
      ) : null}
    </>
  );
}

function MicrophoneMeter({ store }: { readonly store: TalkieStore }) {
  const m = useMessages();
  const meter = useSyncExternalStore(store.subscribe, store.getMeter);
  if (!meter) return null;
  return (
    <View className="gap-3 p-4">
      <View className="flex-row items-center gap-3">
        <AppText className="flex-1 text-base">{m(meter.phase)}</AppText>
        <AppText className="text-sm text-foreground-muted tabular-nums">{meter.reading}</AppText>
      </View>
      <View className="h-2 rounded-full bg-subtle-strong">
        <View
          className={
            meter.above ? "h-2 rounded-full bg-emerald-500" : "h-2 rounded-full bg-primary"
          }
          style={{ width: meter.fill }}
        />
        <View
          className="absolute -top-1 h-4 w-0.5 rounded-full bg-foreground"
          style={{ left: meter.marker }}
        />
      </View>
    </View>
  );
}

function MicrophoneSettings({
  mic,
  store,
  activeId,
  send,
}: {
  readonly mic: TalkieMic;
  readonly store: TalkieStore;
  readonly activeId: string;
  readonly send: (action: TalkieCommand, id: string) => void;
}) {
  const m = useMessages();
  const [draft, setDraft] = useState(mic.url);
  const address = talkieMicAddress(mic, draft);
  return (
    <>
      {mic.showTest ? (
        <SettingsSection
          title={m(copy.title)}
          separated
          problem={mic.problem ? m(mic.problem) : undefined}
        >
          <MicrophoneMeter store={store} />
          <SliderRow
            icon="waveform"
            label={m(copy.threshold)}
            {...mic.slider}
            onChange={(value) => send("micThreshold", String(value))}
          />
          <AppText textRole="footnote" className="px-4 py-3 text-foreground-muted">
            {mic.configured ? `${m(copy.upload)}\n${mic.url}` : m(copy.offline)}
          </AppText>
          {mic.rows.map((row) => (
            <ListRow
              key={row.action}
              icon={row.icon}
              tone={row.action === "stopMic" ? "danger" : "default"}
              label={m(row.label)}
              {...(row.detail ? { description: m(row.detail) } : {})}
              disabled={address.testDisabled || row.disabled === true}
              onPress={() => send(row.action, activeId)}
            />
          ))}
          {mic.text ? (
            <AppText selectable className="px-4 py-3 text-base leading-normal text-foreground">
              {mic.text}
            </AppText>
          ) : null}
          {mic.text ? (
            <ListRow icon="trash" label={m(copy.clear)} onPress={() => send("clearMic", "")} />
          ) : null}
        </SettingsSection>
      ) : null}
      <SettingsSection
        title={m(copy.asr)}
        separated
        footer={m(copy.format)}
        problem={mic.configProblem ? m(mic.configProblem) : undefined}
      >
        <ListInputRow
          accessibilityLabel={m(copy.address)}
          placeholder={address.placeholder}
          keyboard="url"
          value={draft}
          disabled={mic.active}
          onChangeText={setDraft}
          returnKeyType="done"
          onSubmit={(value) => {
            const submitted = talkieMicAddress(mic, value);
            if (!submitted.saveDisabled) send("saveAsr", submitted.url);
          }}
        />
        <ListRow
          icon="checkmark"
          label={m(copy.save)}
          disabled={address.saveDisabled}
          onPress={() => send("saveAsr", address.url)}
        />
        {mic.configured ? (
          <ListRow
            icon="trash"
            tone="danger"
            label={m(copy.remove)}
            disabled={mic.active}
            onPress={() => send("clearAsr", "")}
          />
        ) : null}
      </SettingsSection>
    </>
  );
}
