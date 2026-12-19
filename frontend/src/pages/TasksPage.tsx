import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  API_PATHS,
  ArchitecturePreview,
  ProjectArchitectureResponse,
  apiRequest,
  streamTaskEvents,
} from '../services/api';
import { AGENT_LIST, formatDateTime, formatTimestamp, toList } from '../lib/backend-data';
import { AgentPipelineBar, PipelineAgentState } from '../components/AgentPipelineBar';
import { ArchitecturePanel } from '../components/ArchitecturePanel';
import { AgentTag, EmptyState, ErrorBanner, StatusBadge } from '../components/SharedUi';
import { IconCheck, IconPlay, IconRotateCcw, IconX } from '../components/Icons';

interface Subtask {
  id: string;
  title: string;
  agent: string;
  status: string;
}

interface TaskDetail {
  task_id: string;
  project_id: string;
  original_task: string;
  execution_mode?: 'autonomous' | 'manual';
  selected_agents?: string[];
  status: string;
  active_agent?: string;
  current_subtask?: string;
  approval_id?: string | null;
  requires_approval?: boolean;
  simulate_failure?: boolean;
  clarification_questions?: string[];
  architecture_preview?: ArchitecturePreview | null;
  architecture_review?: {
    passed: boolean;
    score: number;
    checks: Array<{ name: string; passed: boolean; detail: string }>;
    findings?: string[];
  } | null;
  subtasks?: Subtask[];
  agent_activity?: Array<{ agent: string; status: string; output: string; confidence?: number; timestamp?: number }>;
  generated_files?: string[];
  file_changes?: Array<{ path: string; action: 'created' | 'modified' | string }>;
  verification_logs?: Array<{ step?: string; command?: string; status?: string; output?: string }>;
  build_stage?: string;
  stack_type?: string | null;
  retrieved_docs?: string[];
  retrieved_doc_details?: Array<{
    id: string;
    document_type: string;
    agent_name: string;
    score: number;
    snippet: string;
  }>;
  diagnosis?: {
    root_cause: string;
    evidence: string;
    proposed_correction: string;
    confidence: number;
    retry_count: number;
  } | null;
  lifecycle_stage?: string;
  progress_label?: string;
  preview_url?: string | null;
  preview_version?: number | null;
  explanation?: string | null;
  intent_analysis?: {
    primaryIntent?: string;
    intentType?: string;
    targetFeature?: string;
    classificationSource?: string;
  } | null;
  result?: string | null;
  error?: string | null;
  created_at?: number;
  updated_at?: number;
}

interface ProjectOption {
  project_id: string;
  label: string;
}

