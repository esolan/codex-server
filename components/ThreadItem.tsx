import type { CodexThreadSummary } from "@/lib/codex/remote";

type ThreadItemProps = {
  active: boolean;
  onSelect: (threadId: string) => void;
  thread: CodexThreadSummary;
};

function formatLastUpdated(timestamp: number): string {
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(timestamp);
}

function getStatusClasses(status: CodexThreadSummary["status"]): string {
  switch (status) {
    case "running":
      return "bg-cyan-500/15 text-cyan-200 ring-cyan-400/40";
    case "waiting":
      return "bg-amber-500/15 text-amber-200 ring-amber-400/40";
    case "complete":
      return "bg-emerald-500/15 text-emerald-200 ring-emerald-400/40";
  }
}

export function ThreadItem({ active, onSelect, thread }: ThreadItemProps) {
  return (
    <button
      type="button"
      onClick={() => {
        onSelect(thread.threadId);
      }}
      className={`flex w-full flex-col gap-3 rounded-3xl border px-4 py-4 text-left transition ${
        active
          ? "border-cyan-400/60 bg-cyan-500/10 shadow-[0_0_0_1px_rgba(34,211,238,0.18)]"
          : "border-white/10 bg-white/[0.03] hover:border-white/20 hover:bg-white/[0.06]"
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold text-white">
            {thread.title}
          </div>
          <div className="mt-1 max-h-12 overflow-hidden text-sm text-slate-400">
            {thread.preview || "No prompt preview available yet."}
          </div>
        </div>
        <span
          className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium uppercase tracking-[0.18em] ring-1 ${getStatusClasses(
            thread.status,
          )}`}
        >
          {thread.status}
        </span>
      </div>

      <div className="flex items-center justify-between gap-3 text-xs text-slate-500">
        <span className="truncate">{thread.cwd || "Unknown workspace"}</span>
        <span>{formatLastUpdated(thread.lastUpdated)}</span>
      </div>
    </button>
  );
}
