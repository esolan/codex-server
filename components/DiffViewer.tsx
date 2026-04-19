"use client";

import { useState } from "react";

type DiffViewerProps = {
  defaultOpen?: boolean;
  diff: string;
  label?: string;
};

function getLineClassName(line: string): string {
  if (line.startsWith("+") && !line.startsWith("+++")) {
    return "bg-emerald-500/10 text-emerald-200";
  }

  if (line.startsWith("-") && !line.startsWith("---")) {
    return "bg-rose-500/10 text-rose-200";
  }

  if (line.startsWith("@@")) {
    return "bg-cyan-500/10 text-cyan-200";
  }

  if (line.startsWith("diff") || line.startsWith("index")) {
    return "text-slate-400";
  }

  return "text-slate-300";
}

export function DiffViewer({
  defaultOpen = false,
  diff,
  label = "View diff",
}: DiffViewerProps) {
  const [open, setOpen] = useState(defaultOpen);

  if (!diff.trim()) {
    return null;
  }

  return (
    <div className="rounded-2xl border border-white/10 bg-slate-950/80">
      <button
        type="button"
        onClick={() => {
          setOpen((current) => !current);
        }}
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left text-sm font-medium text-slate-200"
      >
        <span className="truncate">{label}</span>
        <span className="text-xs uppercase tracking-[0.18em] text-slate-500">
          {open ? "Hide" : "Show"}
        </span>
      </button>

      {open ? (
        <div className="max-h-96 overflow-auto border-t border-white/10 px-4 py-3">
          <pre className="overflow-visible whitespace-pre-wrap break-words font-mono text-xs leading-6">
            {diff.split(/\r?\n/).map((line, index) => (
              <div key={`${index}-${line}`} className={`rounded px-2 ${getLineClassName(line)}`}>
                {line || " "}
              </div>
            ))}
          </pre>
        </div>
      ) : null}
    </div>
  );
}
