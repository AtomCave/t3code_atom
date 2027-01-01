import { useAtomValue } from "@effect/atom-react";
import { talkieSettings } from "@t3tools/client-runtime/talkie-session";
import {
  talkieMicCopy as copy,
  type TalkieCommand,
  type TalkieMic,
  type TalkieStore,
} from "@t3tools/client-runtime/talkie";
import { useGT, useMessages } from "gt-react-native";
import { type ReactNode, useEffect, useState, useSyncExternalStore } from "react";
import { ActivityIndicator, View } from "react-native";
import { AppText } from "../../../components/ui/AppText";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { ListRow } from "../../../components/ui/ListRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { RowPressable } from "../../../components/ui/RowPressable";
import { SliderRow } from "../../../components/ui/SliderRow";
import { environmentPresentations } from "../../../state/presentation";
import { sendTalkieCommand as send, talkieSession as session } from "../../voice-input/talkie";
import { SettingsSection } from "./SettingsSection";
import { SettingsSelectRow } from "./SettingsSelectRow";

const { store } = session;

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
  const view = useSyncExternalStore(store.subscribe, store.getView);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Stop hardware tests when leaving settings, keeping the Bluetooth session alive.
  useEffect(() => () => send("leaveSettings", ""), []);
  const hosts = useAtomValue(environmentPresentations.presentationsAtom);
  const status = useSyncExternalStore(session.subscribe, session.getStatus);
  const voice = talkieSettings(hosts, view.destination ?? "", status, view.speechFailed ?? false);

  const { audio, mic } = view;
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
        {view.deviceSettings.map((setting) => (
          <SettingsSelectRow
            key={setting.action}
            icon={setting.icon}
            label={m(setting.label)}
            value={m(setting.selected.title)}
            disabled={view.settingsDisabled}
            actions={setting.options.map(({ id, title }) => ({
              id,
              title: m(title),
              state: id === setting.selected.id ? "on" : "off",
            }))}
            onSelect={(id) => send(setting.action, id)}
          />
        ))}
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
      {view.connected && view.destination !== undefined ? (
        <SettingsSection title={m(voice.title)} footer={m(voice.hint)} separated>
          <ListRowLayout
            icon="waveform"
            label={voice.current}
            {...(voice.status ? { description: m(voice.status) } : {})}
          />
          {voice.rows.map((row) => (
            <ListRow
              key={row.id}
              icon={row.id === "off" ? "stop.fill" : "link"}
              label={row.id === "off" ? m(row.label) : row.label}
              onPress={() => send("destination", row.id)}
            />
          ))}
        </SettingsSection>
      ) : null}
      {audio ? (
        <TestSection
          kind="speaker"
          title={m(audio.title)}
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
        </TestSection>
      ) : null}
      {mic?.showTest ? (
        <MicrophoneSettings mic={mic} store={store} activeId={view.activeId} send={send} />
      ) : null}
    </>
  );
}

function TestSection(props: {
  readonly kind: "speaker" | "mic";
  readonly title: string;
  readonly footer?: string;
  readonly problem?: string | undefined;
  readonly children: ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const speaker = props.kind === "speaker";
  return (
    <SettingsSection
      separated
      {...(expanded && props.footer ? { footer: props.footer } : {})}
      problem={expanded ? props.problem : undefined}
    >
      <RowPressable
        accessibilityRole="button"
        accessibilityLabel={props.title}
        accessibilityState={{ expanded }}
        onPress={() => {
          if (expanded) send(speaker ? "leaveSpeakerTest" : "leaveMicTest", "");
          setExpanded(!expanded);
        }}
      >
        <ListRowLayout
          icon={speaker ? "speaker.wave.2" : "mic"}
          label={props.title}
          accessory={
            <SymbolView
              name={expanded ? "chevron.up" : "chevron.down"}
              size={16}
              tintColorClassName="accent-chevron"
            />
          }
        />
      </RowPressable>
      {expanded ? props.children : null}
    </SettingsSection>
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
  return (
    <TestSection
      kind="mic"
      title={m(copy.title)}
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
        {mic.configured ? m(copy.upload) : m(copy.offline)}
      </AppText>
      {mic.rows.map((row) => (
        <ListRow
          key={row.action}
          icon={row.icon}
          tone={row.action === "stopMic" ? "danger" : "default"}
          label={m(row.label)}
          {...(row.detail ? { description: m(row.detail) } : {})}
          disabled={mic.disabled || row.disabled === true}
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
    </TestSection>
  );
}
