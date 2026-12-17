import React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { API_PATHS, apiRequest } from '../services/api';
import { setApiBaseUrl, useApiBaseUrl } from '../lib/api-config';
import { AGENT_LIST, toList } from '../lib/backend-data';
import { ErrorBanner } from '../components/SharedUi';
import { IconArrowRight, IconCpu, IconDatabase, IconFolder, IconPlay, IconShieldCheck } from '../components/Icons';

const AGENT_RESPONSIBILITIES: Record<string, string> = {
  planner: 'Breaks your goal into clear steps and flags sensitive actions for review.',
  researcher: 'Finds relevant project notes, conventions, and lessons from past tasks.',
  architect: 'Designs a clean structure and file layout for your project workspace.',
  developer: 'Creates source code, tests, and documentation tailored to your request.',
  tester: 'Checks behavior, edge cases, and regressions before wrapping up.',
  debugger: 'Identifies the cause of any test or runtime error and applies targeted fixes.',
  reviewer: 'Verifies quality, safety, and completeness across all generated files.',
  memory: 'Saves key takeaways and outcomes so future tasks build on past work.',
};

const LIFECYCLE_STEPS = [
  { step: '01', title: 'Plan & Research', detail: 'Structures your goal and pulls in helpful notes from your saved project memory.' },
  { step: '02', title: 'Design & Build', detail: 'Outlines the workspace layout and generates code, tests, and documentation.' },
  { step: '03', title: 'Test & Fix', detail: 'Validates every deliverable and automatically resolves errors if any check fails.' },
  { step: '04', title: 'Review & Remember', detail: 'Performs final quality checks and saves useful insights for your next task.' },
];

const CAPABILITIES = [
  {
    title: 'Autonomous & Custom Runs',
    description: 'Run the full 8-agent workflow automatically or choose specific agents for focused tasks.',
    icon: IconCpu,
    to: '/tasks',
  },
  {
    title: 'Project Workspaces',
    description: 'Keep each project organized with editable files, ZIP downloads, and recoverable Trash.',
    icon: IconFolder,
    to: '/projects',
  },
  {
    title: 'Approval Safeguards',
    description: 'Sensitive or destructive actions pause so you can review and approve before continuing.',
    icon: IconShieldCheck,
    to: '/approvals',
  },
  {
    title: 'Persistent Project Memory',
    description: 'Relevant guidelines and past outcomes carry forward automatically across tasks.',
    icon: IconDatabase,
    to: '/memory',
  },
];

