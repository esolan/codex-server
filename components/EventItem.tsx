import type { CodexTimelineEntry } from "@/lib/codex/remote";

import { DiffViewer } from "./DiffViewer";

type EventItemProps = {
  entry: CodexTimelineEntry;
};

function formatTimestamp(timestamp: number): string {
  return new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
  }).format(timestamp);
}

function renderMeta(entry: CodexTimelineEntry): string | null {
  switch (entry.kind) {
    case "user_message":
    case "assistant_message":
      return null;
    case "turn_started":
      return entry.status;
    case "log":
      return entry.command ? `${entry.command}${entry.cwd ? ` • ${entry.cwd}` : ""}` : null;
    case "file_change":
      return entry.status;
    case "diff":
      return "working diff";
    case "approval":
      return entry.reviewStatus;
    case "turn_completed":
      return entry.durationMs ? `${Math.round(entry.durationMs / 1000)}s` : entry.status;
    case "error":
      return "error";
  }
}

export function EventItem({ entry }: EventItemProps) {
  const meta = renderMeta(entry);

  return (
    <article className="rounded-[1.75rem] border border-white/10 bg-white/[0.03] p-4 shadow-[0_18px_50px_rgba(2,6,23,0.24)]">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs uppercase tracking-[0.22em] text-slate-500">
          <span>{entry.kind.replace(/_/g, " ")}</span>
          {meta ? <span className="text-slate-400">{meta}</span> : null}
        </div>
        <span className="text-xs text-slate-500">{formatTimestamp(entry.timestamp)}</span>
      </div>

      {entry.kind === "user_message" ? (
        <div className="space-y-3">
          <div className="text-sm font-medium text-slate-200">Prompt</div>
          <div className="whitespace-pre-wrap text-sm leading-6 text-white">{entry.text}</div>
        </div>
      ) : null}

      {entry.kind === "assistant_message" ? (
        <div className="space-y-3">
          <div className="text-sm font-medium text-slate-200">Codex</div>
          <div className="whitespace-pre-wrap text-sm leading-6 text-slate-100">
            {entry.text || "Waiting for output..."}
          </div>
        </div>
      ) : null}

      {entry.kind === "turn_started" ? (
        <div className="rounded-2xl bg-cyan-500/10 px-3 py-3 text-sm text-cyan-100">
          {entry.label}
        </div>
      ) : null}

      {entry.kind === "log" ? (
        <div className="space-y-3">
          <div className="text-sm font-medium text-slate-200">{entry.label}</div>
          <div className="rounded-2xl border border-white/10 bg-slate-950/80 p-3">
            <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-6 text-slate-200">
              {entry.message || "(no output)"}
            </pre>
          </div>
        </div>
      ) : null}

      {entry.kind === "file_change" ? (
        <div className="space-y-3">
          <div className="text-sm font-medium text-slate-200">File changes</div>
          {entry.delta ? (
            <div className="rounded-2xl border border-white/10 bg-slate-950/80 p-3">
              <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-6 text-slate-200">
                {entry.delta}
              </pre>
            </div>
          ) : null}
          <div className="space-y-2">
            {entry.changes.map((change) => (
              <div
                key={`${change.path}-${change.movePath ?? ""}`}
                className="rounded-2xl border border-white/10 bg-slate-950/60 p-3"
              >
                <div className="mb-3 flex items-center justify-between gap-3">
                  <div className="truncate font-mono text-sm text-slate-100">{change.path}</div>
                  <div className="text-xs uppercase tracking-[0.18em] text-slate-500">
                    {change.kind}
                  </div>
                </div>
                <DiffViewer diff={change.diff} label={change.path} />
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {entry.kind === "diff" ? (
        <div className="space-y-3">
          <div className="text-sm font-medium text-slate-200">Turn diff</div>
          <DiffViewer diff={entry.diff} label="Inline diff" />
        </div>
      ) : null}

      {entry.kind === "approval" ? (
        <div className="space-y-3 rounded-2xl border border-amber-400/25 bg-amber-500/10 p-4">
          <div className="text-sm font-medium text-amber-100">Approval review</div>
          <div className="text-sm leading-6 text-amber-50">
            {entry.action}
            {entry.rationale ? ` — ${entry.rationale}` : ""}
          </div>
          <div className="flex flex-wrap gap-2 text-xs uppercase tracking-[0.18em] text-amber-200/80">
            <span>{entry.phase}</span>
            {entry.riskLevel ? <span>{entry.riskLevel}</span> : null}
            <span>{entry.reviewStatus}</span>
          </div>
        </div>
      ) : null}

      {entry.kind === "turn_completed" ? (
        <div
          className={`rounded-2xl px-4 py-3 text-sm ${
            entry.error
              ? "bg-rose-500/12 text-rose-100"
              : "bg-emerald-500/12 text-emerald-100"
          }`}
        >
          {entry.error ? entry.error : `Turn completed with status ${entry.status}.`}
        </div>
      ) : null}

      {entry.kind === "error" ? (
        <div className="rounded-2xl bg-rose-500/12 px-4 py-3 text-sm leading-6 text-rose-100">
          <div>{entry.message}</div>
          {entry.detail ? <div className="mt-2 text-rose-100/80">{entry.detail}</div> : null}
        </div>
      ) : null}
    </article>
  );
}
