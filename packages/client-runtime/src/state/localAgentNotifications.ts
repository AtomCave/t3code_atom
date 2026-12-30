import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import { projectThreadAwarenessV2, type AgentAwarenessState } from "@t3tools/shared/agentAwareness";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { mSource, msg, type M } from "gt-i18n";

import { deadlineStore, toServerClock } from "../clock.ts";
import { setBackgroundUse } from "../connection/backgroundUse.ts";
import { enabledEnvironmentIds, type EnvironmentCatalogState } from "./connections.ts";
import type { EnvironmentProject, EnvironmentThreadShell } from "./models.ts";
import type { EnvironmentShellState } from "./shell.ts";
import { THREAD_STATUS_TEXT } from "./threadActivityAnnouncement.ts";
import { resolveThreadAlertKinds } from "./threadAlertKinds.ts";
import { effectiveSnoozed } from "./threadSettled.ts";

interface Preferences {
  readonly localAgentAlertsEnabled?: boolean;
  readonly liveActivitiesEnabled?: boolean;
  readonly notificationsOnlyWhenNeeded?: boolean;
}

interface ObservedEnvironment {
  readonly since: number;
  readonly threads: Map<
    ThreadId,
    { runId: string | null; active: boolean; alertId: string | null }
  >;
}

const status = {
  starting: "Connecting",
  running: "Working",
  waiting_for_input: "Input",
  waiting_for_approval: "Approval",
  stale: "Waiting",
  failed: "Failed",
  completed: "Done",
};

const clean = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, 120);
const needsInput = ({ phase }: AgentAwarenessState) =>
  phase === "waiting_for_approval" || phase === "waiting_for_input";

const displayStatus = {
  starting: msg("Starting"),
  running: msg("Running"),
  waiting_for_approval: THREAD_STATUS_TEXT.approval,
  waiting_for_input: THREAD_STATUS_TEXT.input,
  completed: msg("Finished"),
  failed: THREAD_STATUS_TEXT.failed,
  stale: msg("Waiting"),
};

// The relay keeps recent results beside the live rows for fifteen minutes.
const FINISHED_LIFETIME_MS = 15 * 60_000;
interface RecentResult {
  readonly row: AgentAwarenessState;
  readonly expiresAt: number;
}

function activityData(
  active: AgentAwarenessState[],
  recent: RecentResult[],
  m: M,
): Record<string, string> {
  active.sort((a, b) => Number(needsInput(b)) - Number(needsInput(a)));
  const rows = [...active, ...recent.map((result) => result.row)].slice(0, 5);
  const hero = rows[0];
  if (!hero) return { active: "false" };
  const attention = active.filter(needsInput).length;
  const failed = rows.filter((row) => row.phase === "failed").length;
  const summary = attention
    ? m(displayStatus[hero.phase])
    : active.length
      ? m(displayStatus.running)
      : failed
        ? m(displayStatus.failed)
        : m(displayStatus.completed);
  const count = attention || active.length || failed || rows.length;
  const data: Record<string, string> = {
    active: String(active.length > 0),
    activity_active_count: String(active.length),
    activity_attention_count: String(attention),
    activity_phase: hero.phase,
    activity_path: hero.deepLink,
    activity_chip:
      active.length > 1 ? String(active.length) : m(displayStatus[hero.phase]).slice(0, 7),
    activity_action: m(msg("Open thread")),
    activity_dismiss: m(msg("Hide")),
    activity_summary: [summary, count].join(" · "),
    activity_subtext: rows.every((row) => row.projectTitle === hero.projectTitle)
      ? clean(hero.projectTitle)
      : "",
  };
  if (!active.length && recent[0]) data.activity_expires_at = String(recent[0].expiresAt);
  for (const [index, row] of rows.entries()) {
    data[`activity_status_${index}`] = m(displayStatus[row.phase]);
    data[`activity_line_${index}`] = [
      status[row.phase],
      clean(row.threadTitle),
      clean(row.projectTitle),
    ].join("\t");
  }
  return data;
}