export function OverviewPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const apiBaseUrl = useApiBaseUrl();

  const healthQuery = useQuery({
    queryKey: ['health'],
    queryFn: () => apiRequest<Record<string, unknown>>(API_PATHS.health),
  });

  const projectsQuery = useQuery({
    queryKey: ['projects'],
    queryFn: () => apiRequest<Array<{ project_id: string }>>(API_PATHS.projects),
  });

  const tasksQuery = useQuery({
    queryKey: ['tasks'],
    queryFn: () => apiRequest<Array<{ task_id: string; status: string }>>(API_PATHS.tasks),
  });

  const approvalsQuery = useQuery({
    queryKey: ['approvals'],
    queryFn: () => apiRequest<{ pending?: unknown[] }>(API_PATHS.approvals),
  });

  const projects = toList(projectsQuery.data);
  const tasks = toList<{ task_id: string; status: string }>(tasksQuery.data);
  const activeTaskCount = tasks.filter((t) => !['completed', 'failed', 'cancelled'].includes(t.status)).length;
  const pendingApprovalCount = toList(approvalsQuery.data, 'pending').length;
  const ragDocCount = typeof healthQuery.data?.rag_documents === 'number' ? healthQuery.data.rag_documents : null;

  const hasBackendError =
    projectsQuery.isError || (healthQuery.isError && tasksQuery.isError);
  const firstError = projectsQuery.error || healthQuery.error || tasksQuery.error;
  const errorDetail =
    firstError instanceof Error ? firstError.message : 'Unable to reach workspace backend';

  return (
    <div className="space-y-8 max-w-6xl">
      {/* Product Introduction Hero */}
      <section className="rounded-lg border border-slate-800/90 bg-[#0F1623] p-6 sm:p-8">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-3 max-w-2xl">
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-50">
              Build and refine software with coordinated AI agents
            </h1>
            <p className="text-sm text-slate-300 leading-relaxed">
              Describe what you want to create and let eight specialized agents plan, design, write,
              test, fix, and review deliverables directly inside your project workspace.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => navigate('/tasks')}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-xs transition-colors"
              >
                <IconPlay className="w-3.5 h-3.5" />
                Launch a Task
              </button>
              <button
                type="button"
                onClick={() => navigate('/projects')}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md border border-slate-700 bg-slate-800/70 hover:bg-slate-800 text-slate-100 font-medium text-xs transition-colors"
              >
                Browse Workspaces
                <IconArrowRight className="w-3.5 h-3.5 text-slate-400" />
              </button>
            </div>
          </div>

          {/* Live Summary Counts (clickable links to respective workspaces) */}
          {!hasBackendError && (projectsQuery.isSuccess || tasksQuery.isSuccess || healthQuery.isSuccess) ? (
            <div className="grid grid-cols-3 gap-3 lg:w-80 shrink-0">
              <button
                type="button"
                onClick={() => navigate('/projects')}
                className="text-left rounded-md border border-slate-800 bg-[#0B101B] hover:border-slate-700 p-3.5 transition-colors"
              >
                <span className="text-[11px] text-slate-400 block">Workspaces</span>
                <span className="mt-1 block text-xl font-bold font-mono tabular-nums text-slate-100">
                  {projectsQuery.isSuccess ? projects.length : '—'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => navigate('/tasks')}
                className="text-left rounded-md border border-slate-800 bg-[#0B101B] hover:border-slate-700 p-3.5 transition-colors"
              >
                <span className="text-[11px] text-slate-400 block">Tasks</span>
                <span className="mt-1 block text-xl font-bold font-mono tabular-nums text-sky-400">
                  {tasksQuery.isSuccess ? tasks.length : '—'}
                </span>
                {tasksQuery.isSuccess && activeTaskCount > 0 ? (
                  <span className="text-[10px] font-mono text-amber-300">{activeTaskCount} active</span>
                ) : null}
              </button>
              <button
                type="button"
                onClick={() => navigate('/memory')}
                className="text-left rounded-md border border-slate-800 bg-[#0B101B] hover:border-slate-700 p-3.5 transition-colors"
              >
                <span className="text-[11px] text-slate-400 block">Saved Notes</span>
                <span className="mt-1 block text-xl font-bold font-mono tabular-nums text-violet-300">
                  {ragDocCount ?? '—'}
                </span>
              </button>
            </div>
          ) : null}
        </div>
      </section>

      {pendingApprovalCount > 0 ? (
        <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-amber-100">
            <span className="font-semibold">{pendingApprovalCount} task{pendingApprovalCount > 1 ? 's' : ''} awaiting your approval.</span>{' '}
            <span className="text-amber-200/80">Review sensitive operations before execution resumes.</span>
          </div>
          <button
            type="button"
            onClick={() => navigate('/approvals')}
            className="px-3 py-1.5 rounded bg-amber-400 hover:bg-amber-300 text-slate-950 font-semibold text-xs whitespace-nowrap"
          >
            Review Approvals
          </button>
        </div>
      ) : null}

      {hasBackendError ? (
        <ErrorBanner
          title="Backend workspace service unreachable"
          message={`Could not load workspace summary counts from ${apiBaseUrl || 'same-origin (/api/v1)'} (${errorDetail}). Verify your connection in Settings or retry.`}
          secondaryAction={
            apiBaseUrl ? (
              <button
                type="button"
                onClick={() => {
                  setApiBaseUrl('');
                  void queryClient.invalidateQueries();
                }}
                className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 border border-slate-600 text-xs font-medium text-slate-100 whitespace-nowrap"
              >
                Use Same-Origin
              </button>
            ) : undefined
          }
          onRetry={() => {
            void healthQuery.refetch();
            void projectsQuery.refetch();
            void tasksQuery.refetch();
          }}
        />
      ) : null}

      {/* Core Capabilities */}
      <section className="space-y-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-100">Core Capabilities</h2>
          <p className="text-xs text-slate-400">Built for transparent, recoverable multi-agent software delivery.</p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
          {CAPABILITIES.map((cap) => {
            const Icon = cap.icon;
            return (
              <button
                key={cap.title}
                type="button"
                onClick={() => navigate(cap.to)}
                className="text-left rounded-lg border border-slate-800/90 bg-[#0F1623] hover:border-slate-700 p-4 space-y-2 transition-colors"
              >
                <Icon className="w-4 h-4 text-sky-400" />
                <h3 className="text-sm font-semibold text-slate-100">{cap.title}</h3>
                <p className="text-xs text-slate-400 leading-relaxed">{cap.description}</p>
              </button>
            );
          })}
        </div>
      </section>

      {/* 8 Specialized Agents */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">Eight Specialized Agents</h2>
            <p className="text-xs text-slate-400">Select any agent to inspect its live activity and recent outputs.</p>
          </div>
          <button
            type="button"
            onClick={() => navigate('/agents')}
            className="text-xs text-sky-400 hover:text-sky-300 font-medium whitespace-nowrap"
          >
            Open Agents View
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
          {AGENT_LIST.map((agent) => (
            <button
              key={agent.id}
              type="button"
              onClick={() => navigate(`/agents?agent=${encodeURIComponent(agent.id)}`)}
              className="text-left rounded-lg border border-slate-800/90 bg-[#0F1623] hover:border-slate-700 p-4 space-y-2 transition-colors"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-xs font-semibold tabular-nums" style={{ color: agent.color }}>
                  {String(agent.order).padStart(2, '0')}.
                </span>
                <span className="text-[11px] font-mono text-slate-500">{agent.role}</span>
              </div>
              <h3 className="text-sm font-semibold text-slate-100">{agent.name}</h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                {AGENT_RESPONSIBILITIES[agent.id]}
              </p>
            </button>
          ))}
        </div>
      </section>

      {/* How Tasks Flow */}
      <section className="rounded-lg border border-slate-800/90 bg-[#0F1623] p-5 space-y-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-100">How Tasks Progress</h2>
          <p className="text-xs text-slate-400">From your initial goal to tested and reviewed workspace files.</p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {LIFECYCLE_STEPS.map((item) => (
            <div key={item.step} className="rounded-md border border-slate-800 bg-[#0B101B] p-3.5 space-y-1.5">
              <span className="text-[11px] font-mono text-sky-400">Stage {item.step}</span>
              <h3 className="text-xs font-semibold text-slate-100">{item.title}</h3>
              <p className="text-xs text-slate-400 leading-relaxed">{item.detail}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
