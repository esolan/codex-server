"use client";

import {
  useDeferredValue,
  useLayoutEffect,
  useEffectEvent,
  useMemo,
  useRef,
} from "react";

import type { CodexTimelineEntry } from "@/lib/codex/remote";

import { EventItem } from "./EventItem";

type EventStreamProps = {
  threadId: string | null;
  entries: CodexTimelineEntry[];
  isLoading: boolean;
  activeActionId: string | null;
  onResolveInteraction: (
    requestId: string,
    payload:
      | {
          type: "decision";
          decision: "accept" | "acceptForSession" | "decline" | "cancel";
        }
      | {
          type: "user_input";
          answers: Record<string, string[]>;
        },
  ) => Promise<void>;
};

function shouldDisplayEntry(entry: CodexTimelineEntry): boolean {
  switch (entry.kind) {
    case "turn_started":
    case "diff":
      return false;
    case "assistant_message":
      return entry.text.trim().length > 0;
    case "log":
      if (entry.source === "plan" || entry.source === "reasoning" || entry.source === "hook_prompt") {
        return false;
      }

      return entry.message.trim().length > 0 || entry.label.trim().length > 0;
    default:
      return true;
  }
}

function getEntryScrollSignature(entry: CodexTimelineEntry): string {
  switch (entry.kind) {
    case "user_message":
    case "assistant_message":
      return `${entry.id}:${entry.text.length}`;
    case "log":
      return `${entry.id}:${entry.message.length}:${entry.exitCode ?? ""}:${entry.durationMs ?? ""}`;
    case "file_change":
      return `${entry.id}:${entry.status}:${entry.delta?.length ?? 0}:${entry.changes.map((change) => change.diff.length).join(",")}`;
    case "approval":
      return `${entry.id}:${entry.phase}:${entry.reviewStatus}:${entry.rationale ?? ""}`;
    case "interaction_request":
      return `${entry.id}:${entry.request.status}`;
    case "turn_completed":
      return `${entry.id}:${entry.status}:${entry.error ?? ""}:${entry.durationMs ?? ""}`;
    case "error":
      return `${entry.id}:${entry.message.length}:${entry.detail?.length ?? 0}`;
    case "turn_started":
      return `${entry.id}:${entry.status}`;
    case "diff":
      return `${entry.id}:${entry.diff.length}`;
  }
}

export function EventStream({
  threadId,
  entries,
  isLoading,
  activeActionId,
  onResolveInteraction,
}: EventStreamProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const shouldStickToBottomRef = useRef(true);
  const hasInitialScrollRef = useRef(false);
  const previousLastEntryIdRef = useRef<string | null>(null);
  const deferredEntries = useDeferredValue(entries);
  const visibleEntries = useMemo(
    () => deferredEntries.filter((entry) => shouldDisplayEntry(entry)),
    [deferredEntries],
  );
  const lastVisibleEntry = visibleEntries[visibleEntries.length - 1] ?? null;
  const scrollSignature = lastVisibleEntry ? getEntryScrollSignature(lastVisibleEntry) : "empty";

  const scrollToLatest = useEffectEvent((behavior: ScrollBehavior) => {
    const end = endRef.current;
    if (!end) {
      return;
    }

    end.scrollIntoView({
      block: "end",
      behavior,
    });
  });

  useLayoutEffect(() => {
    shouldStickToBottomRef.current = true;
    hasInitialScrollRef.current = false;
    previousLastEntryIdRef.current = null;
  }, [threadId]);

  useLayoutEffect(() => {
    if (!shouldStickToBottomRef.current) {
      return;
    }

    const nextLastEntryId = lastVisibleEntry?.id ?? null;
    const behavior = hasInitialScrollRef.current
      ? previousLastEntryIdRef.current === nextLastEntryId
        ? "auto"
        : "smooth"
      : "auto";
    previousLastEntryIdRef.current = nextLastEntryId;
    const frame = window.requestAnimationFrame(() => {
      scrollToLatest(behavior);
      hasInitialScrollRef.current = true;
    });

    return () => {
      window.cancelAnimationFrame(frame);
    };
  }, [isLoading, lastVisibleEntry, scrollSignature]);

  return (
    <div
      ref={containerRef}
      onScroll={(event) => {
        const container = event.currentTarget;
        const distanceFromBottom =
          container.scrollHeight - container.scrollTop - container.clientHeight;
        shouldStickToBottomRef.current = distanceFromBottom < 144;
      }}
      className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6"
    >
      <div className="mx-auto flex max-w-4xl flex-col gap-4">
        {isLoading && visibleEntries.length === 0 ? (
          <div className="space-y-4">
            {Array.from({ length: 4 }).map((_, index) => (
              <div
                key={index}
                className="h-28 animate-pulse rounded-[1.75rem] border border-white/10 bg-white/[0.04]"
              />
            ))}
          </div>
        ) : visibleEntries.length === 0 ? (
          <div className="rounded-[1.75rem] border border-dashed border-white/10 px-5 py-12 text-center text-sm leading-6 text-slate-400">
            This thread does not have any visible timeline entries yet.
          </div>
        ) : (
          visibleEntries.map((entry) => (
            <EventItem
              key={entry.id}
              activeActionId={activeActionId}
              entry={entry}
              onResolveInteraction={onResolveInteraction}
            />
          ))
        )}
        <div ref={endRef} aria-hidden className="h-px w-full" />
      </div>
    </div>
  );
}
