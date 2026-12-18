import React, { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { API_PATHS, apiRequest } from '../services/api';
import { formatDateTime, toList } from '../lib/backend-data';
import { AgentTag, EmptyState, ErrorBanner, StatusBadge } from '../components/SharedUi';
import { IconRotateCcw } from '../components/Icons';

interface TimelineItem {
  id: string;
  task_id: string | null;
  project_id: string | null;
  type: string;
  from_agent?: string | null;
  to_agent?: string | null;
  agent: string;
  title: string;
  detail: string;
  timestamp: number;
}

export function TimelinePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const projectFilter = searchParams.get('project') || 'all';
  const taskFilter = searchParams.get('task') || 'all';
  const agentFilter = searchParams.get('agent') || 'all';
  const typeFilter = searchParams.get('type') || 'all';
  const order: 'desc' | 'asc' = searchParams.get('order') === 'asc' ? 'asc' : 'desc';

  const updateFilter = (key: string, value: string) => {
    const next = new URLSearchParams(searchParams);
    if (!value || value === 'all' || (key === 'order' && value === 'desc')) {
      next.delete(key);
    } else {
      next.set(key, value);
    }
    setSearchParams(next);
  };

  const projectsQuery = useQuery({
    queryKey: ['projects'],
    queryFn: () => apiRequest<Array<{ project_id: string; label: string }>>(API_PATHS.projects),
  });

  const tasksQuery = useQuery({
    queryKey: ['tasks'],
    queryFn: () => apiRequest<Array<{ task_id: string; original_task: string; project_id: string }>>(API_PATHS.tasks),
  });

  const timelineQuery = useQuery({
    queryKey: ['timeline', projectFilter, taskFilter, agentFilter, typeFilter, order],
    queryFn: () => {
      const params = new URLSearchParams({
        project_id: projectFilter,
        task_id: taskFilter,
        agent: agentFilter,
        type: typeFilter,
        order,
      });
      return apiRequest<{ events: TimelineItem[] }>(`${API_PATHS.timeline}?${params.toString()}`);
    },
    refetchInterval: 2500,
  });

  const projects = toList<{ project_id: string; label: string }>(projectsQuery.data);
  const projectLabelMap = useMemo(
    () => new Map(projects.map((p) => [p.project_id, p.label])),
    [projects]
  );
  const tasksList = toList<{ task_id: string; original_task: string; project_id: string }>(tasksQuery.data);
  const events = toList<TimelineItem>(timelineQuery.data, 'events');

  return (
    <div className="space-y-5">
      <section className="rounded-lg border border-slate-800/90 bg-[#0F1623] p-4 flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Project</label>
            <select
              value={projectFilter}
              onChange={(e) => updateFilter('project', e.target.value)}
              className="rounded bg-[#090D16] border border-slate-800 px-2.5 py-1.5 text-xs text-slate-100"
            >
              <option value="all">All Projects</option>
              {projects.map((p) => (
                <option key={p.project_id} value={p.project_id}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Task</label>
            <select
              value={taskFilter}
              onChange={(e) => updateFilter('task', e.target.value)}
              className="rounded bg-[#090D16] border border-slate-800 px-2.5 py-1.5 text-xs text-slate-100 max-w-[220px]"
            >
              <option value="all">All Tasks</option>
              {tasksList.map((t) => (
                <option key={t.task_id} value={t.task_id}>
                  {t.original_task.length > 48 ? `${t.original_task.slice(0, 48)}…` : t.original_task}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Agent</label>
            <select
              value={agentFilter}
              onChange={(e) => updateFilter('agent', e.target.value)}
              className="rounded bg-[#090D16] border border-slate-800 px-2.5 py-1.5 text-xs text-slate-100"
            >
              <option value="all">All Agents</option>
              <option value="planner">Planner</option>
              <option value="researcher">Researcher</option>
              <option value="architect">Architect</option>
              <option value="developer">Developer</option>
              <option value="tester">Tester</option>
              <option value="debugger">Debugger</option>
              <option value="reviewer">Reviewer</option>
              <option value="memory">Memory</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Event Type</label>
            <select
              value={typeFilter}
              onChange={(e) => updateFilter('type', e.target.value)}
              className="rounded bg-[#090D16] border border-slate-800 px-2.5 py-1.5 text-xs text-slate-100"
            >
              <option value="all">All Events</option>
              <option value="task_submitted">Task Submitted</option>
              <option value="agent_switch">Agent Switches</option>
              <option value="file_generated">Files Generated</option>
              <option value="approval_required">Approval Gates</option>
              <option value="approval">Approval Decisions</option>
              <option value="diagnosis">Issue Fixes</option>
              <option value="error">Errors</option>
              <option value="task_completed">Completions</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Order</label>
            <select
              value={order}
              onChange={(e) => updateFilter('order', e.target.value === 'asc' ? 'asc' : 'desc')}
              className="rounded bg-[#090D16] border border-slate-800 px-2.5 py-1.5 text-xs text-slate-100"
            >
              <option value="desc">Newest First</option>
              <option value="asc">Oldest First</option>
            </select>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <span className="text-xs font-mono tabular-nums text-slate-400">{events.length} events</span>
          <button
            type="button"
            onClick={() => void timelineQuery.refetch()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-700 bg-slate-800/70 hover:bg-slate-800 text-xs text-slate-200"
          >
            <IconRotateCcw className={`w-3.5 h-3.5 ${timelineQuery.isFetching ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </section>

      {timelineQuery.isError ? (
        <ErrorBanner
          title="Failed to load execution timeline"
          message={timelineQuery.error instanceof Error ? timelineQuery.error.message : 'Unable to reach timeline API'}
          onRetry={() => void timelineQuery.refetch()}
        />
      ) : null}

      <section className="rounded-lg border border-slate-800/90 bg-[#0F1623] p-5">
        {timelineQuery.isLoading ? (
          <div className="space-y-2">
            <div className="h-12 rounded bg-slate-800/40 animate-pulse" />
            <div className="h-12 rounded bg-slate-800/40 animate-pulse" />
            <div className="h-12 rounded bg-slate-800/40 animate-pulse" />
          </div>
        ) : events.length === 0 ? (
          <EmptyState
            title={
              projectFilter === 'all' &&
              taskFilter === 'all' &&
              agentFilter === 'all' &&
              typeFilter === 'all'
                ? 'No recent activity.'
                : 'No timeline events match filters'
            }
            description={
              projectFilter === 'all' &&
              taskFilter === 'all' &&
              agentFilter === 'all' &&
              typeFilter === 'all'
                ? 'Submit a task or create a project to record real execution events.'
                : 'Adjust filters or run a task to populate chronological agent execution events.'
            }
          />
        ) : (
          <div className="divide-y divide-slate-800/80">
            {events.map((evt) => (
              <div key={evt.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link to={`/agents?agent=${encodeURIComponent(evt.agent)}`}>
                      <AgentTag agentId={evt.agent} />
                    </Link>
                    <StatusBadge status={evt.type} />
                    {evt.project_id ? (
                      <Link
                        to={`/projects?project=${encodeURIComponent(evt.project_id)}`}
                        className="text-[11px] text-slate-300 hover:text-sky-400 hover:underline"
                      >
                        {projectLabelMap.get(evt.project_id) || evt.project_id}
                      </Link>
                    ) : null}
                    {evt.task_id ? (
                      <Link
                        to={`/tasks?task=${encodeURIComponent(evt.task_id)}`}
                        className="text-[11px] text-sky-400 hover:underline"
                      >
                        View Task
                      </Link>
                    ) : null}
                  </div>
                  <p className="text-xs font-semibold text-slate-100">{evt.title}</p>
                  <p className="text-xs text-slate-400">{evt.detail}</p>
                </div>
                <span className="text-[11px] font-mono tabular-nums text-slate-500 shrink-0">
                  {formatDateTime(evt.timestamp)}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
