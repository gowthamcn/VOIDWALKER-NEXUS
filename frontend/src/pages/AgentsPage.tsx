import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { API_PATHS, apiRequest } from '../services/api';
import { AGENT_LIST, formatTimestamp, toList } from '../lib/backend-data';
import { AgentPipelineBar } from '../components/AgentPipelineBar';
import { AgentTag, EmptyState, ErrorBanner, StatusBadge } from '../components/SharedUi';
import { IconArrowRight, IconPlay, IconRotateCcw } from '../components/Icons';

interface AgentStateRecord {
  id: string;
  name: string;
  role: string;
  description: string;
  color: string;
  status: string;
  active_task_id: string | null;
  current_subtask: string;
  runs: number;
  successes: number;
  errors: number;
  confidence: number;
  last_output: string;
  last_run_at: number | null;
}

interface HandoffRecord {
  id: string;
  task_id: string;
  from_agent: string | null;
  to_agent: string;
  reason: string;
  timestamp: number;
}

export function AgentsPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [selectedAgentState, setSelectedAgentState] = useState<string>('planner');
  const paramAgent = searchParams.get('agent');
  const selectedAgentId =
    paramAgent && AGENT_LIST.some((a) => a.id === paramAgent) ? paramAgent : selectedAgentState;
  const selectAgent = (id: string) => {
    setSelectedAgentState(id);
    setSearchParams({ agent: id });
  };
  const [launchMode, setLaunchMode] = useState<'autonomous' | 'manual'>('autonomous');
  const [manualSelection, setManualSelection] = useState<string[]>([
    'planner',
    'researcher',
    'architect',
    'developer',
    'tester',
    'debugger',
    'reviewer',
    'memory',
  ]);

  const agentsQuery = useQuery({
    queryKey: ['agents'],
    queryFn: () =>
      apiRequest<{
        active_agent: string | null;
        active_task_id: string | null;
        agents: AgentStateRecord[];
        handoffs: HandoffRecord[];
      }>(API_PATHS.agents),
    refetchInterval: 1500,
  });

  const agents = toList<AgentStateRecord>(agentsQuery.data, 'agents');
  const handoffs = toList<HandoffRecord>(agentsQuery.data, 'handoffs');
  const activeAgentId = agentsQuery.data?.active_agent || null;
  const completedIds = agents.filter((a) => a.status === 'completed').map((a) => a.id);

  const selectedAgent =
    agents.find((a) => a.id === selectedAgentId) ||
    agents[0] ||
    null;

  const toggleManualAgent = (agentId: string) => {
    setManualSelection((prev) =>
      prev.includes(agentId) ? prev.filter((id) => id !== agentId) : [...prev, agentId]
    );
  };

  const handleOpenInTasks = () => {
    if (launchMode === 'autonomous') {
      navigate('/tasks?mode=autonomous');
    } else {
      navigate(`/tasks?mode=manual&agents=${encodeURIComponent(manualSelection.join(','))}`);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-100">Agents & Workflow Control</h2>
          <p className="text-xs text-slate-400">
            See what each agent is doing, inspect recent outputs, and run all agents automatically or pick specific ones.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void agentsQuery.refetch()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-700 bg-slate-800/70 hover:bg-slate-800 text-xs text-slate-200"
        >
          <IconRotateCcw className={`w-3.5 h-3.5 ${agentsQuery.isFetching ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {agentsQuery.isError ? (
        <ErrorBanner
          title="Unable to load agent status"
          message={agentsQuery.error instanceof Error ? agentsQuery.error.message : 'Agent service unreachable'}
          onRetry={() => void agentsQuery.refetch()}
        />
      ) : null}

      {/* Live Switching Bar */}
      <AgentPipelineBar
        activeAgentId={activeAgentId}
        completedAgents={completedIds}
        agentStates={agents}
        lastHandoff={handoffs[0] || null}
        currentSubtask={agents.find((a) => a.id === activeAgentId)?.current_subtask}
        onSelectAgent={(id) => selectAgent(id)}
      />

      {/* Autonomous vs. Manual Selection Controls */}
      <section className="rounded-lg border border-slate-800/90 bg-[#0F1623] p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">Execution Mode & Agent Selection</h3>
            <p className="text-xs text-slate-400">
              Switch between full Autonomous coordination or Manual agent selection before starting a task.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-md border border-slate-800 bg-[#090D16] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setLaunchMode('autonomous')}
                className={`px-3 py-1 rounded transition-colors ${
                  launchMode === 'autonomous'
                    ? 'bg-sky-500 text-slate-950 font-semibold'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Autonomous
              </button>
              <button
                type="button"
                onClick={() => setLaunchMode('manual')}
                className={`px-3 py-1 rounded transition-colors ${
                  launchMode === 'manual'
                    ? 'bg-sky-500 text-slate-950 font-semibold'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Manual
              </button>
            </div>
            <button
              type="button"
              disabled={launchMode === 'manual' && manualSelection.length === 0}
              onClick={handleOpenInTasks}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 font-semibold text-xs"
            >
              <IconPlay className="w-3.5 h-3.5" />
              Run in Task Runner
            </button>
          </div>
        </div>

        {launchMode === 'manual' ? (
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2 pt-1">
            {AGENT_LIST.map((agent) => {
              const checked = manualSelection.includes(agent.id);
              return (
                <label
                  key={agent.id}
                  className={`flex items-center gap-2 rounded border px-2.5 py-1.5 text-xs cursor-pointer transition-colors ${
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
                  <span className="truncate">{agent.name}</span>
                </label>
              );
            })}
          </div>
        ) : null}
      </section>

      {/* Agent Cards Grid */}
      {agentsQuery.isLoading && agents.length === 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
          {Array.from({ length: 4 }).map((_, idx) => (
            <div key={idx} className="h-36 rounded-lg border border-slate-800/90 bg-[#0F1623] animate-pulse" />
          ))}
        </div>
      ) : agents.length === 0 ? (
        <div className="rounded-lg border border-slate-800/90 bg-[#0F1623] p-6">
          <EmptyState
            title="No agent data available."
            description="Agent availability and execution metrics will appear here when connected to the backend."
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
          {agents.map((agent) => {
            const isActive = activeAgentId === agent.id;
            const isSelected = selectedAgentId === agent.id;
            const canonicalStatus = isActive ? 'running' : agent.status === 'active' ? 'running' : agent.status;
            return (
              <button
                key={agent.id}
                type="button"
                onClick={() => selectAgent(agent.id)}
                className={`text-left rounded-lg border p-4 transition-colors ${
                  isActive
                    ? 'bg-[#141E30]'
                    : isSelected
                      ? 'bg-[#121A2B] border-slate-600'
                      : 'bg-[#0F1623] border-slate-800/90 hover:border-slate-700'
                }`}
                style={isActive ? { borderColor: agent.color } : undefined}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className="w-2 h-2 rounded-sm shrink-0"
                      style={{ backgroundColor: agent.color }}
                    />
                    <h3 className="text-sm font-semibold text-slate-100">{agent.name}</h3>
                  </div>
                  <StatusBadge status={canonicalStatus} />
                </div>

                <p className="mt-1 text-xs font-medium text-slate-300">{agent.role}</p>
                <p className="mt-1 text-xs text-slate-400 line-clamp-2">{agent.description}</p>

                <div className="mt-3 pt-2.5 border-t border-slate-800/80 flex items-center justify-between text-xs tabular-nums text-slate-400">
                  <span>{agent.successes} completed</span>
                  <span>{agent.errors > 0 ? `${agent.errors} issues` : 'No issues'}</span>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Selected Agent Detail + Live Handoff Stream */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <section className="xl:col-span-5 rounded-lg border border-slate-800/90 bg-[#0F1623] p-5 space-y-3">
          <h2 className="text-sm font-semibold text-slate-100">Agent Inspector</h2>

          {selectedAgent ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <AgentTag agentId={selectedAgent.id} />
                <StatusBadge status={activeAgentId === selectedAgent.id ? 'running' : selectedAgent.status} />
              </div>
              <p className="text-xs text-slate-300">{selectedAgent.description}</p>
              <div className="rounded border border-slate-800 bg-[#0B101B] p-3 space-y-2 text-xs">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Active Task</span>
                  {selectedAgent.active_task_id ? (
                    <Link
                      to={`/tasks?task=${encodeURIComponent(selectedAgent.active_task_id)}`}
                      className="text-sky-400 hover:underline"
                    >
                      Open Active Task
                    </Link>
                  ) : (
                    <span className="text-slate-400">Idle</span>
                  )}
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Last Active</span>
                  <span className="font-mono tabular-nums text-slate-200">
                    {formatTimestamp(selectedAgent.last_run_at)}
                  </span>
                </div>
                <div className="pt-2 border-t border-slate-800/80">
                  <span className="text-slate-500 block mb-1">Latest Activity</span>
                  <p className="text-slate-200 break-words">
                    {selectedAgent.last_output || 'No activity recorded yet.'}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Link
                  to={`/tasks?mode=manual&agents=${encodeURIComponent(selectedAgent.id)}`}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-xs"
                >
                  <IconPlay className="w-3.5 h-3.5" />
                  Run Task with {selectedAgent.name}
                </Link>
                <Link
                  to={`/timeline?agent=${encodeURIComponent(selectedAgent.id)}`}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-slate-700 bg-slate-800/70 hover:bg-slate-800 text-xs text-slate-200"
                >
                  Agent Timeline
                </Link>
              </div>
            </div>
          ) : null}
        </section>

        <section className="xl:col-span-7 rounded-lg border border-slate-800/90 bg-[#0F1623] p-5 space-y-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">Recent Handoffs</h2>
            <p className="text-xs text-slate-400">How work passed between agents on recent tasks.</p>
          </div>

          {handoffs.length === 0 ? (
            <p className="text-xs text-slate-500 py-8 text-center">
              No handoffs recorded yet. Run a task to watch agents work together.
            </p>
          ) : (
            <div className="divide-y divide-slate-800/70 max-h-80 overflow-y-auto">
              {handoffs.map((h) => (
                <div key={h.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <AgentTag agentId={h.from_agent || 'start'} />
                      <IconArrowRight className="w-3.5 h-3.5 text-slate-500" />
                      <AgentTag agentId={h.to_agent} />
                      <Link
                        to={`/tasks?task=${encodeURIComponent(h.task_id)}`}
                        className="text-[11px] text-sky-400 hover:underline"
                      >
                        View Task
                      </Link>
                      <Link
                        to={`/timeline?task=${encodeURIComponent(h.task_id)}`}
                        className="text-[11px] text-slate-400 hover:text-sky-400 hover:underline"
                      >
                        Timeline
                      </Link>
                    </div>
                    <p className="text-slate-300 truncate">{h.reason}</p>
                  </div>
                  <span className="font-mono tabular-nums text-slate-500 shrink-0">
                    {formatTimestamp(h.timestamp)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
