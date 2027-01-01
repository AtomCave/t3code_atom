import { resolveBrowserAddressEdit } from "@t3tools/client-runtime/browser-address-edit";
import {
  createTalkieStore,
  talkieMicAddress,
  talkieMicCopy as copy,
  type TalkieAction,
  type TalkieMic,
  type TalkieStore,
} from "@t3tools/client-runtime/talkie";
import { msg } from "gt-i18n";
import { Text, TextInput, View } from "nitro-ui-renderer";
import { useEffect, useState, useSyncExternalStore } from "react";

import { useMessages } from "../../i18n/messages.ts";
import { copyText, t3Platform } from "../../platform/native.ts";
import { ActivityIndicator } from "../../ui/ActivityIndicator.tsx";
import { GroupedRow, GroupedSection } from "../../ui/Grouped.tsx";
import { useTheme } from "../../ui/theme.ts";
import { ActionRow, SETTINGS_SECTION_GAP, SettingsPage, SliderRow } from "./controls.tsx";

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
  const [store] = useState(() => createTalkieStore());
  const view = useSyncExternalStore(store.subscribe, store.getView);
  useEffect(() => {
    const platform = t3Platform();
    platform.setTalkieListener(store.receive);
    return () => {
      platform.setTalkieListener(undefined);
      platform.talkieCommand("stopTest", "");
      platform.talkieCommand("stopMic", "");
    };
  }, [store]);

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
      {audio ? (
        <GroupedSection
          title={m(audio.title)}
          {...(audio.hint ? { footer: m(audio.hint) } : {})}
          problem={audio.problem ? m(audio.problem) : undefined}
          separated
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
        </GroupedSection>
      ) : null}
      {mic ? (
        <MicrophoneSettings key={mic.url} mic={mic} store={store} activeId={view.activeId} />
      ) : null}
    </SettingsPage>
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
  const [draft, setDraft] = useState(mic.url);
  const address = talkieMicAddress(mic, draft);
  return (
    <View layout={{ gap: SETTINGS_SECTION_GAP }}>
      {mic.showTest ? (
        <GroupedSection
          title={m(copy.title)}
          separated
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
            {mic.configured ? `${m(copy.upload)}\n${mic.url}` : m(copy.offline)}
          </Text>
          {mic.rows.map((row) => (
            <GroupedRow
              key={row.action}
              icon={row.icon}
              {...(row.action === "stopMic" ? { tint: theme.danger } : {})}
              title={m(row.label)}
              {...(row.detail ? { subtitle: m(row.detail), subtitleLines: 0 } : {})}
              disabled={address.testDisabled || row.disabled === true}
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
        </GroupedSection>
      ) : null}
      <GroupedSection
        title={m(copy.asr)}
        separated
        footer={m(copy.format)}
        problem={mic.configProblem ? m(mic.configProblem) : undefined}
      >
        <View layout={{ paddingHorizontal: 18, paddingVertical: 6 }}>
          <TextInput
            defaultValue={mic.url}
            placeholder={address.placeholder}
            verbatim
            multiline
            layout={{ height: 48, paddingTop: 12 }}
            style={{ opacity: mic.active ? 0.5 : 1 }}
            onTextChanged={(change) => setDraft(change.text)}
            onBeforeTextChange={(edit) => {
              if (mic.active) return edit.text;
              const result = resolveBrowserAddressEdit(edit);
              if (result.submit !== null) {
                const submitted = talkieMicAddress(mic, result.submit);
                if (!submitted.saveDisabled) t3Platform().talkieCommand("saveAsr", submitted.url);
              }
              return result.nextText;
            }}
          />
        </View>
        <ActionRow
          icon="checkmark"
          title={m(copy.save)}
          disabled={address.saveDisabled}
          onPress={() => t3Platform().talkieCommand("saveAsr", address.url)}
        />
        {mic.configured ? (
          <ActionRow
            icon="trash"
            destructive
            title={m(copy.remove)}
            disabled={mic.active}
            onPress={() => t3Platform().talkieCommand("clearAsr", "")}
          />
        ) : null}
      </GroupedSection>
    </View>
  );
}
