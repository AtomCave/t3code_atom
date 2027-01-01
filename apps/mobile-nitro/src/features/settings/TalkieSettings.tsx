import { useAtomValue } from "@effect/atom-react";
import { talkieSettings } from "@t3tools/client-runtime/talkie-session";
import {
  talkieMicCopy as copy,
  type TalkieAction,
  type TalkieMic,
  type TalkieStore,
} from "@t3tools/client-runtime/talkie";
import { msg } from "gt-i18n";
import { Text, View } from "nitro-ui-renderer";
import { type ReactNode, useEffect, useState, useSyncExternalStore } from "react";

import { useMessages } from "../../i18n/messages.ts";
import { environmentPresentations } from "../../state/environments.ts";
import { talkieSession as session } from "../voice/talkie.ts";
import { copyText, t3Platform } from "../../platform/native.ts";
import { ActivityIndicator } from "../../ui/ActivityIndicator.tsx";
import { GroupedRow, GroupedSection } from "../../ui/Grouped.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { useTheme } from "../../ui/theme.ts";
import { ActionRow, ChoiceMenuRow, SettingsPage, SliderRow } from "./controls.tsx";

const { store } = session;

const icons = {
  scan: "magnifyingglass",
  stop: "stop.fill",
  connect: "link",
  disconnect: "xmark.circle",
  forget: "trash",
  settings: "gearshape",
} satisfies Record<TalkieAction["action"], string>;

