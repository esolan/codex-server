"use client";

import {
  startTransition,
  useDeferredValue,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";

import type {
  CodexInteractionResponsePayload,
  CodexRateLimits,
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

type AuthStatusResponse = {
  ok: boolean;
  authenticated?: boolean;
  protectionEnabled?: boolean;
  error?: string;
};

type ThreadResponse = {
  ok: boolean;
  thread?: CodexThreadSummary;
  timeline?: CodexTimelineEntry[];
  error?: string;
};

type RateLimitsResponse = {
  ok: boolean;
  rateLimits?: CodexRateLimits;
  error?: string;
};

type StatusResponse = {
  ok: boolean;
  agent?: {
    connected: boolean;
    machineId?: string | null;
    connectedAt?: number | null;
  };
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
  const [authState, setAuthState] = useState<"checking" | "locked" | "unlocked">(
    "checking",
  );
  const [accessToken, setAccessToken] = useState("");
  const [isUnlocking, setIsUnlocking] = useState(false);
  const [isLoadingThreads, setIsLoadingThreads] = useState(true);
  const [isLoadingThread, setIsLoadingThread] = useState(false);
  const [isLoadingRateLimits, setIsLoadingRateLimits] = useState(false);
  const [isCommitting, setIsCommitting] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [isStopping, setIsStopping] = useState(false);
  const [activeActionId, setActiveActionId] = useState<string | null>(null);
  const [rateLimits, setRateLimits] = useState<CodexRateLimits | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [liveConnectionState, setLiveConnectionState] = useState<
    "connecting" | "live" | "reconnecting"
  >("connecting");

  const activeStreamRef = useRef<EventSource | null>(null);
  const initialThreadIdRef = useRef<string | null>(null);
  const isRecoveringThreadRef = useRef(false);
  const lastAgentConnectedRef = useRef<boolean | null>(null);
  const loadThreadListRef = useRef<
    ((options?: { preserveInitialLoading?: boolean }) => Promise<void>) | null
  >(null);

  const activeDetail = activeThreadId ? details[activeThreadId] ?? null : null;
  const deferredActiveDetail = useDeferredValue(activeDetail);
  const connectionState = activeThreadId ? liveConnectionState : "idle";
  const latestCompletedTurnId = activeDetail
    ? [...activeDetail.timeline]
        .reverse()
        .find((entry) => entry.kind === "turn_completed")?.id ?? null
    : null;
  const handleInitialLoad = useEffectEvent(() => {
    void loadAuthStatus();
  });
  const handleRateLimitsRefresh = useEffectEvent(() => {
    void loadRateLimits();
  });
  const handleAgentStatusPoll = useEffectEvent(() => {
    void loadAgentStatus();
  });
  const handleThreadListRefresh = useEffectEvent(() => {
    void loadThreadList({ preserveInitialLoading: true });
  });
  const handleReconnectRetry = useEffectEvent(() => {
    if (activeThreadId) {
      if (isRecoveringThreadRef.current) {
        return;
      }

      isRecoveringThreadRef.current = true;
      setLiveConnectionState("connecting");
      void (async () => {
        try {
          const recovered = await fetchThreadDetail(activeThreadId);
          if (recovered) {
            await loadRateLimits();
          }
        } finally {
          isRecoveringThreadRef.current = false;
        }
      })();
      return;
    }

    void loadThreadList({ preserveInitialLoading: true });
  });

  function lockClient(message?: string) {
    activeStreamRef.current?.close();
    activeStreamRef.current = null;
    startTransition(() => {
      setThreads([]);
      setDetails({});
      setActiveThreadId(null);
      setLiveConnectionState("connecting");
      setAuthState("locked");
      setRateLimits(null);
    });
    setError(message ?? null);
    setIsLoadingThreads(false);
    setIsLoadingThread(false);
    setIsSending(false);
  }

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

      if (response.status === 401) {
        lockClient("Enter your access token to continue.");
        return;
      }

      const payload = (await response.json()) as ThreadsResponse;

      if (!response.ok || !payload.ok || !payload.threads) {
        throw new Error(payload.error ?? "Failed to load Codex threads.");
      }

      setError(null);

      startTransition(() => {
        setThreads(payload.threads ?? []);
      });

      const desiredThreadId = initialThreadIdRef.current;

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

  async function fetchThreadDetail(threadId: string): Promise<boolean> {
    setIsLoadingThread(true);
    setError(null);

    try {
      const response = await fetch(`/api/codex/thread/${encodeURIComponent(threadId)}`, {
        cache: "no-store",
      });

      if (response.status === 401) {
        lockClient("Enter your access token to continue.");
        return false;
      }

      const payload = (await response.json()) as ThreadResponse;

      if (!response.ok || !payload.ok || !payload.thread || !payload.timeline) {
        throw new Error(payload.error ?? "Failed to load the Codex thread.");
      }

      setError(null);

      applyThreadDetail({
        thread: payload.thread,
        timeline: payload.timeline,
      });
      return true;
    } catch (loadError) {
      const message =
        loadError instanceof Error
          ? loadError.message
          : "Failed to load the Codex thread.";
      setError(message);
      return false;
    } finally {
      setIsLoadingThread(false);
    }
  }

  async function loadRateLimits(): Promise<void> {
    setIsLoadingRateLimits(true);

    try {
      const response = await fetch("/api/codex/rate-limits", {
        cache: "no-store",
      });

      if (response.status === 401) {
        lockClient("Enter your access token to continue.");
        return;
      }

      const payload = (await response.json()) as RateLimitsResponse;

      if (!response.ok || !payload.ok || !payload.rateLimits) {
        throw new Error(payload.error ?? "Failed to load Codex rate limits.");
      }

      setError((current) =>
        current?.includes("No local Codex agent is connected") ? null : current,
      );

      startTransition(() => {
        setRateLimits(payload.rateLimits ?? null);
      });
    } catch (loadError) {
      const message =
        loadError instanceof Error
          ? loadError.message
          : "Failed to load Codex rate limits.";
      setError(message);
    } finally {
      setIsLoadingRateLimits(false);
    }
  }

  async function loadAgentStatus(): Promise<boolean> {
    try {
      const response = await fetch("/api/codex/status", {
        cache: "no-store",
      });

      if (response.status === 401) {
        lockClient("Enter your access token to continue.");
        return false;
      }

      const payload = (await response.json()) as StatusResponse;

      if (!response.ok || !payload.ok || !payload.agent) {
        throw new Error(payload.error ?? "Failed to load Codex agent status.");
      }

      const isConnected = Boolean(payload.agent.connected);
      const previousConnection = lastAgentConnectedRef.current;
      lastAgentConnectedRef.current = isConnected;

      if (!isConnected) {
        if (activeThreadId) {
          setLiveConnectionState("reconnecting");
          setError((current) =>
            current ?? "No local Codex agent is connected. Start the desktop agent and try again.",
          );
        }

        return false;
      }

      if (previousConnection === false) {
        setError((current) =>
          current?.includes("No local Codex agent is connected") ? null : current,
        );

        if (activeThreadId) {
          if (isRecoveringThreadRef.current) {
            return true;
          }

          isRecoveringThreadRef.current = true;
          setLiveConnectionState("connecting");

          try {
            await fetchThreadDetail(activeThreadId);
            await loadRateLimits();
          } finally {
            isRecoveringThreadRef.current = false;
          }
        }
      }

      return true;
    } catch (statusError) {
      const message =
        statusError instanceof Error
          ? statusError.message
          : "Failed to load Codex agent status.";
      setError((current) => current ?? message);
      return false;
    }
  }

  async function openThread(threadId: string): Promise<void> {
    setError(null);
    setActiveActionId(null);
    setIsStopping(false);
    setRateLimits(null);
    setActiveThreadId(threadId);
    setLiveConnectionState("connecting");
    await fetchThreadDetail(threadId);
    await loadRateLimits();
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

      if (response.status === 401) {
        lockClient("Enter your access token to continue.");
        throw new Error("Authentication required.");
      }

      const payload = (await response.json()) as { ok: boolean; error?: string };

      if (!response.ok || !payload.ok) {
        throw new Error(payload.error ?? "Failed to send the prompt.");
      }

      void loadRateLimits();
    } catch (sendError) {
      const message =
        sendError instanceof Error ? sendError.message : "Failed to send the prompt.";
      setError(message);
      throw sendError;
    } finally {
      setIsSending(false);
    }
  }

  async function commitAndPush(): Promise<void> {
    if (!activeThreadId) {
      throw new Error("Select a thread before asking Codex to commit and push.");
    }

    const instruction =
      "Review the current working tree in this workspace, commit the current changes with an appropriate commit message, and push to the tracked remote branch. If there is no tracked remote branch or anything blocks the push, explain the issue clearly and stop.";

    setIsCommitting(true);
    setError(null);

    try {
      await sendPrompt(instruction);
    } finally {
      setIsCommitting(false);
    }
  }

  async function stopTurn(turnId: string): Promise<void> {
    if (!activeThreadId) {
      throw new Error("Select a thread before stopping a turn.");
    }

    setIsStopping(true);
    setError(null);

    try {
      const response = await fetch(
        `/api/codex/thread/${encodeURIComponent(activeThreadId)}/stop`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ turnId }),
        },
      );

      if (response.status === 401) {
        lockClient("Enter your access token to continue.");
        throw new Error("Authentication required.");
      }

      const payload = (await response.json()) as { ok: boolean; error?: string };

      if (!response.ok || !payload.ok) {
        throw new Error(payload.error ?? "Failed to stop the turn.");
      }
    } catch (stopError) {
      const message =
        stopError instanceof Error ? stopError.message : "Failed to stop the turn.";
      setError(message);
      throw stopError;
    } finally {
      setIsStopping(false);
    }
  }

  async function resolveInteraction(
    requestId: string,
    payload: CodexInteractionResponsePayload,
  ): Promise<void> {
    if (!activeThreadId) {
      throw new Error("Select a thread before responding.");
    }

    setActiveActionId(requestId);
    setError(null);

    try {
      const response = await fetch(
        `/api/codex/thread/${encodeURIComponent(activeThreadId)}/action`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ requestId, payload }),
        },
      );

      if (response.status === 401) {
        lockClient("Enter your access token to continue.");
        throw new Error("Authentication required.");
      }

      const result = (await response.json()) as { ok: boolean; error?: string };

      if (!response.ok || !result.ok) {
        throw new Error(result.error ?? "Failed to respond to the action request.");
      }
    } catch (actionError) {
      const message =
        actionError instanceof Error
          ? actionError.message
          : "Failed to respond to the action request.";
      setError(message);
      throw actionError;
    } finally {
      setActiveActionId((current) => (current === requestId ? null : current));
    }
  }

  async function loadAuthStatus() {
    setError(null);

    try {
      const response = await fetch("/api/auth/status", {
        cache: "no-store",
      });
      const payload = (await response.json()) as AuthStatusResponse;

      if (!response.ok || !payload.ok) {
        throw new Error(payload.error ?? "Failed to load auth status.");
      }

      if (!payload.authenticated) {
        lockClient("Enter your access token to continue.");
        return;
      }

      setAuthState("unlocked");
      setIsLoadingThreads(true);
      await loadThreadList({ preserveInitialLoading: true });
    } catch (statusError) {
      const message =
        statusError instanceof Error
          ? statusError.message
          : "Failed to load auth status.";
      lockClient(message);
    }
  }

  async function unlockAccess(): Promise<void> {
    setIsUnlocking(true);
    setError(null);

    try {
      const response = await fetch("/api/auth/unlock", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ token: accessToken }),
      });
      const payload = (await response.json()) as AuthStatusResponse;

      if (!response.ok || !payload.ok || !payload.authenticated) {
        throw new Error(payload.error ?? "Failed to unlock access.");
      }

      setAccessToken("");
      setAuthState("unlocked");
      setIsLoadingThreads(true);
      await loadThreadList({ preserveInitialLoading: true });
    } catch (unlockError) {
      const message =
        unlockError instanceof Error ? unlockError.message : "Failed to unlock access.";
      setError(message);
    } finally {
      setIsUnlocking(false);
    }
  }

  useEffect(() => {
    loadThreadListRef.current = loadThreadList;
  });

  useEffect(() => {
    initialThreadIdRef.current = new URLSearchParams(window.location.search).get("thread");
    const timer = window.setTimeout(() => {
      handleInitialLoad();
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
    if (!activeThreadId || !latestCompletedTurnId) {
      return;
    }

    handleRateLimitsRefresh();
  }, [activeThreadId, latestCompletedTurnId]);

  useEffect(() => {
    if (authState !== "unlocked" || activeThreadId) {
      return;
    }

    handleThreadListRefresh();
    const interval = window.setInterval(() => {
      handleThreadListRefresh();
    }, 3000);

    return () => {
      window.clearInterval(interval);
    };
  }, [authState, activeThreadId]);

  useEffect(() => {
    if (authState !== "unlocked" || !error) {
      return;
    }

    const isAgentReconnectError =
      error.includes("No local Codex agent is connected") ||
      error.includes("disconnected");

    if (!isAgentReconnectError) {
      return;
    }

    const immediateRetry = window.setTimeout(() => {
      handleReconnectRetry();
    }, 0);
    const interval = window.setInterval(() => {
      handleReconnectRetry();
    }, 3000);

    return () => {
      window.clearTimeout(immediateRetry);
      window.clearInterval(interval);
    };
  }, [authState, activeThreadId, error]);

  useEffect(() => {
    if (authState !== "unlocked" || !activeThreadId) {
      return;
    }

    handleAgentStatusPoll();
    const interval = window.setInterval(() => {
      handleAgentStatusPoll();
    }, 3000);

    return () => {
      window.clearInterval(interval);
    };
  }, [activeThreadId, authState]);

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
      setError((current) =>
        current?.includes("No local Codex agent is connected") ? null : current,
      );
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

  if (authState === "checking") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-950 px-6 py-10 text-zinc-100">
        <div className="w-full max-w-sm rounded-3xl border border-zinc-800 bg-zinc-900/80 p-6 shadow-2xl shadow-black/30">
          <p className="text-sm uppercase tracking-[0.3em] text-zinc-500">
            Codex Remote
          </p>
          <h1 className="mt-3 text-2xl font-semibold text-white">
            Checking access
          </h1>
          <p className="mt-2 text-sm text-zinc-400">
            Connecting your mobile client to the remote Codex relay.
          </p>
        </div>
      </div>
    );
  }

  if (authState === "locked") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-950 px-6 py-10 text-zinc-100">
        <div className="w-full max-w-sm rounded-3xl border border-zinc-800 bg-zinc-900/90 p-6 shadow-2xl shadow-black/30">
          <p className="text-sm uppercase tracking-[0.3em] text-zinc-500">
            Codex Remote
          </p>
          <h1 className="mt-3 text-2xl font-semibold text-white">
            Unlock access
          </h1>
          <p className="mt-2 text-sm text-zinc-400">
            Enter the access token you configured on the cloud app.
          </p>
          <form
            className="mt-6 space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              void unlockAccess();
            }}
          >
            <input
              className="w-full rounded-2xl border border-zinc-700 bg-zinc-950 px-4 py-3 text-sm text-white outline-none transition focus:border-emerald-400"
              type="password"
              autoComplete="current-password"
              placeholder="Access token"
              value={accessToken}
              onChange={(event) => {
                setAccessToken(event.target.value);
              }}
            />
            {error ? (
              <p className="text-sm text-rose-300">{error}</p>
            ) : null}
            <button
              className="w-full rounded-2xl bg-emerald-400 px-4 py-3 text-sm font-semibold text-zinc-950 transition hover:bg-emerald-300 disabled:cursor-not-allowed disabled:opacity-60"
              type="submit"
              disabled={isUnlocking || accessToken.trim().length === 0}
            >
              {isUnlocking ? "Unlocking..." : "Unlock"}
            </button>
          </form>
        </div>
      </div>
    );
  }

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
      activeActionId={activeActionId}
      connectionState={connectionState}
      error={error}
      isCommitting={isCommitting}
      isLoading={isLoadingThread && deferredActiveDetail === null}
      isRateLimitsLoading={isLoadingRateLimits}
      isStopping={isStopping}
      isSending={isSending}
      onBack={() => {
        setActiveActionId(null);
        setIsStopping(false);
        setRateLimits(null);
        setActiveThreadId(null);
      }}
      onCommitAndPush={commitAndPush}
      onResolveInteraction={resolveInteraction}
      onSend={sendPrompt}
      onStop={stopTurn}
      rateLimits={rateLimits}
      thread={deferredActiveDetail}
    />
  );
}
