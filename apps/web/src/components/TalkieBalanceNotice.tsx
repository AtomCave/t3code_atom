import { useAtomValue } from "@effect/atom-react";
import { getTalkieBilling } from "@t3tools/client-runtime/voice-input";
import { AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import { useGT } from "gt-react";
import { useEffect, useEffectEvent } from "react";

import { useEnvironmentSettings } from "../hooks/useSettings";
import { runEnvironmentSpeech } from "../speech/runEnvironmentSpeech";
import { localEnvironmentIdAtom } from "../state/primaryEnvironment";
import { useEnvironmentScope, usePreparedConnection } from "../state/session";
import { toastManager } from "./ui/toast";

export function TalkieBalanceNotice() {
  const id = useAtomValue(localEnvironmentIdAtom);
  return id ? <LocalNotice key={id} environmentId={id} /> : null;
}

function LocalNotice({ environmentId }: { environmentId: EnvironmentId }) {
  const gt = useGT();
  const canManage = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  const threshold = useEnvironmentSettings(environmentId, (settings) =>
    settings.talkieTtsProvider === "doubao" &&
    settings.cloudSpeechCredentials.volcengineAccessKeyId &&
    settings.cloudSpeechCredentials.volcengineSecretAccessKey
      ? settings.talkieBalanceAlertCny
      : 0,
  );
  const warn = useEffectEvent(() => {
    toastManager.add({
      type: "warning",
      title: gt`AI Talkie: low Volcengine balance`,
      description: gt`Check your available balance in Voice settings.`,
    });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep desktop alerts active when Voice settings are closed.
  useEffect(() => {
    if (!canManage || !prepared || threshold <= 0) return;
    const controller = new AbortController();
    let warned = false;
    const check = async () => {
      const report = await runEnvironmentSpeech(getTalkieBilling(prepared), {
        signal: controller.signal,
      }).catch(() => null);
      if (controller.signal.aborted || typeof report?.balanceCny !== "number") return;
      const low = report.balanceCny < threshold;
      if (low && !warned) warn();
      warned = low;
    };
    void check();
    const timer = window.setInterval(() => void check(), 30 * 60_000);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [canManage, prepared, threshold]);
  return null;
}