export function TasksPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();

  const [projectId, setProjectId] = useState(() => searchParams.get('project') || '');
  const [goal, setGoal] = useState('');
  const [executionMode, setExecutionMode] = useState<'autonomous' | 'manual'>(() =>
    searchParams.get('mode') === 'manual' ? 'manual' : 'autonomous'
  );
  const [manualAgents, setManualAgents] = useState<string[]>(() => {
    const paramAgents = searchParams.get('agents');
    if (paramAgents) {
      const valid = paramAgents
        .split(',')
        .map((a) => a.trim().toLowerCase())
        .filter((a) => AGENT_LIST.some((m) => m.id === a));
      if (valid.length > 0) return valid;
    }
    return ['planner', 'researcher', 'architect', 'developer', 'tester', 'debugger', 'reviewer', 'memory'];
  });
  const [requireApproval, setRequireApproval] = useState(false);
  const [modifyFeedback, setModifyFeedback] = useState('');
  const [modifyNotice, setModifyNotice] = useState<string | null>(null);
  const [submitNotice, setSubmitNotice] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(
    () => searchParams.get('task') || (typeof window !== 'undefined' ? window.localStorage.getItem('vw_selected_task_id') : null)
  );
  const [statusFilter, setStatusFilter] = useState('all');
  const [historyProjectFilter, setHistoryProjectFilter] = useState('all');
  const [showVerificationLogs, setShowVerificationLogs] = useState(false);
  const [showPostCompletionArch, setShowPostCompletionArch] = useState(true);
  const archSectionRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const paramTask = searchParams.get('task');
    if (paramTask && paramTask !== selectedTaskId) {
      setSelectedTaskId(paramTask);
    }
    const paramProject = searchParams.get('project');
    if (paramProject && paramProject !== projectId) {
      setProjectId(paramProject);
    }
    const paramMode = searchParams.get('mode');
    if (paramMode === 'manual' || paramMode === 'autonomous') {
      setExecutionMode(paramMode);
    }
    const paramAgents = searchParams.get('agents');
    if (paramAgents) {
      const valid = paramAgents
        .split(',')
        .map((a) => a.trim().toLowerCase())
        .filter((a) => AGENT_LIST.some((m) => m.id === a));
      if (valid.length > 0) setManualAgents(valid);
    }
  }, [searchParams]);

  const projectsQuery = useQuery({
    queryKey: ['projects'],
    queryFn: () => apiRequest<ProjectOption[]>(API_PATHS.projects),
  });

  const projectsList = toList<ProjectOption>(projectsQuery.data);
  const projectLabelMap = useMemo(
    () => new Map(projectsList.map((p) => [p.project_id, p.label])),
    [projectsList]
  );

  useEffect(() => {
    if (projectsList.length > 0 && (!projectId || !projectsList.some((p) => p.project_id === projectId))) {
      setProjectId(projectsList[0].project_id);
    }
  }, [projectsList, projectId]);

  const tasksQuery = useQuery({
    queryKey: ['tasks'],
    queryFn: () => apiRequest<TaskDetail[]>(API_PATHS.tasks),
    refetchInterval: 1500,
  });

  const agentsQuery = useQuery({
    queryKey: ['agents'],
    queryFn: () =>
      apiRequest<{
        active_agent: string | null;
        agents: PipelineAgentState[];
        handoffs: Array<{ from_agent: string | null; to_agent: string; reason: string }>;
      }>(API_PATHS.agents),
    refetchInterval: 1500,
  });

  const tasks = toList<TaskDetail>(tasksQuery.data);
  const activeSelectionId = selectedTaskId || tasks[0]?.task_id || null;

  const taskDetailQuery = useQuery({
    queryKey: ['task', activeSelectionId],
    queryFn: () => apiRequest<TaskDetail>(API_PATHS.taskById(activeSelectionId!)),
    enabled: Boolean(activeSelectionId),
    refetchInterval: 1200,
  });

  useEffect(() => {
    setShowPostCompletionArch(true);
    if (!selectedTaskId || typeof window === 'undefined') return;
    window.localStorage.setItem('vw_selected_task_id', selectedTaskId);
  }, [selectedTaskId]);

  useEffect(() => {
    if (!activeSelectionId) return;
    return streamTaskEvents(activeSelectionId, (evt) => {
      void queryClient.invalidateQueries({ queryKey: ['task', activeSelectionId] });
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
      void queryClient.invalidateQueries({ queryKey: ['agents'] });
      if (
        evt.type === 'file_generated' ||
        evt.type === 'preview_updated' ||
        evt.status === 'completed' ||
        evt.type === 'approval_required' ||
        evt.type === 'approval'
      ) {
        const targetProjId = typeof evt.project_id === 'string' ? evt.project_id : undefined;
        if (targetProjId) {
          void queryClient.invalidateQueries({ queryKey: ['project-files', targetProjId] });
          void queryClient.invalidateQueries({ queryKey: ['project-folders', targetProjId] });
          void queryClient.invalidateQueries({ queryKey: ['project-preview-status', targetProjId] });
          void queryClient.invalidateQueries({ queryKey: ['project-preview-logs', targetProjId] });
        } else {
          void queryClient.invalidateQueries({ queryKey: ['project-files'] });
          void queryClient.invalidateQueries({ queryKey: ['project-folders'] });
          void queryClient.invalidateQueries({ queryKey: ['project-preview-status'] });
          void queryClient.invalidateQueries({ queryKey: ['project-preview-logs'] });
        }
        void queryClient.invalidateQueries({ queryKey: ['projects'] });
        void queryClient.invalidateQueries({ queryKey: ['approvals'] });
      }
    });
  }, [activeSelectionId, queryClient]);

  const createMutation = useMutation({
    mutationFn: (payload: {
      project_id: string;
      original_task: string;
      execution_mode: 'autonomous' | 'manual';
      selected_agents?: string[];
      require_approval: boolean;
      simulate_failure: boolean;
    }) =>
      apiRequest<{ task_id: string; message?: string; execution_mode?: string }>(API_PATHS.tasks, {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    onSuccess: (created) => {
      setGoal('');
      setFormError(null);
      setSubmitNotice(created.message || 'Task started. Track progress below.');
      setSelectedTaskId(created.task_id);
      if (typeof window !== 'undefined') {
        window.localStorage.setItem('vw_selected_task_id', created.task_id);
      }
      setSearchParams({ task: created.task_id });
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
      void queryClient.invalidateQueries({ queryKey: ['agents'] });
    },
    onError: (err) => {
      setSubmitNotice(null);
      setFormError(err instanceof Error ? err.message : 'Failed to submit task');
    },
  });

  const approveMutation = useMutation({
    mutationFn: ({ taskId, approvalId }: { taskId: string; approvalId?: string | null }) =>
      apiRequest(API_PATHS.approvalsApprove, {
        method: 'POST',
        body: JSON.stringify({ task_id: taskId, approval_id: approvalId }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
      void queryClient.invalidateQueries({ queryKey: ['task', activeSelectionId] });
      void queryClient.invalidateQueries({ queryKey: ['approvals'] });
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
      void queryClient.invalidateQueries({ queryKey: ['project-files'] });
      void queryClient.invalidateQueries({ queryKey: ['project-folders'] });
    },
  });

  const rejectMutation = useMutation({
    mutationFn: ({ taskId, approvalId }: { taskId: string; approvalId?: string | null }) =>
      apiRequest(API_PATHS.approvalsReject, {
        method: 'POST',
        body: JSON.stringify({ task_id: taskId, approval_id: approvalId, reason: 'Rejected from Tasks view' }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
      void queryClient.invalidateQueries({ queryKey: ['task', activeSelectionId] });
      void queryClient.invalidateQueries({ queryKey: ['approvals'] });
    },
  });

  const modifyMutation = useMutation({
    mutationFn: ({ taskId, approvalId, feedback }: { taskId: string; approvalId?: string | null; feedback: string }) =>
      apiRequest(API_PATHS.approvalsModify, {
        method: 'POST',
        body: JSON.stringify({ task_id: taskId, approval_id: approvalId, feedback }),
      }),
    onSuccess: () => {
      setModifyFeedback('');
      setModifyNotice('Updated architecture documents in place per your feedback.');
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
      void queryClient.invalidateQueries({ queryKey: ['task', activeSelectionId] });
      void queryClient.invalidateQueries({ queryKey: ['approvals'] });
      void queryClient.invalidateQueries({ queryKey: ['project-files'] });
      void queryClient.invalidateQueries({ queryKey: ['project-folders'] });
    },
    onError: (err) => {
      setModifyNotice(err instanceof Error ? err.message : 'Failed to apply modifications');
    },
  });

  const cancelMutation = useMutation({
    mutationFn: (taskId: string) => apiRequest(API_PATHS.taskCancel(taskId), { method: 'POST' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
      void queryClient.invalidateQueries({ queryKey: ['task', activeSelectionId] });
    },
  });

  const retryMutation = useMutation({
    mutationFn: (taskId: string) => apiRequest(API_PATHS.taskRetry(taskId), { method: 'POST' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
      void queryClient.invalidateQueries({ queryKey: ['task', activeSelectionId] });
      void queryClient.invalidateQueries({ queryKey: ['agents'] });
    },
  });

  const syncArchitectureMutation = useMutation({
    mutationFn: ({ targetProjectId, taskGoal }: { targetProjectId: string; taskGoal?: string }) =>
      apiRequest<ProjectArchitectureResponse>(API_PATHS.projectArchitecture(targetProjectId), {
        method: 'POST',
        body: JSON.stringify({ goal: taskGoal || '' }),
      }),
    onSuccess: (_data, vars) => {
      void queryClient.invalidateQueries({ queryKey: ['task', activeSelectionId] });
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
      void queryClient.invalidateQueries({ queryKey: ['project-files', vars.targetProjectId] });
      void queryClient.invalidateQueries({ queryKey: ['project-folders', vars.targetProjectId] });
      void queryClient.invalidateQueries({ queryKey: ['project-architecture', vars.targetProjectId] });
    },
  });

  const toggleManualAgent = (agentId: string) => {
    setManualAgents((prev) =>
      prev.includes(agentId) ? prev.filter((id) => id !== agentId) : [...prev, agentId]
    );
  };

  const filteredTasks = useMemo(() => {
    return tasks.filter((t) => {
      if (historyProjectFilter !== 'all' && t.project_id !== historyProjectFilter) return false;
      if (statusFilter === 'all') return true;
      if (statusFilter === 'running') {
        return !['completed', 'failed', 'cancelled', 'awaiting_approval'].includes(t.status);
      }
      return t.status === statusFilter;
    });
  }, [tasks, statusFilter, historyProjectFilter]);

  const currentTask = taskDetailQuery.data || tasks.find((t) => t.task_id === activeSelectionId) || null;
  const isCurrentRunning =
    currentTask && !['completed', 'failed', 'cancelled', 'awaiting_approval'].includes(currentTask.status);

  const completedAgents = useMemo(() => {
    return (currentTask?.agent_activity || [])
      .filter((a) => a.status === 'completed')
      .map((a) => a.agent);
  }, [currentTask]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSubmitNotice(null);

    if (!projectId) {
      setFormError('Create or select a target project workspace first.');
      return;
    }
    if (!goal.trim()) {
      setFormError('Enter a natural-language task objective.');
      return;
    }
    if (executionMode === 'manual' && manualAgents.length === 0) {
      setFormError('Select at least one agent when running in Manual mode.');
      return;
    }

    createMutation.mutate({
      project_id: projectId,
      original_task: goal.trim(),
      execution_mode: executionMode,
      ...(executionMode === 'manual' ? { selected_agents: manualAgents } : {}),
      require_approval: requireApproval,
      simulate_failure: false,
    });
  };

  return (
    <div className="space-y-6">
      {/* Task Submission Form */}
      <section className="rounded-lg border border-slate-800/90 bg-[#0F1623] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">Submit Multi-Agent Task</h2>
            <p className="text-xs text-slate-400">
              Choose Autonomous orchestration or Manual agent selection inside your target project workspace.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              void tasksQuery.refetch();
              void projectsQuery.refetch();
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-700 bg-slate-800/70 hover:bg-slate-800 text-xs text-slate-200"
          >
            <IconRotateCcw className={`w-3.5 h-3.5 ${tasksQuery.isFetching ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Workspace Project</label>
              <select
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                className="w-full sm:max-w-md rounded-md bg-[#090D16] border border-slate-800 px-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-sky-500"
              >
                {projectsList.length === 0 ? (
                  <option value="">No active projects</option>
                ) : (
                  projectsList.map((p) => (
                    <option key={p.project_id} value={p.project_id}>
                      {p.label}
                    </option>
                  ))
                )}
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Task Objective</label>
              <textarea
                rows={4}
                value={goal}
                onChange={(e) => setGoal(e.target.value)}
                placeholder="e.g. Build a REST API with validation and unit tests"
                className="w-full rounded-md bg-[#090D16] border border-slate-800 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 leading-relaxed resize-y focus:outline-none focus:border-sky-500"
              />
            </div>
          </div>

          {/* Agent Execution Mode Selection */}
          <div className="rounded-md border border-slate-800 bg-[#0B101B] p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-200">Agent Selection Mode</span>
              <div className="inline-flex rounded-md border border-slate-800 bg-[#090D16] p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setExecutionMode('autonomous')}
                  className={`px-3 py-1 rounded transition-colors ${
                    executionMode === 'autonomous'
                      ? 'bg-sky-500 text-slate-950 font-semibold'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Autonomous
                </button>
                <button
                  type="button"
                  onClick={() => setExecutionMode('manual')}
                  className={`px-3 py-1 rounded transition-colors ${
                    executionMode === 'manual'
                      ? 'bg-sky-500 text-slate-950 font-semibold'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Manual
                </button>
              </div>
            </div>

            {executionMode === 'autonomous' ? (
              <p className="text-xs text-slate-400">
                Autonomous mode selects and coordinates Planner, Researcher, Architect, Developer, Tester, Debugger, Reviewer, and Memory automatically—running diagnostics on every build and self-repairing verification failures.
              </p>
            ) : (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span>Select agents to execute ({manualAgents.length} selected):</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setManualAgents(AGENT_LIST.map((a) => a.id))}
                      className="text-sky-400 hover:underline"
                    >
                      All
                    </button>
                    <button
                      type="button"
                      onClick={() => setManualAgents([])}
                      className="text-slate-400 hover:text-slate-200"
                    >
                      Clear
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {AGENT_LIST.map((agent) => {
                    const checked = manualAgents.includes(agent.id);
                    return (
                      <label
                        key={agent.id}
                        className={`flex items-center gap-2 rounded border px-2.5 py-2 text-xs cursor-pointer transition-colors ${
                          checked
                            ? 'bg-slate-800/80 border-sky-500/60 text-slate-100'
                            : 'bg-[#090D16] border-slate-800 text-slate-400 hover:border-slate-700'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleManualAgent(agent.id)}
                          className="rounded border-slate-700 bg-[#090D16] text-sky-500 focus:ring-0"
                        />
                        <span className="truncate font-medium">{agent.name}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={requireApproval}
                onChange={(e) => setRequireApproval(e.target.checked)}
                className="rounded border-slate-700 bg-[#090D16] text-sky-500 focus:ring-0"
              />
              <span>Require approval before applying changes</span>
            </label>

            <button
              type="submit"
              disabled={createMutation.isPending || projectsList.length === 0}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 font-semibold text-xs transition-colors"
            >
              <IconPlay className="w-3.5 h-3.5" />
              {createMutation.isPending ? 'Queueing…' : 'Start Execution'}
            </button>
          </div>
        </form>

        {formError ? <p className="text-xs text-rose-400">{formError}</p> : null}
        {submitNotice ? (
          <div className="rounded-md border border-sky-500/35 bg-sky-500/10 px-3.5 py-2 text-xs text-sky-200">
            {submitNotice}
          </div>
        ) : null}
      </section>

      {tasksQuery.isError ? (
        <ErrorBanner
          title="Failed to load tasks"
          message={tasksQuery.error instanceof Error ? tasksQuery.error.message : 'Unable to reach tasks API'}
          onRetry={() => void tasksQuery.refetch()}
        />
      ) : null}

      {/* Active Task Live Monitor */}
      {currentTask ? (
        <div className="space-y-4">
          <AgentPipelineBar
            activeAgentId={
              !['completed', 'failed', 'cancelled'].includes(currentTask.status)
                ? currentTask.active_agent || null
                : null
            }
            completedAgents={completedAgents}
            selectedAgents={currentTask.selected_agents}
            agentStates={agentsQuery.data?.agents || []}
            lastHandoff={agentsQuery.data?.handoffs?.[0] || null}
            currentSubtask={currentTask.current_subtask}
            onSelectAgent={(agentId) => navigate(`/agents?agent=${encodeURIComponent(agentId)}`)}
          />

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
            {/* Subtasks & Metadata */}
            <section className="xl:col-span-5 rounded-lg border border-slate-800/90 bg-[#0F1623] p-5 space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 space-y-1">
                  <h3 className="text-sm font-semibold text-slate-100">{currentTask.original_task}</h3>
                  {currentTask.progress_label ? (
                    <p className="text-xs text-sky-300 font-medium">{currentTask.progress_label}</p>
                  ) : null}
                </div>
                <div className="flex flex-col items-end gap-1 shrink-0">
                  <StatusBadge status={currentTask.status} />
                  {currentTask.lifecycle_stage ? (
                    <span className="text-[10px] font-mono text-slate-400">
                      {currentTask.lifecycle_stage}
                    </span>
                  ) : null}
                </div>
              </div>

              <dl className="grid grid-cols-2 gap-2 text-xs rounded border border-slate-800 bg-[#0B101B] p-3">
                <div>
                  <dt className="text-[11px] text-slate-500">Project</dt>
                  <dd className="truncate">
                    <Link
                      to={`/projects?project=${encodeURIComponent(currentTask.project_id)}`}
                      className="text-sky-400 hover:underline"
                    >
                      {projectLabelMap.get(currentTask.project_id) || currentTask.project_id}
                    </Link>
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-slate-500">Execution Mode</dt>
                  <dd className="capitalize font-mono text-sky-300">
                    {currentTask.execution_mode || 'autonomous'}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-slate-500">Created</dt>
                  <dd className="font-mono tabular-nums text-slate-300">{formatDateTime(currentTask.created_at)}</dd>
                </div>
                <div>
                  <dt className="text-[11px] text-slate-500">Updated</dt>
                  <dd className="font-mono tabular-nums text-slate-300">{formatDateTime(currentTask.updated_at)}</dd>
                </div>
                {currentTask.intent_analysis?.primaryIntent ? (
                  <div>
                    <dt className="text-[11px] text-slate-500">Detected Intent</dt>
                    <dd className="font-mono text-teal-300 truncate">
                      {currentTask.intent_analysis.primaryIntent}
                      {currentTask.intent_analysis.targetFeature ? ` · ${currentTask.intent_analysis.targetFeature}` : ''}
                    </dd>
                  </div>
                ) : null}
                {currentTask.build_stage ? (
                  <div>
                    <dt className="text-[11px] text-slate-500">Build Stage</dt>
                    <dd className="font-mono text-emerald-300">{currentTask.build_stage}</dd>
                  </div>
                ) : null}
                {currentTask.stack_type ? (
                  <div>
                    <dt className="text-[11px] text-slate-500">Target Stack</dt>
                    <dd className="font-mono text-slate-300">{currentTask.stack_type}</dd>
                  </div>
                ) : null}
              </dl>

              {currentTask.selected_agents && currentTask.selected_agents.length > 0 ? (
                <div className="space-y-1.5">
                  <span className="text-[11px] font-medium text-slate-400 block">Selected Pipeline Agents</span>
                  <div className="flex flex-wrap gap-1.5">
                    {currentTask.selected_agents.map((ag) => (
                      <AgentTag key={ag} agentId={ag} />
                    ))}
                  </div>
                </div>
              ) : null}

              {currentTask.status === 'awaiting_approval' ? (
                <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3.5 space-y-2.5">
                  <p className="text-xs font-medium text-amber-200">
                    Human Approval Required Before Continuing
                  </p>
                  <p className="text-xs text-amber-200/85">
                    {currentTask.current_subtask || `Review gated step for ${projectLabelMap.get(currentTask.project_id) || currentTask.project_id}.`}
                  </p>
                  {currentTask.architecture_preview ? (
                    <div className="rounded border border-slate-800 bg-[#090D16] p-2.5 text-xs space-y-1.5">
                      <div className="font-semibold text-teal-300">
                        {currentTask.architecture_preview.architecture_style}
                      </div>
                      <div className="text-slate-300">
                        <span className="text-slate-500">Stack:</span> {currentTask.architecture_preview.tech_stack.frontend} / {currentTask.architecture_preview.tech_stack.backend}
                      </div>
                      <div className="text-[11px] font-mono text-emerald-300 truncate">
                        Folders: {currentTask.architecture_preview.folder_structure.slice(0, 6).join(', ')}
                      </div>
                    </div>
                  ) : null}
                  {currentTask.architecture_preview ? (
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        value={modifyFeedback}
                        onChange={(e) => setModifyFeedback(e.target.value)}
                        placeholder="Request architecture changes (e.g., use PostgreSQL or add RBAC)…"
                        className="flex-1 rounded bg-[#090D16] border border-slate-800 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500"
                      />
                      <button
                        type="button"
                        disabled={modifyMutation.isPending}
                        onClick={() => {
                          if (!modifyFeedback.trim()) {
                            setModifyNotice('Enter feedback before requesting modifications.');
                            return;
                          }
                          modifyMutation.mutate({
                            taskId: currentTask.task_id,
                            approvalId: currentTask.approval_id,
                            feedback: modifyFeedback.trim(),
                          });
                        }}
                        className="px-2.5 py-1.5 rounded bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-500/40 font-semibold text-xs shrink-0"
                      >
                        Request Modifications
                      </button>
                    </div>
                  ) : null}
                  {modifyNotice ? (
                    <p className="text-[11px] text-amber-200">{modifyNotice}</p>
                  ) : null}
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={approveMutation.isPending}
                      onClick={() =>
                        approveMutation.mutate({
                          taskId: currentTask.task_id,
                          approvalId: currentTask.approval_id,
                        })
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-xs"
                    >
                      <IconCheck className="w-3.5 h-3.5" />
                      Approve & Resume
                    </button>
                    <button
                      type="button"
                      disabled={rejectMutation.isPending}
                      onClick={() =>
                        rejectMutation.mutate({
                          taskId: currentTask.task_id,
                          approvalId: currentTask.approval_id,
                        })
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 border border-rose-500/40 font-semibold text-xs"
                    >
                      <IconX className="w-3.5 h-3.5" />
                      Reject
                    </button>
                    <Link
                      to="/approvals"
                      className="ml-auto text-xs text-amber-300 hover:underline"
                    >
                      Open Approvals
                    </Link>
                  </div>
                </div>
              ) : null}

              <div className="flex items-center gap-2">
                {isCurrentRunning ? (
                  <button
                    type="button"
                    onClick={() => cancelMutation.mutate(currentTask.task_id)}
                    className="px-3 py-1.5 rounded border border-rose-500/30 bg-rose-500/10 text-rose-300 text-xs hover:bg-rose-500/20"
                  >
                    Cancel Execution
                  </button>
                ) : ['failed', 'cancelled'].includes(currentTask.status) ? (
                  <button
                    type="button"
                    disabled={retryMutation.isPending}
                    onClick={() => retryMutation.mutate(currentTask.task_id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-sky-500/40 bg-sky-500/15 text-sky-300 text-xs hover:bg-sky-500/25 disabled:opacity-50"
                  >
                    <IconRotateCcw className="w-3.5 h-3.5" />
                    {retryMutation.isPending ? 'Retrying…' : 'Retry Task'}
                  </button>
                ) : null}
              </div>

              <div className="space-y-2">
                <h4 className="text-xs font-semibold text-slate-300">Execution Steps</h4>
                {(currentTask.subtasks || []).length === 0 ? (
                  <p className="text-xs text-slate-500">Planning steps…</p>
                ) : (
                  <div className="divide-y divide-slate-800/70 rounded border border-slate-800 bg-[#0B101B]">
                    {(currentTask.subtasks || []).map((st) => (
                      <div key={st.id} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0 flex items-center gap-2">
                          <AgentTag agentId={st.agent} />
                          <span className="text-slate-200 truncate">{st.title}</span>
                        </div>
                        <StatusBadge status={st.status} />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>

            {/* Activity Log + Artifacts */}
            <section className="xl:col-span-7 rounded-lg border border-slate-800/90 bg-[#0F1623] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-semibold text-slate-300">
                  Activity Log
                </h4>
                <div className="flex items-center gap-3">
                  <Link
                    to={`/projects?project=${encodeURIComponent(currentTask.project_id)}`}
                    className="text-xs text-slate-400 hover:text-sky-400 hover:underline"
                  >
                    {projectLabelMap.get(currentTask.project_id) || currentTask.project_id}
                  </Link>
                  <Link
                    to={`/timeline?project=${encodeURIComponent(currentTask.project_id)}&task=${encodeURIComponent(currentTask.task_id)}`}
                    className="text-xs text-sky-400 hover:underline"
                  >
                    View Timeline
                  </Link>
                </div>
              </div>

              <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                {(currentTask.agent_activity || []).length === 0 ? (
                  <p className="text-xs text-slate-500">Waiting for initial agent output…</p>
                ) : (
                  (currentTask.agent_activity || []).map((act, idx) => (
                    <div
                      key={`${act.agent}-${idx}`}
                      className="rounded border border-slate-800 bg-[#0B101B] px-3 py-2 flex items-start justify-between gap-3"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <AgentTag agentId={act.agent} />
                          <StatusBadge status={act.status} />
                        </div>
                        <p className="text-xs text-slate-300">{act.output}</p>
                      </div>
                      <span className="text-[11px] font-mono tabular-nums text-slate-500 shrink-0">
                        {formatTimestamp(act.timestamp)}
                      </span>
                    </div>
                  ))
                )}
              </div>

              {currentTask.clarification_questions && currentTask.clarification_questions.length > 0 ? (
                <div className="rounded-md border border-sky-500/30 bg-sky-500/5 p-3 space-y-1">
                  <span className="text-xs font-semibold text-sky-300 block">Clarification Recommended</span>
                  <ul className="list-disc pl-4 space-y-0.5 text-xs text-slate-300">
                    {currentTask.clarification_questions.map((q, i) => (
                      <li key={i}>{q}</li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {currentTask.architecture_review ? (
                <div className="rounded-md border border-teal-500/30 bg-teal-500/5 p-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-teal-300">Architecture Quality Review</span>
                    <span className="text-xs font-mono text-emerald-300">
                      {currentTask.architecture_review.score}% Passed
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 text-[11px] text-slate-300">
                    {currentTask.architecture_review.checks.map((c) => (
                      <div key={c.name} className="truncate">
                        {c.passed ? '✓' : '✗'} {c.name}
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              {currentTask.diagnosis ? (
                <div className="rounded-md border border-rose-500/30 bg-rose-500/5 p-3 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-rose-300">Automatic Issue Fix Applied</span>
                    <div className="flex items-center gap-3">
                      <span className="text-[11px] font-mono tabular-nums text-slate-400">
                        Attempt #{currentTask.diagnosis.retry_count}
                      </span>
                      <Link to="/debugging" className="text-[11px] text-sky-400 hover:underline">
                        Issue Recovery
                      </Link>
                    </div>
                  </div>
                  <p className="text-xs text-slate-300">Cause: {currentTask.diagnosis.root_cause}</p>
                  <p className="text-xs text-emerald-300">Fix: {currentTask.diagnosis.proposed_correction}</p>
                </div>
              ) : null}

              {(currentTask.retrieved_doc_details || []).length > 0 ? (
                <div className="pt-2 border-t border-slate-800/80 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-300">
                      Referenced Knowledge
                    </span>
                    <div className="flex items-center gap-3">
                      <span className="text-[11px] text-slate-400">
                        {currentTask.retrieved_doc_details!.length} notes used
                      </span>
                      <Link
                        to={`/memory?project=${encodeURIComponent(currentTask.project_id)}`}
                        className="text-[11px] text-sky-400 hover:underline"
                      >
                        Open in Memory
                      </Link>
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    {currentTask.retrieved_doc_details!.map((doc) => (
                      <div
                        key={doc.id}
                        className="rounded border border-slate-800/80 bg-[#090D16] px-2.5 py-2 text-xs space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            <AgentTag agentId={doc.agent_name} />
                            <StatusBadge status={doc.document_type} />
                          </div>
                          <span className="text-[11px] text-sky-400 tabular-nums">
                            {Math.round((doc.score || 0) * 100)}% relevant
                          </span>
                        </div>
                        <p className="text-slate-300 line-clamp-2">{doc.snippet}</p>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              {(currentTask.verification_logs || []).length > 0 ? (
                <div className="pt-2 border-t border-slate-800/80 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-300">
                      Verification Checks ({currentTask.verification_logs!.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowVerificationLogs((v) => !v)}
                      className="text-xs text-sky-400 hover:underline"
                    >
                      {showVerificationLogs ? 'Hide Details' : 'Inspect Logs'}
                    </button>
                  </div>
                  {showVerificationLogs ? (
                    <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                      {currentTask.verification_logs!.map((log, i) => (
                        <div
                          key={i}
                          className="rounded border border-slate-800 bg-[#090D16] px-2.5 py-1.5 text-[11px] font-mono space-y-0.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-slate-200">{log.step || log.command || `check_${i + 1}`}</span>
                            <span className={log.status === 'failed' ? 'text-rose-400' : 'text-emerald-400'}>
                              {log.status || 'ok'}
                            </span>
                          </div>
                          {log.output ? <p className="text-slate-400 whitespace-pre-wrap break-words">{log.output}</p> : null}
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {((currentTask.file_changes || []).length > 0 || (currentTask.generated_files || []).length > 0) ? (
                <div className="pt-2 border-t border-slate-800/80 space-y-2">
                  {(currentTask.file_changes || []).length > 0 ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs text-slate-400">File changes:</span>
                      {currentTask.file_changes!.map((fc) => (
                        <button
                          key={`${fc.action}-${fc.path}`}
                          type="button"
                          onClick={() =>
                            navigate(
                              `/projects?project=${encodeURIComponent(currentTask.project_id)}&file=${encodeURIComponent(fc.path)}`
                            )
                          }
                          className={`px-2 py-0.5 rounded text-[11px] font-mono transition-colors ${
                            fc.action === 'modified'
                              ? 'bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 border border-sky-500/30'
                              : 'bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30'
                          }`}
                        >
                          {fc.action === 'modified' ? '~' : '+'} {fc.path}
                        </button>
                      ))}
                    </div>
                  ) : null}
                  {(currentTask.generated_files || []).length > 0 ? (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs text-slate-400">Workspace files:</span>
                        {currentTask.generated_files!.map((f) => (
                          <button
                            key={f}
                            type="button"
                            onClick={() =>
                              navigate(
                                `/projects?project=${encodeURIComponent(currentTask.project_id)}&file=${encodeURIComponent(f)}`
                              )
                            }
                            className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-xs font-mono text-emerald-300 transition-colors"
                          >
                            {f}
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          navigate(`/projects?project=${encodeURIComponent(currentTask.project_id)}`)
                        }
                        className="text-xs text-sky-400 hover:underline"
                      >
                        Inspect in Projects
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {currentTask.explanation ? (
                <div className="rounded border border-sky-500/25 bg-sky-500/5 px-3 py-2.5 text-xs text-slate-200 whitespace-pre-wrap leading-relaxed">
                  {currentTask.explanation}
                </div>
              ) : null}

              {currentTask.result ? (
                <div className="rounded border border-emerald-500/25 bg-emerald-500/5 px-3 py-2 text-xs text-emerald-200 font-mono flex flex-wrap items-center justify-between gap-2">
                  <span>{currentTask.result}</span>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {currentTask.status === 'completed' && currentTask.architecture_preview ? (
                      <button
                        type="button"
                        onClick={() => {
                          setShowPostCompletionArch(true);
                          window.setTimeout(() => {
                            archSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                          }, 80);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-teal-500/50 bg-teal-500/15 hover:bg-teal-500/25 text-teal-200 font-sans font-semibold text-xs whitespace-nowrap"
                      >
                        View Architecture
                      </button>
                    ) : null}
                    {(currentTask.preview_url || (currentTask.status === 'completed' && (currentTask.generated_files || []).some((f) => f.endsWith('.html')))) ? (
                      <button
                        type="button"
                        onClick={() =>
                          navigate(`/projects?project=${encodeURIComponent(currentTask.project_id)}&preview=1`)
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-sans font-semibold text-xs whitespace-nowrap"
                      >
                        <IconPlay className="w-3 h-3" />
                        Open Live Preview
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {currentTask.error ? (
                <div className="rounded border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200 font-mono">
                  {currentTask.error}
                </div>
              ) : null}
            </section>
          </div>

          {currentTask.status === 'completed' && currentTask.architecture_preview ? (
            <div ref={archSectionRef}>
              {showPostCompletionArch ? (
                <ArchitecturePanel
                  architecture={currentTask.architecture_preview}
                  projectId={currentTask.project_id}
                  heading={`Project Architecture — ${projectLabelMap.get(currentTask.project_id) || currentTask.project_id}`}
                  onOpenFile={(filePath) =>
                    navigate(
                      `/projects?project=${encodeURIComponent(currentTask.project_id)}&file=${encodeURIComponent(filePath)}`
                    )
                  }
                  onSyncDocs={() =>
                    syncArchitectureMutation.mutate({
                      targetProjectId: currentTask.project_id,
                      taskGoal: currentTask.original_task,
                    })
                  }
                  isSyncingDocs={syncArchitectureMutation.isPending}
                  onOpenFullView={() =>
                    navigate(`/projects?project=${encodeURIComponent(currentTask.project_id)}&architecture=1`)
                  }
                  onClose={() => setShowPostCompletionArch(false)}
                />
              ) : (
                <div className="rounded-lg border border-teal-500/30 bg-[#0F1623] px-4 py-3 flex items-center justify-between gap-3">
                  <div className="text-xs text-slate-300">
                    Architecture summary ready ({currentTask.architecture_preview.architecture_style}).
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowPostCompletionArch(true)}
                    className="px-2.5 py-1 rounded border border-teal-500/40 bg-teal-500/15 hover:bg-teal-500/25 text-xs font-medium text-teal-200 whitespace-nowrap"
                  >
                    Show Project Architecture
                  </button>
                </div>
              )}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Task History List */}
      <section className="rounded-lg border border-slate-800/90 bg-[#0F1623] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800/90 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-slate-100">Task History</h2>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={historyProjectFilter}
              onChange={(e) => setHistoryProjectFilter(e.target.value)}
              className="rounded bg-[#090D16] border border-slate-800 px-2.5 py-1 text-xs text-slate-200"
            >
              <option value="all">All Projects</option>
              {projectsList.map((p) => (
                <option key={p.project_id} value={p.project_id}>
                  {p.label}
                </option>
              ))}
            </select>
            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { key: 'all', label: 'All' },
                { key: 'running', label: 'Running' },
                { key: 'awaiting_approval', label: 'Needs Approval' },
                { key: 'completed', label: 'Completed' },
                { key: 'failed', label: 'Failed' },
              ].map((status) => (
                <button
                  key={status.key}
                  type="button"
                  onClick={() => setStatusFilter(status.key)}
                  className={`px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                    statusFilter === status.key
                      ? 'bg-sky-500 text-slate-950 font-semibold'
                      : 'bg-[#090D16] text-slate-400 border border-slate-800 hover:text-slate-200'
                  }`}
                >
                  {status.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {tasksQuery.isLoading ? (
          <div className="p-6 space-y-2">
            <div className="h-10 rounded bg-slate-800/40 animate-pulse" />
            <div className="h-10 rounded bg-slate-800/40 animate-pulse" />
          </div>
        ) : filteredTasks.length === 0 ? (
          <div className="p-6">
            <EmptyState
              title={tasks.length === 0 ? 'No tasks available.' : 'No matching tasks'}
              description={
                tasks.length === 0
                  ? 'Create a project and submit a task above to start execution.'
                  : 'Submit a task above or clear the project/status filters.'
              }
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#0B101B] text-slate-400 text-[11px] font-medium">
                <tr>
                  <th className="px-4 py-2.5">Objective</th>
                  <th className="px-4 py-2.5">Project</th>
                  <th className="px-4 py-2.5">Mode</th>
                  <th className="px-4 py-2.5">Active Agent</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Created</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {filteredTasks.map((t) => (
                  <tr
                    key={t.task_id}
                    onClick={() => {
                      setSelectedTaskId(t.task_id);
                      setSearchParams({ task: t.task_id });
                    }}
                    className={`cursor-pointer transition-colors ${
                      t.task_id === activeSelectionId ? 'bg-sky-500/10' : 'hover:bg-slate-800/30'
                    }`}
                  >
                    <td className="px-4 py-2.5 text-slate-100 font-medium max-w-md truncate">{t.original_task}</td>
                    <td className="px-4 py-2.5 text-slate-300 whitespace-nowrap">
                      {projectLabelMap.get(t.project_id) || t.project_id}
                    </td>
                    <td className="px-4 py-2.5 capitalize text-slate-400 whitespace-nowrap">
                      {t.execution_mode || 'autonomous'}
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <AgentTag agentId={t.active_agent} />
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <StatusBadge status={t.status} />
                    </td>
                    <td className="px-4 py-2.5 font-mono tabular-nums text-slate-400 text-right whitespace-nowrap">
                      {formatTimestamp(t.created_at)}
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
