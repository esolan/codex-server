"use client";

import { useDeferredValue, useEffect, useEffectEvent, useRef } from "react";

import type { CodexTimelineEntry } from "@/lib/codex/remote";

import { EventItem } from "./EventItem";

type EventStreamProps = {
  entries: CodexTimelineEntry[];
  isLoading: boolean;
};

export function EventStream({ entries, isLoading }: EventStreamProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const deferredEntries = useDeferredValue(entries);

  const scrollToLatest = useEffectEvent(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }

    container.scrollTo({
      top: container.scrollHeight,
      behavior: "smooth",
    });
  });

  useEffect(() => {
    scrollToLatest();
  }, [deferredEntries.length]);

  return (
    <div ref={containerRef} className="flex-1 overflow-y-auto px-4 py-5 sm:px-6">
      <div className="mx-auto flex max-w-4xl flex-col gap-4">
        {isLoading && deferredEntries.length === 0 ? (
          <div className="space-y-4">
            {Array.from({ length: 4 }).map((_, index) => (
              <div
                key={index}
                className="h-28 animate-pulse rounded-[1.75rem] border border-white/10 bg-white/[0.04]"
              />
            ))}
          </div>
        ) : deferredEntries.length === 0 ? (
          <div className="rounded-[1.75rem] border border-dashed border-white/10 px-5 py-12 text-center text-sm leading-6 text-slate-400">
            This thread does not have any visible timeline entries yet.
          </div>
        ) : (
          deferredEntries.map((entry) => <EventItem key={entry.id} entry={entry} />)
        )}
      </div>
    </div>
  );
}
