import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { API_PATHS, apiRequest } from '../services/api';
import { formatDateTime, toList } from '../lib/backend-data';
import { AgentTag, EmptyState, ErrorBanner, StatusBadge } from '../components/SharedUi';
import { IconPlus, IconRotateCcw, IconSearch, IconTrash } from '../components/Icons';

interface RagDoc {
  id: string;
  content: string;
  document_type: string;
  agent_name: string;
  project_id?: string | null;
  task_id?: string | null;
  source?: string;
  score?: number;
  created_at?: number;
}

interface ConversationItem {
  id: string;
  task_id: string;
  project_id: string;
  role: string;
  agent: string;
  summary: string;
  timestamp: number;
}

export function MemoryPage() {
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const projectFilter = searchParams.get('project') || 'all';
  const [searchQuery, setSearchQuery] = useState('');
  const [agentFilter, setAgentFilter] = useState('all');
  const [docTypeFilter, setDocTypeFilter] = useState('all');
  const [newContent, setNewContent] = useState('');
  const [newDocType, setNewDocType] = useState('architecture');
  const [newAgentName, setNewAgentName] = useState('architect');
  const [newProjectOverride, setNewProjectOverride] = useState<string | null>(null);
  const newProjectId = newProjectOverride !== null ? newProjectOverride : projectFilter !== 'all' ? projectFilter : '';

  const setProjectFilter = (value: string) => {
    const next = new URLSearchParams(searchParams);
    if (!value || value === 'all') {
      next.delete('project');
    } else {
      next.set('project', value);
    }
    setSearchParams(next);
  };

  const projectsQuery = useQuery({
    queryKey: ['projects'],
    queryFn: () => apiRequest<Array<{ project_id: string; label: string }>>(API_PATHS.projects),
  });

  const memoryQuery = useQuery({
    queryKey: ['memory'],
    queryFn: () =>
      apiRequest<{ documents: RagDoc[]; conversations: ConversationItem[] }>(API_PATHS.memory),
  });

  const searchResultsQuery = useQuery({
    queryKey: ['memory-search', searchQuery, agentFilter, docTypeFilter, projectFilter],
    queryFn: () =>
      apiRequest<{ results: RagDoc[] }>(
        `${API_PATHS.memorySearch}?q=${encodeURIComponent(searchQuery)}&agent_name=${encodeURIComponent(agentFilter)}&document_type=${encodeURIComponent(docTypeFilter)}&project_id=${encodeURIComponent(projectFilter)}`
      ),
  });

  const indexMutation = useMutation({
    mutationFn: (payload: { content: string; document_type: string; agent_name: string; project_id?: string }) =>
      apiRequest(API_PATHS.memoryIndex, {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      setNewContent('');
      void queryClient.invalidateQueries({ queryKey: ['memory'] });
      void queryClient.invalidateQueries({ queryKey: ['memory-search'] });
    },
  });

  const deleteDocMutation = useMutation({
    mutationFn: (docId: string) => apiRequest(API_PATHS.memoryDelete(docId), { method: 'DELETE' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['memory'] });
      void queryClient.invalidateQueries({ queryKey: ['memory-search'] });
    },
  });

  const projects = toList<{ project_id: string; label: string }>(projectsQuery.data);
  const projectLabelMap = useMemo(
    () => new Map(projects.map((p) => [p.project_id, p.label])),
    [projects]
  );

  const allDocs = toList<RagDoc>(memoryQuery.data, 'documents');
  const docs = toList<RagDoc>(searchResultsQuery.data, 'results');
  const conversations = toList<ConversationItem>(memoryQuery.data, 'conversations');

  const handleRefresh = () => {
    void memoryQuery.refetch();
    void searchResultsQuery.refetch();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-100">Project Knowledge & Memory</h2>
          <p className="text-xs text-slate-400">
            Save guidelines, architecture notes, and lessons learned so agents apply them automatically in future tasks.
          </p>
        </div>
        <button
          type="button"
          onClick={handleRefresh}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-700 bg-slate-800/70 hover:bg-slate-800 text-xs text-slate-200"
        >
          <IconRotateCcw className={`w-3.5 h-3.5 ${memoryQuery.isFetching || searchResultsQuery.isFetching ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {memoryQuery.isError || searchResultsQuery.isError ? (
        <ErrorBanner
          title="Unable to load saved memory"
          message={
            (memoryQuery.error instanceof Error && memoryQuery.error.message) ||
            (searchResultsQuery.error instanceof Error && searchResultsQuery.error.message) ||
            'Memory service unreachable'
          }
          onRetry={handleRefresh}
        />
      ) : null}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="rounded-lg border border-slate-800/90 bg-[#0F1623] p-4">
          <span className="text-xs text-slate-400">Saved Knowledge Notes</span>
          <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-100">{allDocs.length}</p>
        </div>
        <div className="rounded-lg border border-slate-800/90 bg-[#0F1623] p-4">
          <span className="text-xs text-slate-400">Task Memory Summaries</span>
          <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-sky-400">{conversations.length}</p>
        </div>
      </div>

      {/* Saved Knowledge Search & Manual Note Form */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <section className="xl:col-span-8 rounded-lg border border-slate-800/90 bg-[#0F1623] p-5 space-y-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">Saved Knowledge</h3>
            <p className="text-xs text-slate-400">
              Guidelines, notes, and takeaways captured from your projects and completed tasks.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
            <div className="sm:col-span-5 relative">
              <IconSearch className="w-4 h-4 text-slate-500 absolute left-3 top-2.5" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search saved notes…"
                className="w-full rounded-md bg-[#090D16] border border-slate-800 pl-9 pr-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
              />
            </div>
            <div className="sm:col-span-2">
              <select
                value={agentFilter}
                onChange={(e) => setAgentFilter(e.target.value)}
                className="w-full rounded-md bg-[#090D16] border border-slate-800 px-2.5 py-2 text-xs text-slate-100"
              >
                <option value="all">All Agents</option>
                <option value="planner">Planner</option>
                <option value="researcher">Researcher</option>
                <option value="architect">Architect</option>
                <option value="developer">Developer</option>
                <option value="memory">Memory</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <select
                value={docTypeFilter}
                onChange={(e) => setDocTypeFilter(e.target.value)}
                className="w-full rounded-md bg-[#090D16] border border-slate-800 px-2.5 py-2 text-xs text-slate-100"
              >
                <option value="all">All Types</option>
                <option value="architecture">Architecture</option>
                <option value="conventions">Conventions</option>
                <option value="memory">Memory</option>
                <option value="task_outcome">Task Outcomes</option>
              </select>
            </div>
            <div className="sm:col-span-3">
              <select
                value={projectFilter}
                onChange={(e) => setProjectFilter(e.target.value)}
                className="w-full rounded-md bg-[#090D16] border border-slate-800 px-2.5 py-2 text-xs text-slate-100"
              >
                <option value="all">All Projects</option>
                {projects.map((p) => (
                  <option key={p.project_id} value={p.project_id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {searchResultsQuery.isLoading ? (
            <div className="space-y-2">
              <div className="h-20 rounded bg-slate-800/40 animate-pulse" />
              <div className="h-20 rounded bg-slate-800/40 animate-pulse" />
            </div>
          ) : docs.length === 0 ? (
            <EmptyState
              title="No matching notes"
              description="Try clearing your search or add a new knowledge note on the right."
            />
          ) : (
            <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
              {docs.map((doc) => (
                <div
                  key={doc.id}
                  className="rounded-md border border-slate-800 bg-[#0B101B] p-3.5 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link to={`/agents?agent=${encodeURIComponent(doc.agent_name)}`}>
                        <AgentTag agentId={doc.agent_name} />
                      </Link>
                      <StatusBadge status={doc.document_type} />
                      {doc.project_id ? (
                        <Link
                          to={`/projects?project=${encodeURIComponent(doc.project_id)}`}
                          className="text-[11px] text-slate-300 hover:text-sky-400 hover:underline"
                        >
                          {projectLabelMap.get(doc.project_id) || doc.project_id}
                        </Link>
                      ) : null}
                      {doc.task_id ? (
                        <Link
                          to={`/tasks?task=${encodeURIComponent(doc.task_id)}`}
                          className="text-[11px] text-sky-400 hover:underline"
                        >
                          View Task
                        </Link>
                      ) : null}
                    </div>
                    <div className="flex items-center gap-2">
                      {searchQuery.trim() && doc.score !== undefined ? (
                        <span className="text-[11px] tabular-nums text-sky-400">
                          {Math.round(doc.score * 100)}% relevant
                        </span>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => deleteDocMutation.mutate(doc.id)}
                        title="Remove note"
                        className="p-1 text-slate-500 hover:text-rose-400 transition-colors"
                      >
                        <IconTrash className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <p className="text-xs text-slate-200 leading-relaxed">{doc.content}</p>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Add Knowledge Note */}
        <section className="xl:col-span-4 rounded-lg border border-slate-800/90 bg-[#0F1623] p-5 space-y-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">Add Knowledge Note</h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Save project rules or design notes for agents to reference automatically.
            </p>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!newContent.trim()) return;
              indexMutation.mutate({
                content: newContent.trim(),
                document_type: newDocType,
                agent_name: newAgentName,
                ...(newProjectId ? { project_id: newProjectId } : {}),
              });
            }}
            className="space-y-3"
          >
            <div>
              <label className="block text-xs text-slate-400 mb-1">Project (Optional)</label>
              <select
                value={newProjectId}
                onChange={(e) => setNewProjectOverride(e.target.value)}
                className="w-full rounded-md bg-[#090D16] border border-slate-800 px-3 py-2 text-xs text-slate-100"
              >
                <option value="">All Projects</option>
                {projects.map((p) => (
                  <option key={p.project_id} value={p.project_id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">Category</label>
              <select
                value={newDocType}
                onChange={(e) => setNewDocType(e.target.value)}
                className="w-full rounded-md bg-[#090D16] border border-slate-800 px-3 py-2 text-xs text-slate-100"
              >
                <option value="architecture">Architecture</option>
                <option value="conventions">Conventions</option>
                <option value="memory">Memory</option>
                <option value="task_outcome">Task Outcome</option>
              </select>
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">Target Agent</label>
              <select
                value={newAgentName}
                onChange={(e) => setNewAgentName(e.target.value)}
                className="w-full rounded-md bg-[#090D16] border border-slate-800 px-3 py-2 text-xs text-slate-100"
              >
                <option value="architect">Architect</option>
                <option value="developer">Developer</option>
                <option value="planner">Planner</option>
                <option value="researcher">Researcher</option>
                <option value="memory">Memory</option>
              </select>
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">Note Content</label>
              <textarea
                rows={4}
                value={newContent}
                onChange={(e) => setNewContent(e.target.value)}
                placeholder="e.g. Attendance records should validate empty inputs and export cleanly to CSV."
                className="w-full rounded-md bg-[#090D16] border border-slate-800 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
              />
            </div>

            <button
              type="submit"
              disabled={indexMutation.isPending || !newContent.trim()}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 font-semibold text-xs"
            >
              <IconPlus className="w-3.5 h-3.5" />
              {indexMutation.isPending ? 'Saving…' : 'Save Note'}
            </button>
          </form>
        </section>
      </div>

      {/* Recent Task Memory */}
      <section className="rounded-lg border border-slate-800/90 bg-[#0F1623] p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">Recent Task Memory</h3>
            <p className="text-xs text-slate-400">
              Summaries captured from your completed tasks and prompts.
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-400">{conversations.length} entries</span>
        </div>

        {conversations.length === 0 ? (
          <p className="text-xs text-slate-500 py-6 text-center">No task summaries recorded yet.</p>
        ) : (
          <div className="divide-y divide-slate-800/70">
            {conversations.map((c) => (
              <div key={c.id} className="py-2.5 flex items-start justify-between gap-3 text-xs">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link to={`/agents?agent=${encodeURIComponent(c.agent)}`}>
                      <AgentTag agentId={c.agent} />
                    </Link>
                    <Link
                      to={`/projects?project=${encodeURIComponent(c.project_id)}`}
                      className="text-[11px] text-slate-300 hover:text-sky-400 hover:underline"
                    >
                      {projectLabelMap.get(c.project_id) || c.project_id}
                    </Link>
                    <Link
                      to={`/tasks?task=${encodeURIComponent(c.task_id)}`}
                      className="text-[11px] text-sky-400 hover:underline"
                    >
                      View Task
                    </Link>
                  </div>
                  <p className="text-slate-200">{c.summary}</p>
                </div>
                <span className="font-mono tabular-nums text-slate-500 shrink-0">
                  {formatDateTime(c.timestamp)}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
