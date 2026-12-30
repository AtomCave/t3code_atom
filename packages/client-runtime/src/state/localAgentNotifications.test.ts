import { EnvironmentId, RunId, RuntimeRequestId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { describe, expect, it, vi } from "vite-plus/test";

import { isUsedInBackground } from "../connection/backgroundUse.ts";
import { PrimaryConnectionTarget } from "../connection/model.ts";
import { startLocalAgentNotifications } from "./localAgentNotifications.ts";
import { presentThreadShell, type EnvironmentThreadShell } from "./models.ts";
import { v2Now, v2Project, v2ThreadShell } from "./orchestrationV2TestFixtures.ts";
import { EMPTY_SHELL_STATE, type EnvironmentShellState } from "./shell.ts";

const environmentId = EnvironmentId.make("host");
const row = (
  status: OrchestrationV2ThreadShell["status"],
  overrides: Partial<OrchestrationV2ThreadShell> = {},
) =>
  presentThreadShell(environmentId, {
    ...v2ThreadShell,
    latestRunId: RunId.make("run"),
    status,
    ...overrides,
  });

function setup() {
  const registry = AtomRegistry.make();
  const preferencesAtom = Atom.make<{
    notificationsOnlyWhenNeeded?: boolean;
    localAgentAlertsEnabled?: boolean;
    liveActivitiesEnabled?: boolean;
  }>({});
  const threadsAtom = Atom.make<ReadonlyArray<EnvironmentThreadShell>>([]);
  const shell = Atom.make<EnvironmentShellState>({ ...EMPTY_SHELL_STATE, status: "cached" });
  const project = Atom.make({ ...v2Project, environmentId });
  const catalogValueAtom = Atom.make({
    isReady: true,
    entries: new Map([
      [
        environmentId,
        {
          target: new PrimaryConnectionTarget({
            environmentId,
            label: "Host",
            httpBaseUrl: "https://example.test",
            wsBaseUrl: "wss://example.test",
          }),
          profile: Option.none(),
          enabled: true,
        },
      ],
    ]),
  });
  const update = vi.fn<(enabled: boolean, data: Record<string, string>) => void>();
  const clear = vi.fn();
  const stop = startLocalAgentNotifications({
    registry,
    preferencesAtom,
    threadsAtom,
    catalogValueAtom,
    projectAtom: () => project,
    shellStateAtom: () => shell,
    update,
    clear,
  });
  return {
    prefs: (prefs: Atom.Type<typeof preferencesAtom>) => registry.set(preferencesAtom, prefs),
    show: (...rows: EnvironmentThreadShell[]) => registry.set(threadsAtom, rows),
    sync: (status: EnvironmentShellState["status"]) =>
      registry.set(shell, { ...EMPTY_SHELL_STATE, status }),
    unpair: () => registry.set(catalogValueAtom, { isReady: true, entries: new Map() }),
    alerts: () => update.mock.calls.map(([, data]) => data).filter((data) => data.alert_id),
    update,
    clear,
    [Symbol.dispose]() {
      stop();
      registry.dispose();
    },
  };
}

describe("local agent notifications", () => {
  it("ignores cached work and past results, then delivers one finish through a reconnect", () => {
    using app = setup();
    app.show(row("running"));
    expect(app.update).toHaveBeenLastCalledWith(true, { active: "false" });
    app.show(row("completed"));
    app.sync("live");
    app.show(
      row("completed", { title: "Renamed" }),
      row("failed", { id: ThreadId.make("older"), latestRunCompletedAt: v2Now }),
    );
    expect(app.alerts()).toHaveLength(0);
    app.show(row("running", { title: "One\nTwo\tThree" }));
    expect(app.update).toHaveBeenLastCalledWith(
      true,
      expect.objectContaining({
        activity_line_0: "Working\tOne Two Three\tProject",
        activity_status_0: "Running",
        activity_action: "Open thread",
        activity_dismiss: "Hide",
        activity_path: "/threads/host/thread-v2",
      }),
    );
    app.sync("synchronizing");
    app.show(row("completed"));
    expect(isUsedInBackground(environmentId)).toBe(true);
    expect(app.alerts()).toHaveLength(0);
    app.sync("live");
    app.show(row("completed", { title: "Updated title" }));
    expect(isUsedInBackground(environmentId)).toBe(false);
    expect(app.alerts()).toMatchObject([
      {
        active: "false",
        alert_path: "/threads/host/thread-v2",
        alert_title: "Thread",
        alert_body: "Finished · Project",
        activity_phase: "completed",
      },
    ]);
  });

  it("prioritizes actionable cards, distinguishes requests and still alerts failures in quiet mode", () => {
    using app = setup();
    app.prefs({ notificationsOnlyWhenNeeded: true });
    app.sync("live");
    const other = row("running", { id: ThreadId.make("other") });
    const ask = (id: string, kind: "command" | "user_input") =>
      row("waiting", {
        pendingRuntimeRequest: { id: RuntimeRequestId.make(id), kind, createdAt: v2Now },
      });
    app.show(other, ask("1", "command"));
    app.show(other, ask("1", "command"));
    app.show(other, ask("2", "command"));
    app.show(other, ask("3", "user_input"));
    app.show(row("completed", { id: other.id }), row("failed"));
    expect(app.alerts()).toMatchObject([
      {
        activity_phase: "waiting_for_approval",
        activity_active_count: "2",
        activity_attention_count: "1",
        activity_path: "/threads/host/thread-v2",
      },
      { alert_body: "Needs approval · Project" },
      { alert_body: "Needs your input · Project" },
      { alert_body: "Failed · Project", active: "false" },
    ]);
  });

  it("honors each switch, recognizes fast runs and releases the connection on unpair", () => {
    using app = setup();
    app.prefs({ liveActivitiesEnabled: false });
    app.show(row("completed"));
    app.sync("live");
    app.show(row("completed", { latestRunId: RunId.make("next") }));
    expect(app.update).toHaveBeenLastCalledWith(
      false,
      expect.objectContaining({ alert_title: "Thread", alert_body: "Finished · Project" }),
    );
    app.prefs({ localAgentAlertsEnabled: false });
    expect(app.clear).toHaveBeenCalledOnce();
    app.clear.mockClear();
    app.show(row("running"));
    app.show(row("failed"));
    expect(app.alerts()).toHaveLength(1);
    app.show(row("running"));
    expect(isUsedInBackground(environmentId)).toBe(true);
    app.unpair();
    expect(isUsedInBackground(environmentId)).toBe(false);
    expect(app.clear).toHaveBeenCalledOnce();
  });

  it("lists recent results beside live work and replaces the result on a new run", () => {
    using app = setup();
    const other = { id: ThreadId.make("other"), title: "Second" };
    app.sync("live");
    app.show(row("running"), row("running", other));
    app.show(row("completed"), row("running", other));
    expect(app.update).toHaveBeenLastCalledWith(
      true,
      expect.objectContaining({
        activity_line_0: "Working\tSecond\tProject",
        activity_line_1: "Done\tThread\tProject",
        activity_active_count: "1",
        activity_status_1: "Finished",
      }),
    );
    app.show(row("running", { latestRunId: RunId.make("new") }), row("running", other));
    const data = app.update.mock.calls.at(-1)?.[1];
    expect(data?.activity_active_count).toBe("2");
    expect(data?.activity_line_2).toBeUndefined();
    expect(app.alerts()).toHaveLength(1);
  });
});
