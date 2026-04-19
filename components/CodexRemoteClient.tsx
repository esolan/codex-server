"use client";

import {
  startTransition,
  useDeferredValue,
  useEffect,
  useRef,
  useState,
} from "react";

import type {
  CodexSseEnvelope,
  CodexThreadDetail,
  CodexThreadSummary,
  CodexTimelineEntry,
} from "@/lib/codex/remote";

import { ThreadList } from "./ThreadList";
import { ThreadView } from "./ThreadView";

type ThreadsResponse = {
  ok: boolean;
  activeThreadId?: string | null;
  threads?: CodexThreadSummary[];
  error?: string;
};

type ThreadResponse = {
  ok: boolean;
  thread?: CodexThreadSummary;
  timeline?: CodexTimelineEntry[];
  error?: string;
};

function upsertThreadList(
  current: CodexThreadSummary[],
  nextThread: CodexThreadSummary,
): CodexThreadSummary[] {
  const next = current.filter((thread) => thread.threadId !== nextThread.threadId);
  next.push(nextThread);
  next.sort((left, right) => right.lastUpdated - left.lastUpdated);
  return next;
}

function upsertTimeline(
  current: CodexTimelineEntry[],
  nextEntry: CodexTimelineEntry,
): CodexTimelineEntry[] {
  const index = current.findIndex((entry) => entry.id === nextEntry.id);

  if (index === -1) {
    return [...current, nextEntry].sort((left, right) => left.timestamp - right.timestamp);
  }

  const next = [...current];
  next[index] = nextEntry;
  return next;
}

