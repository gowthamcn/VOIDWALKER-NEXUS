import React, { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { API_PATHS, apiRequest } from '../services/api';
import { formatDateTime, toList } from '../lib/backend-data';
import { AgentTag, EmptyState, ErrorBanner, StatusBadge } from '../components/SharedUi';
import { IconRotateCcw } from '../components/Icons';

interface FailureRecord {
  id: string;
  task_id: string;
  project_id: string;
  agent: string;
  error: string;
  retry_count: number;
  resolved: boolean;
  timestamp: number;
}

interface DiagnosisRecord {
  id: string;
  task_id: string;
  project_id: string;
  agent: string;
  root_cause: string;
  evidence: string;
  proposed_correction: string;
  confidence: number;
  retry_count: number;
  status: string;
  timestamp: number;
}

export function DebuggingPage() {
  const projectsQuery = useQuery({
    queryKey: ['projects'],
    queryFn: () => apiRequest<Array<{ project_id: string; label: string }>>(API_PATHS.projects),
  });

  const debugQuery = useQuery({
    queryKey: ['debugging'],
    queryFn: () =>
      apiRequest<{
        failures: FailureRecord[];
        diagnoses: DiagnosisRecord[];
        stats: {
          total_failures: number;
          self_corrected: number;
          unresolved: number;
          diagnosis_count: number;
        };
      }>(API_PATHS.debugging),
    refetchInterval: 2500,
  });

  const projects = toList<{ project_id: string; label: string }>(projectsQuery.data);
  const projectLabelMap = useMemo(
    () => new Map(projects.map((p) => [p.project_id, p.label])),
    [projects]
  );

  const failures = toList<FailureRecord>(debugQuery.data, 'failures');
  const diagnoses = toList<DiagnosisRecord>(debugQuery.data, 'diagnoses');
  const stats = debugQuery.data?.stats || {
    total_failures: 0,
    self_corrected: 0,
    unresolved: 0,
    diagnosis_count: 0,
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-100">Automatic Issue Recovery</h2>
          <p className="text-xs text-slate-400">
            Review detected errors, root causes, and automatic fixes applied during your tasks.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void debugQuery.refetch()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-700 bg-slate-800/70 hover:bg-slate-800 text-xs text-slate-200"
        >
          <IconRotateCcw className={`w-3.5 h-3.5 ${debugQuery.isFetching ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {debugQuery.isError ? (
        <ErrorBanner
          title="Unable to load issue recovery history"
          message={debugQuery.error instanceof Error ? debugQuery.error.message : 'Recovery service unreachable'}
          onRetry={() => void debugQuery.refetch()}
        />
      ) : null}

      {/* Summary Counts */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="rounded-lg border border-slate-800/90 bg-[#0F1623] p-4">
          <span className="text-xs text-slate-400">Detected Issues</span>
          <p className="mt-2 text-2xl font-bold font-mono tabular-nums text-rose-400">
            {stats.total_failures}
          </p>
        </div>
        <div className="rounded-lg border border-slate-800/90 bg-[#0F1623] p-4">
          <span className="text-xs text-slate-400">Auto-Resolved</span>
          <p className="mt-2 text-2xl font-bold font-mono tabular-nums text-emerald-400">
            {stats.self_corrected}
          </p>
        </div>
        <div className="rounded-lg border border-slate-800/90 bg-[#0F1623] p-4">
          <span className="text-xs text-slate-400">Unresolved</span>
          <p className="mt-2 text-2xl font-bold font-mono tabular-nums text-amber-400">
            {stats.unresolved}
          </p>
        </div>
      </div>

      {/* Diagnoses */}
      <section className="rounded-lg border border-slate-800/90 bg-[#0F1623] p-5 space-y-4">
        <div>
          <h3 className="text-sm font-semibold text-slate-100">Root-Cause Analysis & Applied Fixes</h3>
          <p className="text-xs text-slate-400">
            Explanations and corrective updates recorded whenever a test or check fails.
          </p>
        </div>

        {debugQuery.isLoading ? (
          <div className="h-24 rounded bg-slate-800/40 animate-pulse" />
        ) : diagnoses.length === 0 ? (
          <EmptyState
            title="No issues recorded yet"
            description="When a task encounters a failing check or error, automatic root-cause analysis and applied fixes appear here."
          />
        ) : (
          <div className="space-y-3">
            {diagnoses.map((d) => (
              <div key={d.id} className="rounded-md border border-slate-800 bg-[#0B101B] p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Link to={`/agents?agent=${encodeURIComponent(d.agent)}`}>
                      <AgentTag agentId={d.agent} />
                    </Link>
                    <Link
                      to={`/projects?project=${encodeURIComponent(d.project_id)}`}
                      className="text-xs text-slate-300 hover:text-sky-400 hover:underline font-medium"
                    >
                      {projectLabelMap.get(d.project_id) || d.project_id}
                    </Link>
                    <StatusBadge status={d.status} />
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-xs font-mono tabular-nums text-slate-400">
                      Attempt #{d.retry_count}
                    </span>
                    <Link
                      to={`/tasks?task=${encodeURIComponent(d.task_id)}`}
                      className="text-xs text-sky-400 hover:underline"
                    >
                      View Task
                    </Link>
                    <Link
                      to={`/timeline?task=${encodeURIComponent(d.task_id)}`}
                      className="text-xs text-slate-400 hover:text-sky-400 hover:underline"
                    >
                      Timeline
                    </Link>
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs pt-1">
                  <div className="rounded border border-slate-800/80 bg-[#090D16] p-2.5">
                    <span className="text-[11px] font-medium text-rose-400 block mb-1">Cause</span>
                    <p className="text-slate-200">{d.root_cause}</p>
                  </div>
                  <div className="rounded border border-slate-800/80 bg-[#090D16] p-2.5">
                    <span className="text-[11px] font-medium text-amber-400 block mb-1">Evidence</span>
                    <p className="text-slate-300">{d.evidence}</p>
                  </div>
                  <div className="rounded border border-slate-800/80 bg-[#090D16] p-2.5">
                    <span className="text-[11px] font-medium text-emerald-400 block mb-1">Applied Fix</span>
                    <p className="text-slate-200">{d.proposed_correction}</p>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Failure Log */}
      <section className="rounded-lg border border-slate-800/90 bg-[#0F1623] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800/90 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-100">Issue History</h3>
          <span className="text-xs font-mono tabular-nums text-slate-400">{failures.length} records</span>
        </div>

        {failures.length === 0 ? (
          <div className="p-6 text-xs text-slate-500 text-center">No issues recorded in the current workspace.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#0B101B] text-slate-400 text-[11px] font-medium">
                <tr>
                  <th className="px-4 py-2.5">Project</th>
                  <th className="px-4 py-2.5">Agent</th>
                  <th className="px-4 py-2.5">Issue</th>
                  <th className="px-4 py-2.5">Retries</th>
                  <th className="px-4 py-2.5">State</th>
                  <th className="px-4 py-2.5">Task</th>
                  <th className="px-4 py-2.5 text-right">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {failures.map((f) => (
                  <tr key={f.id} className="hover:bg-slate-800/30">
                    <td className="px-4 py-2.5 text-slate-200 whitespace-nowrap">
                      <Link
                        to={`/projects?project=${encodeURIComponent(f.project_id)}`}
                        className="hover:text-sky-400 hover:underline"
                      >
                        {projectLabelMap.get(f.project_id) || f.project_id}
                      </Link>
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <Link to={`/agents?agent=${encodeURIComponent(f.agent)}`}>
                        <AgentTag agentId={f.agent} />
                      </Link>
                    </td>
                    <td className="px-4 py-2.5 text-rose-200 max-w-md truncate">{f.error}</td>
                    <td className="px-4 py-2.5 font-mono tabular-nums text-slate-300">{f.retry_count}</td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <StatusBadge status={f.resolved ? 'resolved' : 'error'} />
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap space-x-2.5">
                      <Link
                        to={`/tasks?task=${encodeURIComponent(f.task_id)}`}
                        className="text-sky-400 hover:underline"
                      >
                        View Task
                      </Link>
                      <Link
                        to={`/timeline?task=${encodeURIComponent(f.task_id)}`}
                        className="text-slate-400 hover:text-sky-400 hover:underline"
                      >
                        Timeline
                      </Link>
                    </td>
                    <td className="px-4 py-2.5 font-mono tabular-nums text-slate-500 text-right whitespace-nowrap">
                      {formatDateTime(f.timestamp)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
