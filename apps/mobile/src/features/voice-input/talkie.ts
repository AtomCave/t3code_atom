import { createTalkieSession } from "@t3tools/client-runtime/talkie-session";
import type { TalkieCommand } from "@t3tools/client-runtime/talkie";
import { requireOptionalNativeModule } from "expo";
import { AppRegistry, Linking, PermissionsAndroid, Platform } from "react-native";
import { uuidv4 } from "../../lib/uuid";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentPresentations } from "../../state/presentation";
import { environmentSession, readEnvironmentScope } from "../../state/session";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { runSpeech } from "./voiceDestination";

interface TalkieModule {
  addListener(event: "state", listener: (event: { snapshot: string }) => void): { remove(): void };
  publish(): Promise<void>;
  command(action: string, id: string): Promise<void>;
}

const native = requireOptionalNativeModule<TalkieModule>("T3Talkie");

async function execute(action: TalkieCommand, id: string) {
  if (action === "settings") return Linking.openSettings();
  const { BLUETOOTH_CONNECT, BLUETOOTH_SCAN, ACCESS_FINE_LOCATION } =
    PermissionsAndroid.PERMISSIONS;
  if (action === "scan") {
    await PermissionsAndroid.requestMultiple(
      Number(Platform.Version) >= 31 ? [BLUETOOTH_SCAN, BLUETOOTH_CONNECT] : [ACCESS_FINE_LOCATION],
    );
  } else if (action === "connect" && Number(Platform.Version) >= 31) {
    await PermissionsAndroid.request(BLUETOOTH_CONNECT);
  }
  // Native checks the current grants, including denial or revocation during the request.
  await native?.command(action, id);
}

export function sendTalkieCommand(action: TalkieCommand, id: string) {
  void execute(action, id).catch(talkieSession.store.fail);
}

export const talkieSession = createTalkieSession(
  {
    registry: appAtomRegistry,
    presentations: environmentPresentations.presentationsAtom,
    prepared: environmentSession.preparedConnectionValueAtom,
    hasScope: readEnvironmentScope,
    state: environmentThreadDetails.stateAtom,
    start: threadEnvironment.startTurn,
    runSpeech,
    uuid: uuidv4,
    transcript: (payload) => sendTalkieCommand("transcript", payload),
    work: (payload) => sendTalkieCommand("work", payload),
    speak: (payload) => sendTalkieCommand("speak", payload),
  },
  Boolean(native),
);

export function installTalkie() {
  if (!native) return () => {};
  AppRegistry.registerHeadlessTask(
    "T3TalkieVoice",
    () =>
      ({ voiceId, pcm }: { voiceId: string; pcm: string }) =>
        talkieSession.runButtonAudio(voiceId, pcm),
  );
  const { store } = talkieSession;
  const listener = native.addListener("state", ({ snapshot }) => store.receive(snapshot));
  void native.publish().catch(store.fail);
  return () => listener.remove();
}
