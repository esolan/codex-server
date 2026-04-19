import type { CodexThreadDetail } from "@/lib/codex/remote";

import { EventStream } from "./EventStream";
import { PromptInput } from "./PromptInput";

type ThreadViewProps = {
  connectionState: "idle" | "connecting" | "live" | "reconnecting";
  error: string | null;
  isLoading: boolean;
  isSending: boolean;
  onBack: () => void;
  onSend: (input: string) => Promise<void>;
  thread: CodexThreadDetail | null;
};

function getStatusClasses(status: "running" | "waiting" | "complete"): string {
  switch (status) {
    case "running":
      return "bg-cyan-500/15 text-cyan-200 ring-cyan-400/40";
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

export function ThreadView({
  connectionState,
  error,
  isLoading,
  isSending,
  onBack,
  onSend,
  thread,
}: ThreadViewProps) {
  return (
    <section className="flex min-h-screen flex-col bg-[radial-gradient(circle_at_top,_rgba(56,189,248,0.08),_transparent_28rem),linear-gradient(180deg,_rgba(2,6,23,1),_rgba(15,23,42,0.96))]">
      <header className="sticky top-0 z-10 border-b border-white/10 bg-slate-950/85 px-4 py-4 backdrop-blur-xl sm:px-6">
        <div className="mx-auto flex max-w-4xl items-start justify-between gap-4">
          <div className="min-w-0">
            <button
              type="button"
              onClick={onBack}
              className="mb-3 inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.24em] text-slate-400 transition hover:text-white"
            >
              <span aria-hidden>←</span>
              Sessions
            </button>

            <h1 className="truncate text-2xl font-semibold tracking-tight text-white">
              {thread?.thread.title ?? "Loading thread"}
            </h1>
            <div className="mt-3 flex flex-wrap items-center gap-3 text-sm text-slate-400">
              {thread ? (
                <span
                  className={`rounded-full px-3 py-1 text-xs font-medium uppercase tracking-[0.18em] ring-1 ${getStatusClasses(
                    thread.thread.status,
                  )}`}
                >
                  {thread.thread.status}
                </span>
              ) : null}
              <span className="rounded-full border border-white/10 bg-white/[0.04] px-3 py-1 text-xs uppercase tracking-[0.18em] text-slate-300">
                {formatConnectionState(connectionState)}
              </span>
              {thread?.thread.waitingOn.length ? (
                <span className="text-xs uppercase tracking-[0.18em] text-amber-200/80">
                  {thread.thread.waitingOn.join(" • ")}
                </span>
              ) : null}
            </div>
          </div>
        </div>
      </header>

      {error ? (
        <div className="mx-auto mt-4 w-full max-w-4xl px-4 sm:px-6">
          <div className="rounded-3xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-100">
            {error}
          </div>
        </div>
      ) : null}

      <div className="flex flex-1 flex-col">
        <EventStream entries={thread?.timeline ?? []} isLoading={isLoading} />
        <PromptInput
          disabled={!thread}
          isSending={isSending}
          onSend={onSend}
        />
      </div>
    </section>
  );
}
