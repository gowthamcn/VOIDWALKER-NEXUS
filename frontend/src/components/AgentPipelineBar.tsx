import React from 'react';
import { AGENT_LIST, AGENT_MAP } from '../lib/backend-data';
import { IconArrowRight, IconCheck } from './Icons';

export interface PipelineAgentState {
  id: string;
  status: string;
  current_subtask?: string;
  runs?: number;
}

interface AgentPipelineBarProps {
  activeAgentId?: string | null;
  completedAgents?: string[];
  selectedAgents?: string[];
  agentStates?: PipelineAgentState[];
  lastHandoff?: {
    from_agent?: string | null;
    to_agent?: string | null;
    reason?: string;
  } | null;
  currentSubtask?: string;
  onSelectAgent?: (agentId: string) => void;
}

export function AgentPipelineBar({
  activeAgentId,
  completedAgents = [],
  selectedAgents,
  agentStates = [],
  lastHandoff,
  currentSubtask,
  onSelectAgent,
}: AgentPipelineBarProps) {
  const stateMap = Object.fromEntries(agentStates.map((a) => [a.id, a]));
  const activeMeta = activeAgentId ? AGENT_MAP[activeAgentId] : null;

  return (
    <div className="rounded-lg border border-slate-800/90 bg-[#0F1623] p-4">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="text-xs font-semibold text-slate-300">
            Agent Workflow
          </span>
          {activeMeta ? (
            <span
              className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-xs font-medium border whitespace-nowrap"
              style={{
                color: activeMeta.color,
                borderColor: `${activeMeta.color}50`,
                backgroundColor: `${activeMeta.color}18`,
              }}
            >
              <span className="w-1.5 h-1.5 rounded-sm shrink-0" style={{ backgroundColor: activeMeta.color }} />
              Running: {activeMeta.name}
            </span>
          ) : (
            <span className="text-xs text-slate-500">Idle</span>
          )}
        </div>

        {lastHandoff?.to_agent ? (
          <div className="flex items-center gap-1.5 text-xs text-slate-400 truncate max-w-full">
            <span>Last handoff:</span>
            <span style={{ color: lastHandoff.from_agent ? AGENT_MAP[lastHandoff.from_agent]?.color : '#94A3B8' }}>
              {lastHandoff.from_agent ? AGENT_MAP[lastHandoff.from_agent]?.name || lastHandoff.from_agent : 'Start'}
            </span>
            <IconArrowRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            <span style={{ color: AGENT_MAP[lastHandoff.to_agent]?.color || '#38BDF8' }}>
              {AGENT_MAP[lastHandoff.to_agent]?.name || lastHandoff.to_agent}
            </span>
          </div>
        ) : null}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-2">
        {AGENT_LIST.map((agent, idx) => {
          const isIncluded = !selectedAgents || selectedAgents.includes(agent.id);
          const isActive = activeAgentId === agent.id;
          const isCompleted = !isActive && completedAgents.includes(agent.id);
          const remoteState = stateMap[agent.id];
          const isWaiting = remoteState?.status === 'waiting';
          const isFailed = remoteState?.status === 'failed';

          return (
            <button
              key={agent.id}
              type="button"
              onClick={() => onSelectAgent?.(agent.id)}
              className={`group relative text-left rounded-md border px-2.5 py-2 transition-colors ${
                !isIncluded
                  ? 'opacity-45 bg-[#090D16] border-slate-800/60'
                  : isActive
                    ? 'bg-[#141E30]'
                    : isCompleted
                      ? 'bg-[#0C1422] border-slate-800 hover:border-slate-700'
                      : 'bg-[#0B101B] border-slate-800/80 hover:border-slate-700'
              }`}
              style={
                isActive
                  ? {
                      borderColor: agent.color,
                      boxShadow: `0 0 0 1px ${agent.color}35`,
                    }
                  : undefined
              }
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-[11px] font-mono tabular-nums text-slate-500">
                  0{idx + 1}
                </span>
                {isActive ? (
                  <span className="text-[10px] font-medium" style={{ color: agent.color }}>Running</span>
                ) : isWaiting ? (
                  <span className="text-[10px] font-medium text-amber-400">Waiting</span>
                ) : isFailed ? (
                  <span className="text-[10px] font-medium text-rose-400">Failed</span>
                ) : isCompleted ? (
                  <IconCheck className="w-3.5 h-3.5 text-emerald-400" />
                ) : !isIncluded ? (
                  <span className="text-[10px] text-slate-600">Skipped</span>
                ) : (
                  <span className="text-[10px] text-slate-500">Idle</span>
                )}
              </div>

              <div className="mt-1 flex items-center gap-1.5">
                <span
                  className="text-xs font-semibold truncate"
                  style={{ color: isActive ? agent.color : '#E2E8F0' }}
                >
                  {agent.name}
                </span>
              </div>

              <p className="mt-0.5 text-[11px] text-slate-400 truncate">
                {agent.role}
              </p>
            </button>
          );
        })}
      </div>

      {currentSubtask ? (
        <div className="mt-3 pt-2.5 border-t border-slate-800/80 flex items-center justify-between gap-3 text-xs">
          <span className="text-slate-300 truncate">{currentSubtask}</span>
        </div>
      ) : null}
    </div>
  );
}