export function TalkieSettings() {
  const m = useMessages();
  const view = useSyncExternalStore(store.subscribe, store.getView);
  useEffect(() => () => t3Platform().talkieCommand("leaveSettings", ""), []);
  const hosts = useAtomValue(environmentPresentations.presentationsAtom);
  const status = useSyncExternalStore(session.subscribe, session.getStatus);
  const voice = talkieSettings(hosts, view.destination ?? "", status, view.speechFailed ?? false);

  const { audio, mic } = view;
  return (
    <SettingsPage lazy>
      <GroupedSection
        title={m(msg("Bluetooth"))}
        {...(view.hint ? { footer: m(view.hint) } : {})}
        separated
      >
        <GroupedRow
          icon={view.connected ? "checkmark.circle" : "cpu"}
          title={view.title}
          subtitle={m(view.message)}
          subtitleLines={0}
          accessory={view.busy ? <ActivityIndicator /> : null}
        />
        {view.deviceSettings.map((setting) => (
          <ChoiceMenuRow<string>
            key={setting.action}
            icon={setting.icon}
            label={m(setting.label)}
            selected={setting.selected.id}
            options={setting.options}
            disabled={view.settingsDisabled}
            onSelect={(id) => t3Platform().talkieCommand(setting.action, id)}
          />
        ))}
        {view.actions.map(({ action, id, label, detail }) => (
          <ActionRow
            key={`${action}:${id}`}
            icon={icons[action]}
            title={m(label)}
            line={detail || undefined}
            destructive={action === "forget"}
            onPress={() => {
              if (action === "settings") t3Platform().openAppSettings();
              else t3Platform().talkieCommand(action, id);
            }}
          />
        ))}
      </GroupedSection>
      {view.connected && view.destination !== undefined ? (
        <GroupedSection title={m(voice.title)} footer={m(voice.hint)} separated>
          <GroupedRow
            icon="waveform"
            title={voice.current}
            {...(voice.status ? { subtitle: m(voice.status) } : {})}
            subtitleLines={0}
          />
          {voice.rows.map((row) => (
            <ActionRow
              key={row.id}
              icon={row.id === "off" ? "stop.fill" : "link"}
              title={row.id === "off" ? m(row.label) : row.label}
              onPress={() => t3Platform().talkieCommand("destination", row.id)}
            />
          ))}
        </GroupedSection>
      ) : null}
      {audio ? (
        <TestSection
          kind="speaker"
          title={m(audio.title)}
          {...(audio.hint ? { footer: m(audio.hint) } : {})}
          problem={audio.problem ? m(audio.problem) : undefined}
        >
          <SliderRow
            icon="waveform"
            label={m(audio.volumeLabel)}
            value={audio.volume}
            valueLabel={audio.valueLabel}
            min={audio.min}
            max={audio.max}
            step={audio.step}
            onChange={(value) => t3Platform().talkieCommand("testVolume", String(value))}
          />
          {audio.rows.map((row) => (
            <ActionRow
              key={row.key}
              icon={row.action === "stopTest" ? "stop.fill" : "play.fill"}
              title={m(row.label)}
              line={row.detail || undefined}
              destructive={row.action === "stopTest"}
              disabled={row.disabled}
              onPress={() => t3Platform().talkieCommand(row.action, view.activeId)}
            />
          ))}
        </TestSection>
      ) : null}
      {mic?.showTest ? (
        <MicrophoneSettings mic={mic} store={store} activeId={view.activeId} />
      ) : null}
    </SettingsPage>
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
  const theme = useTheme();
  const speaker = props.kind === "speaker";
  return (
    <GroupedSection
      separated
      {...(expanded && props.footer ? { footer: props.footer } : {})}
      problem={expanded ? props.problem : undefined}
    >
      <GroupedRow
        icon={speaker ? "waveform" : "mic"}
        title={props.title}
        accessory={
          <Icon name={expanded ? "chevron.up" : "chevron.down"} size={16} color={theme.muted} />
        }
        onPress={() => {
          if (expanded)
            t3Platform().talkieCommand(speaker ? "leaveSpeakerTest" : "leaveMicTest", "");
          setExpanded(!expanded);
        }}
      />
      {expanded ? props.children : null}
    </GroupedSection>
  );
}

function MicrophoneMeter({ store }: { readonly store: TalkieStore }) {
  const m = useMessages();
  const theme = useTheme();
  const meter = useSyncExternalStore(store.subscribe, store.getMeter);
  if (!meter) return null;
  return (
    <View layout={{ padding: 18, gap: 12 }}>
      <View layout={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <Text fontSize={17} numberOfLines={0} color={theme.foreground} layout={{ flex: 1 }}>
          {m(meter.phase)}
        </Text>
        <Text fontSize={15} color={theme.muted}>
          {meter.reading}
        </Text>
      </View>
      <View layout={{ height: 8 }} style={{ background: theme.subtleStrong, cornerRadius: 4 }}>
        <View
          layout={{ height: 8, width: meter.fill }}
          style={{ background: meter.above ? theme.online : theme.primary, cornerRadius: 4 }}
        />
        <View
          layout={{ position: "absolute", top: -4, left: meter.marker, height: 16, width: 2 }}
          style={{ background: theme.foreground, cornerRadius: 1 }}
        />
      </View>
    </View>
  );
}

function MicrophoneSettings({
  mic,
  store,
  activeId,
}: {
  readonly mic: TalkieMic;
  readonly store: TalkieStore;
  readonly activeId: string;
}) {
  const m = useMessages();
  const theme = useTheme();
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
        onChange={(value) => t3Platform().talkieCommand("micThreshold", String(value))}
      />
      <Text
        fontSize={14}
        color={theme.muted}
        numberOfLines={0}
        layout={{ paddingHorizontal: 18, paddingVertical: 12 }}
      >
        {mic.configured ? m(copy.upload) : m(copy.offline)}
      </Text>
      {mic.rows.map((row) => (
        <GroupedRow
          key={row.action}
          icon={row.icon}
          {...(row.action === "stopMic" ? { tint: theme.danger } : {})}
          title={m(row.label)}
          {...(row.detail ? { subtitle: m(row.detail), subtitleLines: 0 } : {})}
          disabled={mic.disabled || row.disabled === true}
          onPress={() => t3Platform().talkieCommand(row.action, activeId)}
        />
      ))}
      {mic.text ? (
        <Text fontSize={17} numberOfLines={0} color={theme.foreground} layout={{ padding: 18 }}>
          {mic.text}
        </Text>
      ) : null}
      {mic.text ? (
        <ActionRow icon="doc.on.doc" title={m(copy.copy)} onPress={() => copyText(mic.text)} />
      ) : null}
      {mic.text ? (
        <ActionRow
          icon="trash"
          title={m(copy.clear)}
          onPress={() => t3Platform().talkieCommand("clearMic", "")}
        />
      ) : null}
    </TestSection>
  );
}
