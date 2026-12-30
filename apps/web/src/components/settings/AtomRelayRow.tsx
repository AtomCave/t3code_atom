import {
  atomRelayOrigin,
  DEFAULT_ATOM_RELAY_ORIGIN,
  isAtomRelayKey,
} from "@t3tools/client-runtime/atom-relay";
import type { AtomRelayState, AtomRelayUpdate } from "@t3tools/contracts/ipc";
import { T, useGT } from "gt-react";
import { QrCodeIcon } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { requestConfirmDialog } from "~/confirmDialog";
import { refreshDesktopNetworkAccessState } from "~/state/desktopNetworkAccess";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { SettingsRow } from "./settingsLayout";

export function AtomRelayRow({
  relay,
  managed,
  pairPhone,
}: {
  relay: AtomRelayState;
  managed: string | undefined;
  pairPhone: ReactNode;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [address, setAddress] = useState("");
  const [key, setKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const origin = atomRelayOrigin(address);
  const configured = relay.status !== "off";
  const paused = relay.status === "paused";
  const active = !!relay.origin && !paused;
  const canSave = !!origin && isAtomRelayKey(key.trim()) && !saving && !managed;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The desktop tunnel can disconnect or recover while this page is open.
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(
      refreshDesktopNetworkAccessState,
      relay.status === "connecting" ? 1500 : 15_000,
    );
    return () => window.clearInterval(id);
  }, [active, relay.status]);

  const status = {
    off: gt`Set up the relay first, then pair your phone by QR code.`,
    paused: gt`Disconnected. Reconnect with the saved key to pair your phone.`,
    connecting: gt`Connecting…`,
    online: pairPhone ? gt`Connected. Select Pair phone to generate a QR code.` : gt`Connected`,
    rejected: gt`Relay key rejected. Check the address and key.`,
    offline: gt`Relay unreachable. Retrying automatically.`,
    blocked: gt`Remote access is disabled by policy.`,
    locked: gt`Could not read the saved relay key. Set up the relay again.`,
  }[relay.status];

  function changeOpen(next: boolean) {
    setOpen(next);
    setAddress(relay.origin ?? DEFAULT_ATOM_RELAY_ORIGIN);
    setKey("");
    setFailed(false);
  }
  async function save(update: AtomRelayUpdate) {
    const bridge = window.desktopBridge;
    if (!bridge || saving) return;
    if (update === null) {
      const confirmed = await requestConfirmDialog(
        gt`Forget the saved relay key? You will need the key again to reconnect.`,
        { variant: "destructive" },
      );
      if (!confirmed) return;
    }
    setSaving(true);
    setFailed(false);
    try {
      await bridge.setAtomRelay(update);
      changeOpen(false);
      refreshDesktopNetworkAccessState();
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }
  const error = failed ? (
    <p role="alert" className="text-sm text-destructive">{gt`Could not save relay settings.`}</p>
  ) : null;
  return (
    <>
      <SettingsRow
        title={gt`Self-hosted relay`}
        description={relay.origin ?? status}
        status={
          <>
            {relay.origin ? status : null}
            {open ? null : error}
          </>
        }
        managed={configured ? undefined : managed}
        control={
          <div className="flex flex-wrap items-center justify-end gap-2">
            {pairPhone ??
              (!configured || active ? (
                <Button size="sm" variant="outline" disabled>
                  <QrCodeIcon aria-hidden />
                  {gt`Pair phone`}
                </Button>
              ) : null)}
            {paused ? (
              <Button
                size="sm"
                disabled={saving || !!managed}
                onClick={() => void save("reconnect")}
              >
                {gt`Reconnect`}
              </Button>
            ) : null}
            {active ? (
              <Button
                variant="outline"
                size="sm"
                disabled={saving}
                onClick={() => void save("disconnect")}
              >
                <T>Disconnect</T>
              </Button>
            ) : configured ? (
              <Button
                variant="destructive-outline"
                size="sm"
                disabled={saving}
                onClick={() => void save(null)}
              >
                {gt`Forget key`}
              </Button>
            ) : null}
            <Button
              variant={configured ? "outline" : "default"}
              size="sm"
              disabled={saving || !!managed}
              onClick={() => changeOpen(true)}
            >
              {configured ? gt`Relay settings` : gt`Set up`}
            </Button>
          </div>
        }
      />
      <Dialog open={open} onOpenChange={changeOpen}>
        <DialogPopup className="max-w-md">
          <DialogHeader>
            <DialogTitle>{gt`Relay settings`}</DialogTitle>
            <DialogDescription>
              <T>
                Use a server you trust. It can read traffic between your phone and this PC. Your
                phone only needs a pairing code.
              </T>
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="grid gap-4">
              <p className="text-sm text-muted-foreground">
                {relay.origin
                  ? gt`The key is saved on this PC. To pair a phone, close this window and select Pair phone once connected.`
                  : gt`After connecting, select Pair phone to generate a QR code.`}
              </p>
              <label className="grid gap-1.5 text-sm">
                <T>HTTPS address</T>
                <Input
                  type="url"
                  dir="ltr"
                  autoComplete="off"
                  spellCheck={false}
                  value={address}
                  onChange={(event) => setAddress(event.target.value)}
                />
              </label>
              <label className="grid gap-1.5 text-sm">
                <T>Relay key</T>
                <Input
                  type="password"
                  data-broadcast-field
                  autoComplete="new-password"
                  spellCheck={false}
                  value={key}
                  placeholder={
                    relay.origin && origin === relay.origin
                      ? gt`Key saved. Enter a new key to replace it.`
                      : gt`64 hexadecimal characters`
                  }
                  onChange={(event) => setKey(event.target.value)}
                />
              </label>
              {address && !origin ? (
                <p className="text-sm text-destructive">
                  <T>Use an HTTPS address without a path, query or credentials.</T>
                </p>
              ) : null}
              {error}
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button variant="outline" disabled={saving} onClick={() => changeOpen(false)}>
              <T>Cancel</T>
            </Button>
            <Button
              disabled={!canSave}
              onClick={() => {
                if (canSave && origin) void save({ origin, key: key.trim() });
              }}
            >
              <T>Connect</T>
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </>
  );
}
