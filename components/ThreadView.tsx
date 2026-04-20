"use client";

import { useEffect, useMemo, useState } from "react";

import type {
  CodexInteractionResponsePayload,
  CodexRateLimits,
  CodexThreadDetail,
} from "@/lib/codex/remote";

import { EventStream } from "./EventStream";
import { PromptInput } from "./PromptInput";

type ThreadViewProps = {
  activeActionId: string | null;
  connectionState: "idle" | "connecting" | "live" | "reconnecting";
  error: string | null;
  isLoading: boolean;
  isRateLimitsLoading: boolean;
  isStopping: boolean;
  isSending: boolean;
  onBack: () => void;
  onResolveInteraction: (
    requestId: string,
    payload: CodexInteractionResponsePayload,
  ) => Promise<void>;
  onSend: (input: string) => Promise<void>;
  onStop: (turnId: string) => Promise<void>;
  rateLimits: CodexRateLimits | null;
  thread: CodexThreadDetail | null;
};

function getStatusClasses(status: "running" | "waiting" | "complete"): string {
  switch (status) {
    case "running":
      return "bg-red-500/15 text-red-100 ring-red-400/40";
    case "waiting":
      return "bg-amber-500/15 text-amber-200 ring-amber-400/40";
    case "complete":
      return "bg-emerald-500/15 text-emerald-200 ring-emerald-400/40";
  }
}

function formatConnectionState(state: ThreadViewProps["connectionState"]): string {
  switch (state) {
    case "idle":
      return "idle";
    case "connecting":
      return "connecting";
    case "live":
      return "live";
    case "reconnecting":
      return "reconnecting";
  }
}

type ActiveTurnState = {
  turnId: string;
  startedAt: number;
  summary: string | null;
};

function buildActiveTurnState(thread: CodexThreadDetail | null): ActiveTurnState | null {
  if (!thread || thread.thread.status === "complete") {
    return null;
  }

  const completedTurnIds = new Set<string>();

  for (let index = thread.timeline.length - 1; index >= 0; index -= 1) {
    const entry = thread.timeline[index];

    if ("turnId" in entry && entry.kind === "turn_completed") {
      completedTurnIds.add(entry.turnId);
      continue;
    }

    if (
      "turnId" in entry &&
      entry.kind === "turn_started" &&
      !completedTurnIds.has(entry.turnId)
    ) {
      let summary: string | null = null;

      for (
        let previewIndex = thread.timeline.length - 1;
        previewIndex >= 0;
        previewIndex -= 1
      ) {
        const previewEntry = thread.timeline[previewIndex];
        if (!("turnId" in previewEntry) || previewEntry.turnId !== entry.turnId) {
          continue;
        }

        switch (previewEntry.kind) {
          case "assistant_message":
            summary = previewEntry.text.trim() || "Composing a response";
            break;
          case "log":
            summary = previewEntry.message.trim() || previewEntry.label;
            break;
          case "file_change":
            summary =
              previewEntry.delta?.trim() ||
              previewEntry.changes[0]?.path ||
              "Applying file changes";
            break;
          case "diff":
            summary = "Updating diff preview";
            break;
          case "approval":
            summary = "Waiting on approval";
            break;
          case "interaction_request":
            summary =
              previewEntry.request.requestType === "user_input"
                ? "Waiting on your input"
                : "Waiting on your approval";
            break;
          default:
            summary = summary ?? null;
        }

        if (summary) {
          break;
        }
      }

      return {
        turnId: entry.turnId,
        startedAt: entry.timestamp,
        summary,
      };
    }
  }

  return null;
}

