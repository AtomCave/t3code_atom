import {
  initialTalkieState,
  parseTalkieState,
  type TalkieAction,
  talkieView,
} from "@t3tools/client-runtime/talkie";
import { msg } from "gt-i18n";
import { useEffect, useState } from "react";

import { useMessages } from "../../i18n/messages.ts";
import { t3Platform } from "../../platform/native.ts";
import { ActivityIndicator } from "../../ui/ActivityIndicator.tsx";
import { GroupedRow, GroupedSection } from "../../ui/Grouped.tsx";
import { ActionRow, SettingsPage, SliderRow } from "./controls.tsx";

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
  const [state, setState] = useState(initialTalkieState);
  useEffect(() => {
    const platform = t3Platform();
    platform.setTalkieListener((json) => setState(parseTalkieState(json)));
    return () => {
      platform.setTalkieListener(undefined);
      platform.talkieCommand("stopTest", "");
    };
  }, []);

  const view = talkieView(state);
  const { audio } = view;
  return (
    <SettingsPage>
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
              onPress={() => t3Platform().talkieCommand(row.action, state.activeId)}
            />
          ))}
        </GroupedSection>
      ) : null}
    </SettingsPage>
  );
}
