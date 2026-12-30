import type { AtomRelayState } from "@t3tools/contracts/ipc";
import { createAdvertisedEndpoint } from "@t3tools/shared/advertisedEndpoint";

export const DEFAULT_ATOM_RELAY_ORIGIN = "https://t3.three.ink";
const RELAY_NAME = "Atom Relay";

export function atomRelayOrigin(input: string): string | null {
  const address = input.trim();
  if (!/^https:\/\/[^/?#@\\\s]+\/?$/iu.test(address)) return null;
  try {
    const url = new URL(address);
    return url.port === "0" ? null : url.origin;
  } catch {
    return null;
  }
}

export function isAtomRelayKey(input: string): boolean {
  return /^[\da-f]{64}$/iu.test(input);
}

export function atomRelayEndpoint(state: AtomRelayState | undefined) {
  if (state?.status !== "online" || !state.origin) return null;
  return createAdvertisedEndpoint({
    provider: { id: "atom-relay", label: RELAY_NAME, kind: "manual", isAddon: false },
    id: `atom-relay:${state.origin}`,
    label: RELAY_NAME,
    httpBaseUrl: state.origin,
    reachability: "public",
    source: "user",
    isDefault: true,
  });
}
