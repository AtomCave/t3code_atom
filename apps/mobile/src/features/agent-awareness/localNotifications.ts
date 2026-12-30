import { startLocalAgentNotifications } from "@t3tools/client-runtime/state/local-agent-notifications";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { getMessages, mSource, onLocaleChange, type M } from "gt-react-native";

import { environmentCatalog } from "../../connection/catalog";
import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom } from "../../state/preferences";
import { environmentProjects } from "../../state/projects";
import { environmentShell } from "../../state/shell";
import { environmentThreadShells } from "../../state/threads";
import {
  clearLocalAgentNotifications,
  supportsLocalAgentNotifications,
  updateLocalAgentNotifications,
} from "./androidNotifications";
import { notificationStatusAtom } from "./notificationPermissions";

export function installLocalAgentNotifications() {
  if (!supportsLocalAgentNotifications()) return () => {};
  const preferencesAtom = Atom.make((get) => {
    const permission = get(notificationStatusAtom);
    const preferences = get(mobilePreferencesAtom);
    if (permission === "checking" || !AsyncResult.isSuccess(preferences)) return null;
    return permission === "enabled"
      ? preferences.value
      : { localAgentAlertsEnabled: false, liveActivitiesEnabled: false };
  });
  let messages: M = mSource;
  const refreshMessages = () => {
    void getMessages().then(
      (resolve) => {
        messages = resolve;
      },
      () => {
        messages = mSource;
      },
    );
  };
  refreshMessages();
  const stopLanguage = onLocaleChange(refreshMessages);
  const stop = startLocalAgentNotifications({
    registry: appAtomRegistry,
    threadsAtom: environmentThreadShells.visibleThreadShellsAtom,
    catalogValueAtom: environmentCatalog.catalogValueAtom,
    shellStateAtom: environmentShell.stateValueAtom,
    projectAtom: environmentProjects.projectAtom,
    preferencesAtom,
    messages: () => messages,
    update: updateLocalAgentNotifications,
    clear: clearLocalAgentNotifications,
  });
  return () => {
    stopLanguage();
    stop();
  };
}