function formatElapsedSeconds(milliseconds: number): string {
  const totalSeconds = Math.max(1, Math.floor(milliseconds / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (hours > 0) {
    return `${hours}h ${minutes}m ${seconds}s`;
  }

  if (minutes > 0) {
    return `${minutes}m ${seconds}s`;
  }

  return `${seconds}s`;
}

function findLastCompletedTurnDuration(thread: CodexThreadDetail | null): number | null {
  if (!thread) {
    return null;
  }

  for (let index = thread.timeline.length - 1; index >= 0; index -= 1) {
    const entry = thread.timeline[index];
    if (entry.kind === "turn_completed" && entry.durationMs) {
      return entry.durationMs;
    }
  }

  return null;
}

function formatRateLimitReset(resetsAt: number | null): string {
  if (!resetsAt) {
    return "Reset unknown";
  }

  const now = Date.now();
  const remainingMs = Math.max(0, resetsAt - now);
  const totalMinutes = Math.ceil(remainingMs / 60_000);

  if (totalMinutes >= 60) {
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    return minutes > 0 ? `Resets in ${hours}h ${minutes}m` : `Resets in ${hours}h`;
  }

  return `Resets in ${Math.max(1, totalMinutes)}m`;
}

export function ThreadView({
  activeActionId,
  connectionState,
  error,
  isLoading,
  isRateLimitsLoading,
  isStopping,
  isSending,
  onBack,
  onResolveInteraction,
  onSend,
  onStop,
  rateLimits,
  thread,
}: ThreadViewProps) {
  const threadSummary = thread?.thread ?? null;
  const workspace = threadSummary?.cwd.trim() || "Unknown workspace";
  const activeTurn = useMemo(() => buildActiveTurnState(thread), [thread]);
  const lastCompletedDuration = useMemo(
    () => findLastCompletedTurnDuration(thread),
    [thread],
  );
  const [elapsedLabel, setElapsedLabel] = useState("1s");
  const isThreadActive =
    threadSummary?.status === "running" || threadSummary?.status === "waiting";

  useEffect(() => {
    if (!activeTurn) {
      return;
    }

    const updateElapsed = () => {
      setElapsedLabel(formatElapsedSeconds(Date.now() - activeTurn.startedAt));
    };

    updateElapsed();
    const interval = window.setInterval(updateElapsed, 1000);

    return () => {
      window.clearInterval(interval);
    };
  }, [activeTurn]);

  return (
    <section className="relative flex min-h-screen flex-col overflow-hidden bg-[radial-gradient(circle_at_top,_rgba(56,189,248,0.08),_transparent_28rem),linear-gradient(180deg,_rgba(2,6,23,1),_rgba(15,23,42,0.96))]">
      {isThreadActive ? (
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_top,_rgba(59,130,246,0.16),_transparent_22rem),radial-gradient(circle_at_bottom,_rgba(37,99,235,0.14),_transparent_28rem)] opacity-80 animate-[pulse_3.2s_ease-in-out_infinite]" />
      ) : null}

      <header className="sticky top-0 z-10 border-b border-white/10 bg-slate-950/85 px-4 py-4 backdrop-blur-xl sm:px-6">
        <div className="mx-auto flex max-w-4xl items-start justify-between gap-4">
          <div className="min-w-0">
            <button
              type="button"
              onClick={onBack}
              className="mb-3 inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.24em] text-slate-400 transition hover:text-white"
            >
              <span aria-hidden>{"<-"}</span>
              Sessions
            </button>

            <h1 className="truncate text-2xl font-semibold tracking-tight text-white">
              {threadSummary?.title ?? "Loading thread"}
            </h1>
            <div className="mt-2 truncate font-mono text-xs text-slate-500">
              {workspace}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-3 text-sm text-slate-400">
              {threadSummary ? (
                <span
                  className={`rounded-full px-3 py-1 text-xs font-medium uppercase tracking-[0.18em] ring-1 ${getStatusClasses(
                    threadSummary.status,
                  )}`}
                >
                  {threadSummary.status}
                </span>
              ) : null}
              <span className="rounded-full border border-white/10 bg-white/[0.04] px-3 py-1 text-xs uppercase tracking-[0.18em] text-slate-300">
                {formatConnectionState(connectionState)}
              </span>
              {threadSummary?.waitingOn.length ? (
                <span className="text-xs uppercase tracking-[0.18em] text-amber-200/80">
                  {threadSummary.waitingOn.join(" / ")}
                </span>
              ) : null}
              {activeTurn ? (
                <span className="rounded-full border border-red-300/20 bg-red-500/10 px-3 py-1 text-xs font-semibold uppercase tracking-[0.18em] text-red-100">
                  {elapsedLabel}
                </span>
              ) : lastCompletedDuration ? (
                <span className="rounded-full border border-emerald-300/20 bg-emerald-500/10 px-3 py-1 text-xs font-semibold uppercase tracking-[0.18em] text-emerald-100">
                  Completed in {formatElapsedSeconds(lastCompletedDuration)}
                </span>
              ) : null}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <div className="rounded-2xl border border-white/10 bg-white/[0.04] px-3 py-2">
                <div className="text-[11px] font-semibold uppercase tracking-[0.18em] text-slate-500">
                  5h Remaining
                </div>
                <div className="mt-1 text-sm font-medium text-slate-100">
                  {isRateLimitsLoading && !rateLimits
                    ? "Loading..."
                    : rateLimits?.fiveHour
                      ? `${rateLimits.fiveHour.remainingPercent}%`
                      : "Unavailable"}
                </div>
                {rateLimits?.fiveHour ? (
                  <div className="mt-1 text-[11px] text-slate-500">
                    {formatRateLimitReset(rateLimits.fiveHour.resetsAt)}
                  </div>
                ) : null}
              </div>
              <div className="rounded-2xl border border-white/10 bg-white/[0.04] px-3 py-2">
                <div className="text-[11px] font-semibold uppercase tracking-[0.18em] text-slate-500">
                  Weekly Remaining
                </div>
                <div className="mt-1 text-sm font-medium text-slate-100">
                  {isRateLimitsLoading && !rateLimits
                    ? "Loading..."
                    : rateLimits?.weekly
                      ? `${rateLimits.weekly.remainingPercent}%`
                      : "Unavailable"}
                </div>
                {rateLimits?.weekly ? (
                  <div className="mt-1 text-[11px] text-slate-500">
                    {formatRateLimitReset(rateLimits.weekly.resetsAt)}
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        </div>
      </header>

      {activeTurn ? (
        <div className="mx-auto mt-4 w-full max-w-4xl px-4 sm:px-6">
          <div className="flex items-start gap-3 rounded-[1.6rem] border border-red-400/20 bg-red-500/10 px-4 py-3 text-red-50 shadow-[0_12px_40px_rgba(239,68,68,0.15)]">
            <div className="mt-1 flex items-center gap-2">
              <span className="relative inline-flex h-2.5 w-2.5"><span className="absolute inset-0 animate-ping rounded-full bg-red-300/80" /><span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-red-300" /></span>
              <span className="text-xs font-semibold uppercase tracking-[0.24em] text-red-200/90">
                Working
              </span>
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium text-red-50">
                {thread?.thread.status === "waiting"
                  ? "Waiting on input or approval"
                  : "Codex is working"}
              </div>
              <div className="mt-1 line-clamp-2 text-sm leading-6 text-red-100/90">
                {activeTurn.summary ?? "Streaming progress will appear here as the turn advances."}
              </div>
            </div>
            <div className="rounded-full border border-red-300/20 bg-slate-950/30 px-3 py-1 text-xs font-semibold uppercase tracking-[0.18em] text-red-100">
              {elapsedLabel}
            </div>
          </div>
        </div>
      ) : null}

      {error ? (
        <div className="mx-auto mt-4 w-full max-w-4xl px-4 sm:px-6">
          <div className="rounded-3xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-100">
            {error}
          </div>
        </div>
      ) : null}

      <div className="relative z-10 flex flex-1 flex-col">
        <EventStream
          activeActionId={activeActionId}
          entries={thread?.timeline ?? []}
          isLoading={isLoading}
          onResolveInteraction={onResolveInteraction}
          threadId={thread?.thread.threadId ?? null}
        />
        <PromptInput
          disabled={!thread}
          canStop={Boolean(activeTurn)}
          isRunning={isThreadActive}
          isStopping={isStopping}
          isSending={isSending}
          onSend={onSend}
          onStop={
            activeTurn
              ? async () => {
                  await onStop(activeTurn.turnId);
                }
              : undefined
          }
        />
      </div>
    </section>
  );
}

