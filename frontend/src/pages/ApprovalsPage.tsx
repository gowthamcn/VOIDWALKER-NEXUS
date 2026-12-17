import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { API_PATHS, apiRequest } from '../services/api';
import { formatDateTime, toList } from '../lib/backend-data';
import { AgentTag, EmptyState, ErrorBanner, StatusBadge } from '../components/SharedUi';
import { IconCheck, IconRotateCcw, IconX } from '../components/Icons';

interface ApprovalRecord {
  approval_id: string;
  task_id: string;
  project_id: string;
  agent: string;
  operation: string;
  reason?: string;
  risk_level: string;
  details: string;
  status: string;
  note?: string;
  created_at: number;
  resolved_at?: number | null;
}

export function ApprovalsPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [notes, setNotes] = useState<Record<string, string>>({});

  const projectsQuery = useQuery({
    queryKey: ['projects'],
    queryFn: () => apiRequest<Array<{ project_id: string; label: string }>>(API_PATHS.projects),
  });

  const approvalsQuery = useQuery({
    queryKey: ['approvals'],
    queryFn: () => apiRequest<{ pending: ApprovalRecord[]; history: ApprovalRecord[] }>(API_PATHS.approvals),
    refetchInterval: 2000,
  });

  const approveMutation = useMutation({
    mutationFn: ({ approvalId, note }: { approvalId: string; note?: string }) =>
      apiRequest(API_PATHS.approvalsApprove, {
        method: 'POST',
        body: JSON.stringify({ approval_id: approvalId, note }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['approvals'] });
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
      void queryClient.invalidateQueries({ queryKey: ['agents'] });
    },
  });

  const rejectMutation = useMutation({
    mutationFn: ({ approvalId, note }: { approvalId: string; note?: string }) =>
      apiRequest(API_PATHS.approvalsReject, {
        method: 'POST',
        body: JSON.stringify({ approval_id: approvalId, note }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['approvals'] });
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
      void queryClient.invalidateQueries({ queryKey: ['debugging'] });
    },
  });

  const projects = toList<{ project_id: string; label: string }>(projectsQuery.data);
  const projectLabelMap = useMemo(
    () => new Map(projects.map((p) => [p.project_id, p.label])),
    [projects]
  );

  const pending = toList<ApprovalRecord>(approvalsQuery.data, 'pending');
  const history = toList<ApprovalRecord>(approvalsQuery.data, 'history');

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-100">Human-in-the-Loop Approvals</h2>
          <p className="text-xs text-slate-400">
            Sensitive, destructive, production-impacting, or explicitly gated tasks pause here until authorized.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void approvalsQuery.refetch()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-700 bg-slate-800/70 hover:bg-slate-800 text-xs text-slate-200"
        >
          <IconRotateCcw className={`w-3.5 h-3.5 ${approvalsQuery.isFetching ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {approvalsQuery.isError ? (
        <ErrorBanner
          title="Failed to load approvals"
          message={approvalsQuery.error instanceof Error ? approvalsQuery.error.message : 'Unable to reach approvals API'}
          onRetry={() => void approvalsQuery.refetch()}
        />
      ) : null}

      <section className="rounded-lg border border-slate-800/90 bg-[#0F1623] p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-100">Pending Approval Gates</h3>
          <span className="text-xs font-mono tabular-nums text-amber-300">{pending.length} pending</span>
        </div>

        {approvalsQuery.isLoading ? (
          <div className="space-y-2">
            <div className="h-24 rounded bg-slate-800/40 animate-pulse" />
          </div>
        ) : pending.length === 0 ? (
          <EmptyState
            title="No pending approvals"
            description="Normal builds run end-to-end automatically. Approval gates trigger on sensitive operations (e.g. deploy, production, drop, delete) or when manually requested."
            action={
              <button
                type="button"
                onClick={() => navigate('/tasks')}
                className="px-3 py-1.5 rounded bg-sky-500 text-slate-950 font-semibold text-xs hover:bg-sky-400"
              >
                Open Task Runner
              </button>
            }
          />
        ) : (
          <div className="space-y-3">
            {pending.map((item) => (
              <div
                key={item.approval_id}
                className="rounded-md border border-amber-500/35 bg-[#0B101B] p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link to={`/agents?agent=${encodeURIComponent(item.agent)}`}>
                      <AgentTag agentId={item.agent} />
                    </Link>
                    <Link
                      to={`/projects?project=${encodeURIComponent(item.project_id)}`}
                      className="text-xs text-slate-300 hover:text-sky-400 hover:underline font-medium"
                    >
                      {projectLabelMap.get(item.project_id) || item.project_id}
                    </Link>
                    <Link
                      to={`/tasks?task=${encodeURIComponent(item.task_id)}`}
                      className="text-[11px] text-sky-400 hover:underline"
                    >
                      View Task
                    </Link>
                    <Link
                      to={`/timeline?task=${encodeURIComponent(item.task_id)}`}
                      className="text-[11px] text-slate-400 hover:text-sky-400 hover:underline"
                    >
                      Timeline
                    </Link>
                    <span className="text-[11px] capitalize font-medium text-amber-300">
                      · {item.risk_level} risk
                    </span>
                  </div>
                  <StatusBadge status={item.status} />
                </div>

                <div className="space-y-1.5">
                  <p className="text-sm font-semibold text-slate-100">{item.operation}</p>
                  <p className="text-xs text-amber-200/90">
                    <span className="font-semibold">Why approval is required:</span>{' '}
                    {item.reason || 'High-impact operation requires explicit human verification before proceeding.'}
                  </p>
                  <p className="text-xs text-slate-400">Task objective: {item.details}</p>
                </div>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 pt-2 border-t border-slate-800/80">
                  <input
                    type="text"
                    value={notes[item.approval_id] || ''}
                    onChange={(e) => setNotes((prev) => ({ ...prev, [item.approval_id]: e.target.value }))}
                    placeholder="Optional operator decision note…"
                    className="flex-1 rounded bg-[#090D16] border border-slate-800 px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500"
                  />
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={approveMutation.isPending}
                      onClick={() =>
                        approveMutation.mutate({
                          approvalId: item.approval_id,
                          note: notes[item.approval_id],
                        })
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-xs"
                    >
                      <IconCheck className="w-3.5 h-3.5" />
                      Approve
                    </button>
                    <button
                      type="button"
                      disabled={rejectMutation.isPending}
                      onClick={() =>
                        rejectMutation.mutate({
                          approvalId: item.approval_id,
                          note: notes[item.approval_id],
                        })
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 border border-rose-500/40 font-semibold text-xs"
                    >
                      <IconX className="w-3.5 h-3.5" />
                      Reject
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="rounded-lg border border-slate-800/90 bg-[#0F1623] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800/90 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-100">Approval Decision History</h3>
          <span className="text-xs font-mono tabular-nums text-slate-400">{history.length} resolved</span>
        </div>

        {history.length === 0 ? (
          <div className="p-6 text-xs text-slate-500 text-center">No resolved approval gates yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#0B101B] text-slate-400 text-[11px] font-medium">
                <tr>
                  <th className="px-4 py-2.5">Operation</th>
                  <th className="px-4 py-2.5">Project</th>
                  <th className="px-4 py-2.5">Decision</th>
                  <th className="px-4 py-2.5">Note</th>
                  <th className="px-4 py-2.5">Task</th>
                  <th className="px-4 py-2.5 text-right">Resolved</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {history.map((h) => (
                  <tr key={h.approval_id} className="hover:bg-slate-800/30">
                    <td className="px-4 py-2.5 text-slate-200 max-w-sm truncate">{h.operation}</td>
                    <td className="px-4 py-2.5 text-slate-300 whitespace-nowrap">
                      <Link
                        to={`/projects?project=${encodeURIComponent(h.project_id)}`}
                        className="hover:text-sky-400 hover:underline"
                      >
                        {projectLabelMap.get(h.project_id) || h.project_id}
                      </Link>
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <StatusBadge status={h.status} />
                    </td>
                    <td className="px-4 py-2.5 text-slate-400">{h.note || '—'}</td>
                    <td className="px-4 py-2.5 whitespace-nowrap space-x-2.5">
                      <Link
                        to={`/tasks?task=${encodeURIComponent(h.task_id)}`}
                        className="text-sky-400 hover:underline"
                      >
                        View Task
                      </Link>
                      <Link
                        to={`/timeline?task=${encodeURIComponent(h.task_id)}`}
                        className="text-slate-400 hover:text-sky-400 hover:underline"
                      >
                        Timeline
                      </Link>
                    </td>
                    <td className="px-4 py-2.5 font-mono tabular-nums text-slate-500 text-right whitespace-nowrap">
                      {formatDateTime(h.resolved_at)}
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
