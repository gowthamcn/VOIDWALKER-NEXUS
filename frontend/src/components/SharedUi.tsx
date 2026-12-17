import React from 'react';
import { AGENT_MAP } from '../lib/backend-data';

export function AgentTag({ agentId }: { agentId?: string | null }) {
  if (!agentId) return <span className="font-mono text-xs text-slate-400">System</span>;
  const meta = AGENT_MAP[agentId.toLowerCase()];
  if (!meta) {
    return (
      <span className="inline-flex items-center px-2 py-0.5 text-[11px] font-medium rounded border border-slate-700 bg-slate-800/70 text-slate-300 whitespace-nowrap">
        {agentId}
      </span>
    );
  }
  return (
    <span
      className="inline-flex items-center px-2 py-0.5 text-[11px] font-medium rounded border whitespace-nowrap"
      style={{
        color: meta.color,
        borderColor: `${meta.color}40`,
        backgroundColor: `${meta.color}12`,
      }}
    >
      {meta.name}
    </span>
  );
}

export function StatusBadge({ status }: { status?: string | null }) {
  const s = (status || 'idle').toLowerCase();
  let cls = 'text-slate-300 border-slate-700 bg-slate-800/60';
  let label = s.replace(/_/g, ' ');

  if (['completed', 'approved', 'ok', 'connected', 'patched', 'resolved'].includes(s)) {
    cls = 'text-emerald-300 border-emerald-500/30 bg-emerald-500/10';
  } else if (
    ['running', 'analyzing', 'researching', 'planning', 'executing', 'testing', 'reviewing', 'indexing', 'active', 'in_progress'].includes(s)
  ) {
    cls = 'text-sky-300 border-sky-500/30 bg-sky-500/10';
    if (s === 'active') label = 'running';
  } else if (['awaiting_approval', 'waiting', 'pending', 'debugging', 'warn'].includes(s)) {
    cls = 'text-amber-300 border-amber-500/30 bg-amber-500/10';
  } else if (['failed', 'rejected', 'error', 'cancelled', 'unavailable'].includes(s)) {
    cls = 'text-rose-300 border-rose-500/30 bg-rose-500/10';
  } else if (['idle', 'skipped'].includes(s)) {
    cls = 'text-slate-400 border-slate-700/80 bg-slate-900/60';
  }

  return (
    <span className={`inline-flex items-center px-2 py-0.5 text-[11px] font-medium capitalize rounded border whitespace-nowrap ${cls}`}>
      {label}
    </span>
  );
}

export function JsonView({ data, maxHeight = 'max-h-72' }: { data: unknown; maxHeight?: string }) {
  const text = typeof data === 'string' ? data : JSON.stringify(data, null, 2);
  return (
    <pre className={`p-3 rounded-md bg-[#060911] border border-slate-800/90 text-xs font-mono text-slate-300 overflow-auto ${maxHeight} leading-relaxed`}>
      {text}
    </pre>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="rounded-lg border border-dashed border-slate-800 bg-[#0B111E] px-6 py-10 text-center">
      <p className="text-sm font-medium text-slate-200">{title}</p>
      <p className="mt-1 text-xs text-slate-400 max-w-md mx-auto leading-relaxed">{description}</p>
      {action ? <div className="mt-4 flex justify-center">{action}</div> : null}
    </div>
  );
}

export function ErrorBanner({
  title = 'Unable to load data',
  message,
  onRetry,
  secondaryAction,
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
  secondaryAction?: React.ReactNode;
}) {
  return (
    <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0">
        <p className="text-xs font-semibold text-rose-200">{title}</p>
        <p className="text-xs text-rose-300/90 mt-0.5 break-words">{message}</p>
      </div>
      {onRetry || secondaryAction ? (
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {secondaryAction}
          {onRetry ? (
            <button
              type="button"
              onClick={onRetry}
              className="px-3 py-1.5 rounded bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-xs font-medium text-rose-100 whitespace-nowrap"
            >
              Retry
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
