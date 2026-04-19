import type { CodexThreadSummary } from "@/lib/codex/remote";

import { ThreadItem } from "./ThreadItem";

type ThreadListProps = {
  activeThreadId: string | null;
  error: string | null;
  isLoading: boolean;
  onRefresh: () => void;
  onSelect: (threadId: string) => void;
  threads: CodexThreadSummary[];
};

export function ThreadList({
  activeThreadId,
  error,
  isLoading,
  onRefresh,
  onSelect,
  threads,
}: ThreadListProps) {
  return (
    <section className="flex min-h-screen flex-col bg-[radial-gradient(circle_at_top,_rgba(34,211,238,0.08),_transparent_32rem),linear-gradient(180deg,_rgba(2,6,23,1),_rgba(2,8,23,0.96))] px-4 pb-8 pt-6 sm:px-6">
      <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6">
        <header className="flex items-start justify-between gap-4">
          <div>
            <div className="text-xs font-semibold uppercase tracking-[0.32em] text-cyan-200/80">
              Remote Codex
            </div>
            <h1 className="mt-3 text-3xl font-semibold tracking-tight text-white">
              Desktop Sessions
            </h1>
            <p className="mt-2 max-w-xl text-sm leading-6 text-slate-400">
              Attach to Codex threads already running on your desktop and keep working in
              the same session from this mobile-friendly client.
            </p>
          </div>

          <button
            type="button"
            onClick={onRefresh}
            className="rounded-full border border-white/10 bg-white/[0.04] px-4 py-2 text-sm font-medium text-slate-200 transition hover:border-white/20 hover:bg-white/[0.08]"
          >
            Refresh
          </button>
        </header>

        {error ? (
          <div className="rounded-3xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-100">
            {error}
          </div>
        ) : null}

        <div className="rounded-[2rem] border border-white/10 bg-white/[0.03] p-4 shadow-[0_22px_80px_rgba(2,6,23,0.45)] backdrop-blur-xl">
          <div className="mb-4 flex items-center justify-between text-xs uppercase tracking-[0.24em] text-slate-500">
            <span>Active Threads</span>
            <span>{threads.length}</span>
          </div>

          {isLoading ? (
            <div className="space-y-3">
              {Array.from({ length: 3 }).map((_, index) => (
                <div
                  key={index}
                  className="h-28 animate-pulse rounded-3xl border border-white/10 bg-white/[0.04]"
                />
              ))}
            </div>
          ) : threads.length === 0 ? (
            <div className="rounded-3xl border border-dashed border-white/10 px-5 py-10 text-center text-sm leading-6 text-slate-400">
              No loaded desktop threads were found. Open a Codex session on your desktop,
              then refresh here to attach to it.
            </div>
          ) : (
            <div className="space-y-3">
              {threads.map((thread) => (
                <ThreadItem
                  key={thread.threadId}
                  thread={thread}
                  active={thread.threadId === activeThreadId}
                  onSelect={onSelect}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