export function CodexRemoteClient() {
  const [threads, setThreads] = useState<CodexThreadSummary[]>([]);
  const [details, setDetails] = useState<Record<string, CodexThreadDetail>>({});
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [isLoadingThreads, setIsLoadingThreads] = useState(true);
  const [isLoadingThread, setIsLoadingThread] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [liveConnectionState, setLiveConnectionState] = useState<
    "connecting" | "live" | "reconnecting"
  >("connecting");

  const activeStreamRef = useRef<EventSource | null>(null);
  const initialThreadIdRef = useRef<string | null>(null);
  const loadThreadListRef = useRef<
    ((options?: { preserveInitialLoading?: boolean }) => Promise<void>) | null
  >(null);

  const activeDetail = activeThreadId ? details[activeThreadId] ?? null : null;
  const deferredActiveDetail = useDeferredValue(activeDetail);
  const connectionState = activeThreadId ? liveConnectionState : "idle";

  function applyThreadDetail(detail: CodexThreadDetail) {
    startTransition(() => {
      setDetails((current) => ({
        ...current,
        [detail.thread.threadId]: detail,
      }));
      setThreads((current) => upsertThreadList(current, detail.thread));
    });
  }

  function applyEnvelope(envelope: CodexSseEnvelope) {
    startTransition(() => {
      setThreads((current) => upsertThreadList(current, envelope.thread));
      setDetails((current) => {
        const existing = current[envelope.threadId] ?? {
          thread: envelope.thread,
          timeline: [],
        };

        return {
          ...current,
          [envelope.threadId]: {
            thread: envelope.thread,
            timeline: upsertTimeline(existing.timeline, envelope.entry),
          },
        };
      });
    });
  }

  async function loadThreadList(options?: { preserveInitialLoading?: boolean }) {
    if (!options?.preserveInitialLoading) {
      setIsLoadingThreads(true);
      setError(null);
    }

    try {
      const response = await fetch("/api/codex/threads", {
        cache: "no-store",
      });
      const payload = (await response.json()) as ThreadsResponse;

      if (!response.ok || !payload.ok || !payload.threads) {
        throw new Error(payload.error ?? "Failed to load Codex threads.");
      }

      startTransition(() => {
        setThreads(payload.threads ?? []);
      });

      const desiredThreadId =
        initialThreadIdRef.current ?? payload.activeThreadId ?? null;

      if (
        desiredThreadId &&
        payload.threads.some((thread) => thread.threadId === desiredThreadId)
      ) {
        void openThread(desiredThreadId);
      }

      initialThreadIdRef.current = null;
    } catch (loadError) {
      const message =
        loadError instanceof Error
          ? loadError.message
          : "Failed to load Codex threads.";
      setError(message);
    } finally {
      setIsLoadingThreads(false);
    }
  }

  async function fetchThreadDetail(threadId: string) {
    setIsLoadingThread(true);
    setError(null);

    try {
      const response = await fetch(`/api/codex/thread/${encodeURIComponent(threadId)}`, {
        cache: "no-store",
      });
      const payload = (await response.json()) as ThreadResponse;

      if (!response.ok || !payload.ok || !payload.thread || !payload.timeline) {
        throw new Error(payload.error ?? "Failed to load the Codex thread.");
      }

      applyThreadDetail({
        thread: payload.thread,
        timeline: payload.timeline,
      });
    } catch (loadError) {
      const message =
        loadError instanceof Error
          ? loadError.message
          : "Failed to load the Codex thread.";
      setError(message);
    } finally {
      setIsLoadingThread(false);
    }
  }

  async function openThread(threadId: string): Promise<void> {
    setError(null);
    setActiveThreadId(threadId);
    setLiveConnectionState("connecting");
    await fetchThreadDetail(threadId);
  }

  async function sendPrompt(input: string): Promise<void> {
    if (!activeThreadId) {
      throw new Error("Select a thread before sending a prompt.");
    }

    setIsSending(true);
    setError(null);

    try {
      const response = await fetch(
        `/api/codex/thread/${encodeURIComponent(activeThreadId)}/message`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ input }),
        },
      );

      const payload = (await response.json()) as { ok: boolean; error?: string };

      if (!response.ok || !payload.ok) {
        throw new Error(payload.error ?? "Failed to send the prompt.");
      }
    } catch (sendError) {
      const message =
        sendError instanceof Error ? sendError.message : "Failed to send the prompt.";
      setError(message);
      throw sendError;
    } finally {
      setIsSending(false);
    }
  }

  useEffect(() => {
    loadThreadListRef.current = loadThreadList;
  });

  useEffect(() => {
    initialThreadIdRef.current = new URLSearchParams(window.location.search).get("thread");
    const timer = window.setTimeout(() => {
      void loadThreadListRef.current?.({ preserveInitialLoading: true });
    }, 0);

    return () => {
      window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    const nextUrl = activeThreadId
      ? `/?thread=${encodeURIComponent(activeThreadId)}`
      : "/";
    window.history.replaceState(null, "", nextUrl);
  }, [activeThreadId]);

  useEffect(() => {
    activeStreamRef.current?.close();
    activeStreamRef.current = null;

    if (!activeThreadId) {
      return;
    }

    const source = new EventSource(
      `/api/codex/thread/${encodeURIComponent(activeThreadId)}/stream`,
    );

    source.onopen = () => {
      setLiveConnectionState("live");
    };
    source.onmessage = (event) => {
      try {
        applyEnvelope(JSON.parse(event.data) as CodexSseEnvelope);
      } catch {
        setError("Received an unreadable event payload from the server.");
      }
    };
    source.onerror = () => {
      setLiveConnectionState((current) =>
        current === "live" ? "reconnecting" : "connecting",
      );
    };

    activeStreamRef.current = source;

    return () => {
      source.close();
      if (activeStreamRef.current === source) {
        activeStreamRef.current = null;
      }
    };
  }, [activeThreadId]);

  if (!activeThreadId) {
    return (
      <ThreadList
        activeThreadId={activeThreadId}
        error={error}
        isLoading={isLoadingThreads}
        onRefresh={() => {
          void loadThreadList();
        }}
        onSelect={(threadId) => {
          void openThread(threadId);
        }}
        threads={threads}
      />
    );
  }

  return (
    <ThreadView
      connectionState={connectionState}
      error={error}
      isLoading={isLoadingThread && deferredActiveDetail === null}
      isSending={isSending}
      onBack={() => {
        setActiveThreadId(null);
      }}
      onSend={sendPrompt}
      thread={deferredActiveDetail}
    />
  );
}
