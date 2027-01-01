import { getTalkieBilling } from "@t3tools/client-runtime/voice-input";
import { AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { T, useGT, useLocale } from "gt-react";
import { useState } from "react";

import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope, usePreparedConnection } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { useCloudRead } from "./CloudVoiceConfiguration";
import { SecretInput } from "./SecretInput";
import { SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

function BillingKeys({
  environmentId,
  configured,
  refresh,
}: {
  environmentId: EnvironmentId;
  configured: boolean;
  refresh: () => void;
}) {
  const gt = useGT();
  const accessKeyLabel = gt`Access Key ID (AK)`;
  const secretKeyLabel = gt`Secret Access Key (SK)`;
  const [editing, setEditing] = useState(false);
  const [id, setId] = useState("");
  const [secret, setSecret] = useState("");
  const [saving, setSaving] = useState(false);
  const update = useAtomCommand(serverEnvironment.updateSettings, {
    label: "save Volcengine billing credentials",
  });
  const close = () => {
    setEditing(false);
    setId("");
    setSecret("");
  };
  const save = async (volcengineAccessKeyId: string, volcengineSecretAccessKey: string) => {
    setSaving(true);
    try {
      const result = await update({
        environmentId,
        input: {
          patch: { cloudSpeechCredentials: { volcengineAccessKeyId, volcengineSecretAccessKey } },
        },
      });
      if (result._tag === "Success") {
        close();
        refresh();
      }
    } finally {
      setSaving(false);
    }
  };
  if (!editing)
    return (
      <Button type="button" size="sm" variant="outline" onClick={() => setEditing(true)}>
        {configured ? gt`Manage billing keys` : gt`Set up balance checks`}
      </Button>
    );
  return (
    <form
      className="grid w-full gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (!saving && id.trim() && secret.trim()) void save(id.trim(), secret.trim());
      }}
    >
      <p className="text-xs text-muted-foreground">
        <T>
          Use a Volcengine IAM user with only the QueryBalanceAcct permission. These keys are
          optional for speech synthesis.
        </T>
      </p>
      <div className="grid gap-2 sm:grid-cols-2">
        <SecretInput
          aria-label={accessKeyLabel}
          placeholder={accessKeyLabel}
          value={id}
          disabled={saving}
          onChange={(e) => setId(e.currentTarget.value)}
        />
        <SecretInput
          aria-label={secretKeyLabel}
          placeholder={secretKeyLabel}
          value={secret}
          disabled={saving}
          onChange={(e) => setSecret(e.currentTarget.value)}
        />
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        {configured && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={saving}
            onClick={() => void save("", "")}
          >
            <T>Remove billing keys</T>
          </Button>
        )}
        <Button type="button" size="sm" variant="outline" disabled={saving} onClick={close}>
          <T>Cancel</T>
        </Button>
        <Button type="submit" size="sm" disabled={saving || !id.trim() || !secret.trim()}>
          <T>Save and refresh</T>
        </Button>
      </div>
    </form>
  );
}

export function TalkieBillingRows({ environmentId }: { environmentId: EnvironmentId }) {
  const gt = useGT();
  const locale = useLocale();
  const setting = useSearchableSetting();
  const canManage = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  const configured = useScopedSettings(({ cloudSpeechCredentials: c }) =>
    Boolean(c.volcengineAccessKeyId && c.volcengineSecretAccessKey),
  );
  const threshold = useScopedSettings((settings) => settings.talkieBalanceAlertCny);
  const update = useUpdateScopedSettings();
  const [result, refresh] = useCloudRead(canManage ? prepared : null, getTalkieBilling);
  const report = AsyncResult.isSuccess(result) ? result.value : null;
  const balance = report?.balanceCny;
  const today = report?.today;
  const count = new Intl.NumberFormat(locale);
  const money = new Intl.NumberFormat(locale, {
    style: "currency",
    currency: "CNY",
    maximumFractionDigits: 5,
  });
  const alertLabel = gt`Low balance alert (CNY)`;
  if (!canManage || !prepared) return null;
  return (
    <>
      <SettingsRow
        serverScoped
        {...setting("talkie-billing")}
        title={gt`Doubao usage today`}
        description={gt`This desktop only. Each Chinese character counts twice. Estimates exclude discounts and prepaid credits.`}
        control={
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={refresh}
            disabled={result.waiting}
          >
            <T>Refresh</T>
          </Button>
        }
      >
        {today ? (
          <dl className="grid w-full grid-cols-3 gap-3 py-2">
            {[
              [gt`Characters`, count.format(today.characters)],
              [gt`Billable characters`, count.format(today.billableCharacters)],
              [gt`Estimated cost`, money.format(today.estimatedCny)],
            ].map(([label, value]) => (
              <div key={label} className="min-w-0">
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="mt-1 font-medium tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
        ) : result.waiting ? (
          gt`Loading…`
        ) : (
          gt`Usage unavailable. Refresh to try again.`
        )}
      </SettingsRow>
      <SettingsRow
        serverScoped
        settingKeys={["cloudSpeechCredentials"]}
        {...setting("talkie-balance")}
        title={gt`Volcengine available balance`}
        description={
          configured
            ? undefined
            : gt`An optional AK/SK pair is required to check the account balance.`
        }
      >
        <div className="flex w-full flex-wrap items-center justify-between gap-2 py-1">
          {configured && (
            <div aria-live="polite" className="text-sm tabular-nums">
              {typeof balance === "number" ? (
                <>
                  <span className="font-medium">{money.format(balance)}</span>
                  {threshold > 0 && balance < threshold && (
                    <p role="alert" className="text-destructive">
                      <T>Low balance. Top up to keep voice playback available.</T>
                    </p>
                  )}
                </>
              ) : result.waiting ? (
                gt`Loading…`
              ) : (
                gt`Balance unavailable. Check the keys, permissions and connection.`
              )}
            </div>
          )}
          <BillingKeys environmentId={environmentId} configured={configured} refresh={refresh} />
        </div>
      </SettingsRow>
      {configured && (
        <SettingsRow
          serverScoped
          settingKeys={["talkieBalanceAlertCny"]}
          {...setting("talkie-balance-alert")}
          title={alertLabel}
          description={gt`The desktop checks every 30 minutes. Set to 0 to turn off alerts.`}
          control={
            <Input
              key={threshold}
              type="number"
              min={0}
              step="0.01"
              aria-label={alertLabel}
              className="w-28"
              defaultValue={threshold}
              onBlur={(event) => {
                const input = event.currentTarget;
                if (!input.value || !input.validity.valid) input.value = String(threshold);
                else if (input.valueAsNumber !== threshold)
                  update({ talkieBalanceAlertCny: input.valueAsNumber });
              }}
            />
          }
        />
      )}
    </>
  );
}
