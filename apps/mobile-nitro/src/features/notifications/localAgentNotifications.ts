import { startLocalAgentNotifications } from "@t3tools/client-runtime/state/local-agent-notifications";
import * as Atom from "effect/reactivity/Atom";

import { m } from "../../i18n/messages.ts";
import { onAppStateChange } from "../../platform/deviceSignals.ts";
import { t3Platform } from "../../platform/native.ts";
import { environmentCatalog, environmentShell } from "../../state/environments.ts";
import { preferencesAtom, preferencesLoadedAtom } from "../../state/preferences.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { environmentProjects, environmentThreadShells } from "../../state/threads.ts";
import {
  appUrlScheme,
  type NotificationPermission,
  readNotificationPermission,
  requestNotificationPermission,
  usesLocalAgentNotifications,
} from "./pushRegistration.ts";

export const localNotificationPermissionAtom = Atom.make<NotificationPermission | null>(null).pipe(
  Atom.keepAlive,
);

export async function requestLocalNotificationPermission() {
  const permission = await requestNotificationPermission();
  appAtomRegistry.set(localNotificationPermissionAtom, permission);
  return permission;
}

export function installLocalAgentNotifications() {
  if (!usesLocalAgentNotifications()) return;
  const platform = t3Platform();
  const scheme = appUrlScheme(platform.getAppBuild().bundleId);
  const refresh = () =>
    void readNotificationPermission()
      .catch(() => "undetermined" as const)
      .then((permission) => appAtomRegistry.set(localNotificationPermissionAtom, permission));
  refresh();
  const stopRefresh = onAppStateChange((state) => {
    if (state === "active") refresh();
  });
  const stop = startLocalAgentNotifications({
    registry: appAtomRegistry,
    threadsAtom: environmentThreadShells.visibleThreadShellsAtom,
    catalogValueAtom: environmentCatalog.catalogValueAtom,
    shellStateAtom: environmentShell.stateValueAtom,
    projectAtom: environmentProjects.projectAtom,
    messages: () => m,
    preferencesAtom: Atom.make((get) => {
      const permission = get(localNotificationPermissionAtom);
      if (permission === null || !get(preferencesLoadedAtom)) return null;
      return permission === "granted"
        ? get(preferencesAtom)
        : { localAgentAlertsEnabled: false, liveActivitiesEnabled: false };
    }),
    update: (ongoingEnabled, data) =>
      platform.updateLocalAgentNotifications(scheme, ongoingEnabled, data),
    clear: () => platform.clearLocalAgentNotifications(),
  });
  return () => {
    stopRefresh();
    stop();
  };
}