/** Android builds without a push transport can follow the live shell of each paired host. */
export function startLocalAgentNotifications(input: {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly threadsAtom: Atom.Atom<ReadonlyArray<EnvironmentThreadShell>>;
  readonly catalogValueAtom: Atom.Atom<EnvironmentCatalogState>;
  readonly shellStateAtom: (id: EnvironmentId) => Atom.Atom<EnvironmentShellState>;
  readonly projectAtom: (ref: ScopedProjectRef) => Atom.Atom<EnvironmentProject | null>;
  readonly preferencesAtom: Atom.Atom<Preferences | null>;
  readonly messages?: () => M;
  readonly update: (ongoingEnabled: boolean, data: Record<string, string>) => void;
  readonly clear: () => void;
}) {
  const work = Symbol("agent-notifications");
  const observed = new Map<EnvironmentId, ObservedEnvironment>();
  let background = new Set<EnvironmentId>();
  let previousCard: string | null | undefined;
  let alertsEnabled = true;
  let recent: RecentResult[] = [];
  let nextExpiry: number | undefined;
  let stopExpiry: (() => void) | undefined;
  let previousRows: ReadonlyArray<EnvironmentThreadShell> = [];
  const isLive = Atom.family((id: EnvironmentId) =>
    Atom.make((get) => get(input.shellStateAtom(id)).status === "live"),
  );
  const snapshot = Atom.make((get) => {
    const prefs = get(input.preferencesAtom);
    const catalog = get(input.catalogValueAtom);
    if (!catalog.isReady || !prefs) return null;
    const ongoing = prefs.liveActivitiesEnabled !== false;
    const alerts = prefs.localAgentAlertsEnabled !== false;
    const enabled = new Set(ongoing || alerts ? enabledEnvironmentIds(catalog) : []);
    const live = new Set([...enabled].filter((id) => get(isLive(id))));
    return { prefs, ongoing, alerts, enabled, live, rows: live.size ? get(input.threadsAtom) : [] };
  });
  const stop = input.registry.subscribe(
    snapshot,
    (state) => {
      if (!state) return;
      const { prefs, ongoing, alerts, enabled, live, rows } = state;
      // oxlint-disable-next-line effecttsgo/global-date -- A registry subscription runs outside an Effect runtime.
      const now = new Date();
      const iso = now.toISOString();
      const next = new Set<EnvironmentId>();
      let clear = (alertsEnabled && !alerts) || (enabled.size === 0 && previousCard !== null);
      alertsEnabled = alerts;
      for (const id of observed.keys()) {
        if (!enabled.has(id)) {
          observed.delete(id);
          clear = true;
        } else if (!live.has(id) && background.has(id)) {
          next.add(id);
        }
      }
      if (clear) {
        previousCard = null;
        input.clear();
      }
      const initial = new Set<EnvironmentId>();
      for (const id of live) {
        if (observed.has(id)) continue;
        initial.add(id);
        observed.set(id, { since: toServerClock(id, now.getTime()), threads: new Map() });
      }
      const { notifyOnCompletion } = resolveThreadAlertKinds(
        prefs.notificationsOnlyWhenNeeded === true,
      );
      const active: AgentAwarenessState[] = [];
      const pending: Record<string, string>[] = [];
      const m = input.messages?.() ?? mSource;
      recent = recent.filter(
        (result) =>
          ongoing &&
          result.expiresAt > now.getTime() &&
          live.has(result.row.environmentId) &&
          rows.some(
            (thread) =>
              thread.id === result.row.threadId &&
              thread.environmentId === result.row.environmentId,
          ),
      );
      for (const [index, thread] of rows.entries()) {
        const { environmentId, projectId, source } = thread;
        if (!live.has(environmentId)) continue;
        const env = observed.get(environmentId)!;
        const prior = env.threads.get(thread.id);
        // Most rows keep their identity across a streaming update to one thread.
        if (prior && !prior.active && previousRows[index] === thread) continue;
        const runId = source.latestRunId;
        const child = thread.pendingSubagentRequest;
        const row = effectiveSnoozed(thread, { now: iso })
          ? null
          : projectThreadAwarenessV2({
              environmentId,
              project: { title: "" },
              thread: source,
              pendingSubagentRequest: child
                ? {
                    requestId: child,
                    updatedAt: source.updatedAt,
                    waitsForInput: child === "user_input",
                  }
                : null,
            });
        const finished = row?.phase === "completed" || row?.phase === "failed";
        const alertId =
          row && (finished || needsInput(row))
            ? JSON.stringify([
                environmentId,
                thread.id,
                runId,
                row.phase,
                finished
                  ? null
                  : (source.pendingRuntimeRequest?.id ?? thread.pendingUserInputAt ?? child),
              ])
            : null;
        env.threads.set(thread.id, { runId, active: !!row && !finished, alertId });
        if (recent.length && (!finished || prior?.runId !== runId)) {
          recent = recent.filter(
            ({ row }) => row.threadId !== thread.id || row.environmentId !== environmentId,
          );
        }
        if (!row) continue;
        // On first sync, or when history enters the list, show live work without replaying old finishes.
        if (finished) {
          const completed = source.latestRunCompletedAt?.epochMilliseconds;
          if (
            initial.has(environmentId) ||
            (prior && !prior.active && prior.runId === runId) ||
            (!prior && !completed) ||
            (completed !== undefined && completed < env.since)
          )
            continue;
        }
        const project = input.registry.get(input.projectAtom({ environmentId, projectId }));
        const projectTitle = project?.title ?? "";
        if (!finished) {
          next.add(environmentId);
          if (ongoing) active.push({ ...row, projectTitle });
        } else if (ongoing) {
          recent.unshift({
            row: { ...row, projectTitle },
            expiresAt: now.getTime() + FINISHED_LIFETIME_MS,
          });
          recent.length = Math.min(recent.length, 5);
        }
        if (
          alerts &&
          alertId &&
          prior?.alertId !== alertId &&
          (row.phase !== "completed" || notifyOnCompletion)
        ) {
          pending.push({
            alert_id: alertId,
            alert_group: JSON.stringify([environmentId, thread.id]),
            alert_title: clean(row.threadTitle),
            alert_body: [m(displayStatus[row.phase]), clean(projectTitle)]
              .filter(Boolean)
              .join(" · "),
            alert_path: row.deepLink,
          });
        }
      }
      previousRows = rows;
      if (next.size !== background.size || [...next].some((id) => !background.has(id))) {
        background = next;
        setBackgroundUse(work, [...next]);
      }
      // Android expires a lone result itself. A mixed card also has to drop individual rows.
      const expiresAt = recent.length + active.length > 1 ? recent.at(-1)?.expiresAt : undefined;
      if (expiresAt !== nextExpiry) {
        stopExpiry?.();
        nextExpiry = expiresAt;
        stopExpiry =
          expiresAt === undefined
            ? undefined
            : deadlineStore(expiresAt).subscribe(() => input.registry.refresh(snapshot));
      }
      if (!enabled.size) return;
      const card = activityData(active, recent, m);
      const key = JSON.stringify([ongoing, card]);
      if (pending.length) {
        for (const alert of pending) input.update(ongoing, { ...card, ...alert });
      } else if (key !== previousCard) {
        input.update(ongoing, card);
      }
      previousCard = key;
    },
    { immediate: true },
  );
  return () => {
    stop();
    stopExpiry?.();
    setBackgroundUse(work, []);
  };
}
