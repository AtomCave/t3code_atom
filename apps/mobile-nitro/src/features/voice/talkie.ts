import { createTalkieSession } from "@t3tools/client-runtime/talkie-session";
import { Platform } from "nitro-ui-core";
import { randomUUID, t3Platform } from "../../platform/native.ts";
import { environmentPresentations } from "../../state/environments.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { environmentSession, readEnvironmentScope } from "../../state/server.ts";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads.ts";
import { runSpeech } from "../../state/voice.ts";

export const talkieSession = createTalkieSession({
  registry: appAtomRegistry,
  presentations: environmentPresentations.presentationsAtom,
  prepared: environmentSession.preparedConnectionValueAtom,
  hasScope: readEnvironmentScope,
  state: environmentThreadDetails.stateAtom,
  start: threadEnvironment.startTurn,
  runSpeech,
  uuid: randomUUID,
  transcript: (payload) => t3Platform().talkieCommand("transcript", payload),
  work: (payload) => t3Platform().talkieCommand("work", payload),
  speak: (payload) => t3Platform().talkieCommand("speak", payload),
});

export function installTalkie() {
  if (Platform.OS !== "android") return () => {};
  const platform = t3Platform();
  platform.setTalkieListener(talkieSession.store.receive);
  return () => platform.setTalkieListener(undefined);
}
