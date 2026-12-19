import { useRef, useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  API_PATHS,
  apiRequest,
  exportProjectZip,
  PreviewLogEntry,
  PreviewStatusResponse,
  ProjectArchitectureResponse,
  streamGlobalEvents,
} from '../services/api';
import { getApiBaseUrl, setApiBaseUrl, useApiBaseUrl } from '../lib/api-config';
import { formatBytes, formatDateTime, toList } from '../lib/backend-data';
import { ArchitecturePanel } from '../components/ArchitecturePanel';
import { EmptyState, ErrorBanner, JsonView } from '../components/SharedUi';
import {
  IconDownload,
  IconExternalLink,
  IconFileCode,
  IconFileText,
  IconFolder,
  IconGlobe,
  IconPlay,
  IconPlus,
  IconRotateCcw,
  IconSquare,
  IconTrash,
} from '../components/Icons';

interface ProjectItem {
  project_id: string;
  label: string;
  description?: string;
  created_at?: number;
  file_count?: number;
}

interface WorkspaceFile {
  name: string;
  ext?: string;
  size?: number;
  updated_at?: number;
}

function getFileTypeLabel(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.py')) return 'Python';
  if (lower.endsWith('.ts') || lower.endsWith('.tsx')) return 'TypeScript';
  if (lower.endsWith('.js') || lower.endsWith('.jsx') || lower.endsWith('.mjs')) return 'JavaScript';
  if (lower.endsWith('.sql')) return 'SQL';
  if (lower.endsWith('.json')) return 'JSON';
  if (lower.endsWith('.md')) return 'Markdown';
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'HTML';
  if (lower.endsWith('.css')) return 'CSS';
  if (lower.endsWith('.zip')) return 'ZIP';
  return 'File';
}

function isCodeFile(filename: string): boolean {
  return /\.(py|ts|tsx|js|jsx|mjs|sql|json|html|css)$/i.test(filename);
}

export function ProjectsPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const apiBaseUrl = useApiBaseUrl();

  const [selectedId, setSelectedId] = useState<string | null>(() => searchParams.get('project'));
  const [openFile, setOpenFile] = useState<string | null>(() => searchParams.get('file'));
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [trashNotice, setTrashNotice] = useState<string | null>(null);

  const [newName, setNewName] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const [showNewFileForm, setShowNewFileForm] = useState(false);
  const [newFileName, setNewFileName] = useState('');
  const [newFileContent, setNewFileContent] = useState('');
  const [showNewFolderForm, setShowNewFolderForm] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [folderError, setFolderError] = useState<string | null>(null);
  const [isEditingOpenFile, setIsEditingOpenFile] = useState(false);
  const [editBuffer, setEditBuffer] = useState('');
  const [fileError, setFileError] = useState<string | null>(null);
  const [renamingFile, setRenamingFile] = useState<string | null>(null);
  const [renameTargetName, setRenameTargetName] = useState('');
  const [renameError, setRenameError] = useState<string | null>(null);

  const [exportingZip, setExportingZip] = useState(false);
  const [zipError, setZipError] = useState<string | null>(null);
  const [zipNotice, setZipNotice] = useState<string | null>(null);

  const [previewOpenFor, setPreviewOpenFor] = useState<string | null>(() =>
    searchParams.get('preview') === '1' ? searchParams.get('project') : null
  );
  const [architectureOpenFor, setArchitectureOpenFor] = useState<string | null>(() =>
    searchParams.get('architecture') === '1' ? searchParams.get('project') : null
  );
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewFrameNonce, setPreviewFrameNonce] = useState(1);
  const [showPreviewLogs, setShowPreviewLogs] = useState(false);
  const previewSectionRef = useRef<HTMLDivElement | null>(null);
  const archSectionRef = useRef<HTMLDivElement | null>(null);
  const lastPreviewVersionRef = useRef<Record<string, number>>({});

  useEffect(() => {
    const p = searchParams.get('project');
    const f = searchParams.get('file');
    const prev = searchParams.get('preview');
    const arch = searchParams.get('architecture');
    if (p) setSelectedId(p);
    if (prev === '1' && p) {
      setPreviewOpenFor(p);
    }
    if (arch === '1' && p) {
      setArchitectureOpenFor(p);
    }
    if (f) {
      setOpenFile(f);
      setIsEditingOpenFile(false);
    }
  }, [searchParams]);

  const projectsQuery = useQuery({
    queryKey: ['projects'],
    queryFn: () => apiRequest<ProjectItem[]>(API_PATHS.projects),
  });

  const filesQuery = useQuery({
    queryKey: ['project-files', selectedId],
    queryFn: () => apiRequest<WorkspaceFile[]>(API_PATHS.projectFiles(selectedId!)),
    enabled: Boolean(selectedId),
  });

  const foldersQuery = useQuery({
    queryKey: ['project-folders', selectedId],
    queryFn: () => apiRequest<{ project_id: string; folders: string[] }>(API_PATHS.projectFolders(selectedId!)),
    enabled: Boolean(selectedId),
  });

  useEffect(() => {
    return streamGlobalEvents((evt) => {
      if (
        evt.type === 'file_generated' ||
        evt.type === 'preview_updated' ||
        evt.type === 'task_completed' ||
        evt.status === 'completed'
      ) {
        const targetProj = typeof evt.project_id === 'string' ? evt.project_id : null;
        void queryClient.invalidateQueries({ queryKey: ['projects'] });
        if (!targetProj || targetProj === selectedId) {
          void queryClient.invalidateQueries({ queryKey: ['project-files'] });
          void queryClient.invalidateQueries({ queryKey: ['project-folders'] });
          void queryClient.invalidateQueries({ queryKey: ['project-file-content'] });
          void queryClient.invalidateQueries({ queryKey: ['project-preview-status'] });
          void queryClient.invalidateQueries({ queryKey: ['project-preview-logs'] });
          void queryClient.invalidateQueries({ queryKey: ['project-architecture'] });
          if (evt.type === 'preview_updated') {
            setPreviewFrameNonce((n) => n + 1);
          }
        }
      }
    });
  }, [queryClient, selectedId]);

  const isBinaryZipOpen = Boolean(openFile?.toLowerCase().endsWith('.zip'));

  const fileContentQuery = useQuery({
    queryKey: ['project-file-content', selectedId, openFile],
    queryFn: () =>
      apiRequest<string>(API_PATHS.projectFileContent(selectedId!, openFile!), {
        responseType: 'text',
      }),
    enabled: Boolean(selectedId && openFile && !isBinaryZipOpen),
  });

  const previewStatusQuery = useQuery({
    queryKey: ['project-preview-status', selectedId],
    queryFn: () => apiRequest<PreviewStatusResponse>(API_PATHS.projectPreviewStatus(selectedId!)),
    enabled: Boolean(selectedId),
    refetchInterval: (query) => (query.state.data?.status === 'running' ? 1500 : false),
  });

  useEffect(() => {
    const data = previewStatusQuery.data;
    if (!data?.project_id || data.status !== 'running' || !data.preview_version) return;
    const prevVersion = lastPreviewVersionRef.current[data.project_id];
    lastPreviewVersionRef.current[data.project_id] = data.preview_version;
    if (prevVersion !== undefined && data.preview_version > prevVersion) {
      setPreviewFrameNonce((n) => n + 1);
    }
  }, [previewStatusQuery.data]);

  const previewLogsQuery = useQuery({
    queryKey: ['project-preview-logs', selectedId],
    queryFn: () =>
      apiRequest<{ project_id: string; logs: PreviewLogEntry[] }>(API_PATHS.projectPreviewLogs(selectedId!)),
    enabled: Boolean(selectedId && showPreviewLogs),
    refetchInterval: showPreviewLogs && previewStatusQuery.data?.status === 'running' ? 2000 : false,
  });

  const projectArchitectureQuery = useQuery({
    queryKey: ['project-architecture', selectedId],
    queryFn: () => apiRequest<ProjectArchitectureResponse>(API_PATHS.projectArchitecture(selectedId!)),
    enabled: Boolean(selectedId && architectureOpenFor === selectedId),
  });

  const projects = toList<ProjectItem>(projectsQuery.data);
  const files = toList<WorkspaceFile>(filesQuery.data);
  const folders = foldersQuery.data?.folders || [];

  useEffect(() => {
    if (projects.length > 0 && selectedId && !projects.some((p) => p.project_id === selectedId)) {
      setSelectedId(projects[0].project_id);
      setOpenFile(null);
    } else if (projects.length > 0 && !selectedId) {
      setSelectedId(projects[0].project_id);
    }
  }, [projects, selectedId]);

  const createMutation = useMutation({
    mutationFn: (payload: { name: string; description: string }) =>
      apiRequest<{ project_id: string; label: string }>(API_PATHS.projects, {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    onSuccess: (created) => {
      setNewName('');
      setNewDescription('');
      setFormError(null);
      setTrashNotice(null);
      setSelectedId(created.project_id);
      setOpenFile(null);
      setSearchParams({ project: created.project_id });
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
    },
    onError: (err) => {
      setFormError(err instanceof Error ? err.message : 'Failed to create project');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (projectId: string) =>
      apiRequest(API_PATHS.projectDelete(projectId), { method: 'DELETE' }),
    onSuccess: (_res, deletedId) => {
      const deletedProject = projects.find((p) => p.project_id === deletedId);
      setConfirmDeleteId(null);
      setTrashNotice(
        `Moved "${deletedProject?.label || deletedId}" to Trash. You can restore or permanently delete it from Settings.`
      );
      if (selectedId === deletedId) {
        setSelectedId(null);
        setOpenFile(null);
      }
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
      void queryClient.invalidateQueries({ queryKey: ['projects-trash'] });
    },
  });

  const saveFileMutation = useMutation({
    mutationFn: ({ targetProject, name, content }: { targetProject: string; name: string; content: string }) =>
      apiRequest(API_PATHS.projectFileSave(targetProject), {
        method: 'POST',
        body: JSON.stringify({ name, content }),
      }),
    onSuccess: (_res, vars) => {
      setFileError(null);
      setShowNewFileForm(false);
      setNewFileName('');
      setNewFileContent('');
      setIsEditingOpenFile(false);
      setOpenFile(vars.name);
      void queryClient.invalidateQueries({ queryKey: ['project-files', vars.targetProject] });
      void queryClient.invalidateQueries({ queryKey: ['project-folders', vars.targetProject] });
      void queryClient.invalidateQueries({ queryKey: ['project-file-content', vars.targetProject, vars.name] });
      void queryClient.invalidateQueries({ queryKey: ['project-preview-status', vars.targetProject] });
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
      setPreviewFrameNonce((n) => n + 1);
    },
    onError: (err) => {
      setFileError(err instanceof Error ? err.message : 'Failed to save file');
    },
  });

  const createFolderMutation = useMutation({
    mutationFn: ({ targetProject, folderPath }: { targetProject: string; folderPath: string }) =>
      apiRequest<{ status: string; folder: string; folders: string[] }>(
        API_PATHS.projectFolderCreate(targetProject),
        {
          method: 'POST',
          body: JSON.stringify({ path: folderPath }),
        }
      ),
    onSuccess: (_res, vars) => {
      setFolderError(null);
      setShowNewFolderForm(false);
      setNewFolderName('');
      void queryClient.invalidateQueries({ queryKey: ['project-folders', vars.targetProject] });
    },
    onError: (err) => {
      setFolderError(err instanceof Error ? err.message : 'Failed to create folder');
    },
  });

  const renameFileMutation = useMutation({
    mutationFn: ({ targetProject, oldName, newName }: { targetProject: string; oldName: string; newName: string }) =>
      apiRequest<{ old_name?: string; name: string }>(API_PATHS.projectFileRename(targetProject), {
        method: 'PATCH',
        body: JSON.stringify({ old_name: oldName, new_name: newName }),
      }),
    onSuccess: (res, vars) => {
      setRenameError(null);
      setRenamingFile(null);
      setRenameTargetName('');
      if (openFile === vars.oldName) {
        setOpenFile(res.name || vars.newName);
        setSearchParams({ project: vars.targetProject, file: res.name || vars.newName });
      }
      void queryClient.invalidateQueries({ queryKey: ['project-files', vars.targetProject] });
      void queryClient.invalidateQueries({ queryKey: ['project-folders', vars.targetProject] });
      void queryClient.invalidateQueries({ queryKey: ['project-preview-status', vars.targetProject] });
    },
    onError: (err) => {
      setRenameError(err instanceof Error ? err.message : 'Failed to rename file');
    },
  });

  const deleteFileMutation = useMutation({
    mutationFn: ({ targetProject, filename }: { targetProject: string; filename: string }) =>
      apiRequest(API_PATHS.projectFileDelete(targetProject, filename), { method: 'DELETE' }),
    onSuccess: (_res, vars) => {
      if (openFile === vars.filename) {
        setOpenFile(null);
        setIsEditingOpenFile(false);
      }
      void queryClient.invalidateQueries({ queryKey: ['project-files', vars.targetProject] });
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
      void queryClient.invalidateQueries({ queryKey: ['project-preview-status', vars.targetProject] });
    },
  });

  const startPreviewMutation = useMutation({
    mutationFn: (projectId: string) =>
      apiRequest<PreviewStatusResponse>(API_PATHS.projectPreviewStart(projectId), { method: 'POST' }),
    onSuccess: (statusData, projectId) => {
      setPreviewError(null);
      setPreviewOpenFor(projectId);
      setPreviewFrameNonce((n) => n + 1);
      queryClient.setQueryData(['project-preview-status', projectId], statusData);
    },
    onError: (err, projectId) => {
      setPreviewOpenFor(projectId);
      setPreviewError(err instanceof Error ? err.message : 'Unable to start live preview');
      void queryClient.invalidateQueries({ queryKey: ['project-preview-status', projectId] });
    },
  });

  const stopPreviewMutation = useMutation({
    mutationFn: (projectId: string) =>
      apiRequest<PreviewStatusResponse>(API_PATHS.projectPreviewStop(projectId), { method: 'POST' }),
    onSuccess: (statusData, projectId) => {
      setPreviewError(null);
      queryClient.setQueryData(['project-preview-status', projectId], statusData);
    },
    onError: (err) => {
      setPreviewError(err instanceof Error ? err.message : 'Failed to stop preview');
    },
  });

  const restartPreviewMutation = useMutation({
    mutationFn: (projectId: string) =>
      apiRequest<PreviewStatusResponse>(API_PATHS.projectPreviewRestart(projectId), { method: 'POST' }),
    onSuccess: (statusData, projectId) => {
      setPreviewError(null);
      setPreviewOpenFor(projectId);
      setPreviewFrameNonce((n) => n + 1);
      queryClient.setQueryData(['project-preview-status', projectId], statusData);
    },
    onError: (err) => {
      setPreviewError(err instanceof Error ? err.message : 'Failed to restart preview');
    },
  });

  const syncArchitectureMutation = useMutation({
    mutationFn: (projectId: string) =>
      apiRequest<ProjectArchitectureResponse>(API_PATHS.projectArchitecture(projectId), {
        method: 'POST',
        body: JSON.stringify({}),
      }),
    onSuccess: (data, projectId) => {
      queryClient.setQueryData(['project-architecture', projectId], data);
      void queryClient.invalidateQueries({ queryKey: ['project-files', projectId] });
      void queryClient.invalidateQueries({ queryKey: ['project-folders', projectId] });
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
    },
  });

  const handleViewArchitecture = (projectId: string) => {
    setSelectedId(projectId);
    setArchitectureOpenFor(projectId);
    setSearchParams({ project: projectId, architecture: '1' });
    window.setTimeout(() => {
      archSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 120);
  };

  const selectedProject = projects.find((p) => p.project_id === selectedId) || null;
  const previewStatus = previewStatusQuery.data || null;
  const isPreviewPanelVisible = Boolean(
    selectedProject && (previewOpenFor === selectedProject.project_id || previewStatus?.status === 'running')
  );
  const previewPath =
    previewStatus?.status === 'running' && previewStatus.preview_url
      ? previewStatus.preview_url
      : null;
  const previewAbsoluteUrl = previewPath ? `${apiBaseUrl}${previewPath}` : null;
  const previewOriginDisplay = previewPath
    ? `${apiBaseUrl || (typeof window !== 'undefined' ? window.location.origin : '')}${previewPath}`
    : null;

  const handleRunProject = (projectId: string) => {
    setSelectedId(projectId);
    setOpenFile(null);
    setIsEditingOpenFile(false);
    setZipError(null);
    setZipNotice(null);
    setPreviewError(null);
    setPreviewOpenFor(projectId);
    setSearchParams({ project: projectId });
    startPreviewMutation.mutate(projectId);
    window.setTimeout(() => {
      previewSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 80);
  };

  const handleExportZip = async (project: ProjectItem) => {
    if (exportingZip) return;
    setExportingZip(true);
    setZipError(null);
    setZipNotice(null);
    try {
      const result = await exportProjectZip(project.project_id, project.label);
      const countText = result.fileCount ? `${result.fileCount} files, ` : '';
      setZipNotice(`Downloaded ${result.filename} (${countText}${formatBytes(result.size)}).`);
    } catch (err) {
      setZipError(err instanceof Error ? err.message : 'Failed to export ZIP archive');
    } finally {
      setExportingZip(false);
    }
  };

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) {
      setFormError('Project name is required.');
      return;
    }
    createMutation.mutate({ name: newName.trim(), description: newDescription.trim() });
  };

  const handleRefresh = () => {
    void projectsQuery.refetch();
    if (selectedId) {
      void filesQuery.refetch();
      void foldersQuery.refetch();
      void previewStatusQuery.refetch();
    }
  };

  let parsedJsonPreview: unknown = null;
  if (openFile?.toLowerCase().endsWith('.json') && typeof fileContentQuery.data === 'string') {
    try {
      parsedJsonPreview = JSON.parse(fileContentQuery.data);
    } catch {
      parsedJsonPreview = null;
    }
  }

  return (
    <div className="space-y-6">
      {/* Create Project */}
      <section className="rounded-lg border border-slate-800/90 bg-[#0F1623] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">Create Workspace Project</h2>
            <p className="text-xs text-slate-400">
              Organize your files and tasks inside a dedicated project workspace.
            </p>
          </div>
          <button
            type="button"
            onClick={handleRefresh}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-700 bg-slate-800/70 hover:bg-slate-800 text-xs text-slate-200"
          >
            <IconRotateCcw className={`w-3.5 h-3.5 ${projectsQuery.isFetching ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        <form onSubmit={handleCreate} className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
          <div className="sm:col-span-4">
            <label className="block text-xs text-slate-400 mb-1">Project Name</label>
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="e.g. Inventory API"
              className="w-full rounded-md bg-[#090D16] border border-slate-800 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
            />
          </div>
          <div className="sm:col-span-5">
            <label className="block text-xs text-slate-400 mb-1">Description</label>
            <input
              type="text"
              value={newDescription}
              onChange={(e) => setNewDescription(e.target.value)}
              placeholder="Optional scope or stack notes"
              className="w-full rounded-md bg-[#090D16] border border-slate-800 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
            />
          </div>
          <div className="sm:col-span-3">
            <button
              type="submit"
              disabled={createMutation.isPending}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 font-semibold text-xs transition-colors"
            >
              <IconPlus className="w-3.5 h-3.5" />
              {createMutation.isPending ? 'Creating…' : 'Create Project'}
            </button>
          </div>
        </form>

        {formError ? <p className="text-xs text-rose-400">{formError}</p> : null}
        {trashNotice ? (
          <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-amber-200">{trashNotice}</span>
            <Link to="/settings#trash" className="text-sky-300 hover:underline font-medium">
              Open Settings → Trash
            </Link>
          </div>
        ) : null}
      </section>

      {projectsQuery.isError ? (
        <ErrorBanner
          title="Failed to load projects"
          message={`${projectsQuery.error instanceof Error ? projectsQuery.error.message : 'Unable to reach workspace service'} (${apiBaseUrl || 'same-origin /api/v1'})`}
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
          onRetry={() => void projectsQuery.refetch()}
        />
      ) : null}

      {/* Main Split: Active Projects + Workspace File Browser */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <section className="xl:col-span-5 rounded-lg border border-slate-800/90 bg-[#0F1623] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-100">Active Projects</h2>
            <span className="text-xs font-mono tabular-nums text-slate-400">
              {projectsQuery.isSuccess ? `${projects.length} total` : '—'}
            </span>
          </div>

          {projectsQuery.isLoading ? (
            <div className="space-y-2">
              <div className="h-20 rounded bg-slate-800/40 animate-pulse" />
              <div className="h-20 rounded bg-slate-800/40 animate-pulse" />
            </div>
          ) : projects.length === 0 ? (
            <EmptyState
              title="No projects created yet."
              description="Create a project workspace above or restore a deleted workspace from Settings → Trash."
            />
          ) : (
            <div className="space-y-2.5">
              {projects.map((p) => {
                const isSelected = p.project_id === selectedId;
                const isConfirming = confirmDeleteId === p.project_id;
                return (
                  <div
                    key={p.project_id}
                    className={`rounded-md border p-3.5 transition-colors ${
                      isSelected
                        ? 'bg-[#141E30] border-sky-500/60'
                        : 'bg-[#0B101B] border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <IconFolder className="w-4 h-4 text-sky-400 shrink-0" />
                          <h3 className="text-sm font-semibold text-slate-100 truncate">
                            {p.label}
                          </h3>
                        </div>
                      </div>
                      <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                        {p.file_count ?? 0} files
                      </span>
                    </div>

                    {p.description ? (
                      <p className="mt-2 text-xs text-slate-300">{p.description}</p>
                    ) : null}

                    {p.created_at ? (
                      <p className="mt-1.5 text-[11px] font-mono tabular-nums text-slate-500">
                        Created {formatDateTime(p.created_at)}
                      </p>
                    ) : null}

                    <div className="mt-3 pt-2.5 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleRunProject(p.project_id)}
                          disabled={startPreviewMutation.isPending && previewOpenFor === p.project_id}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/40 hover:bg-emerald-500/25 whitespace-nowrap shrink-0 transition-colors"
                        >
                          <IconPlay className="w-3 h-3" />
                          Run Project
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedId(p.project_id);
                            setOpenFile(null);
                            setIsEditingOpenFile(false);
                            setZipError(null);
                            setZipNotice(null);
                            setPreviewError(null);
                            setSearchParams({ project: p.project_id });
                          }}
                          className={`px-2.5 py-1 rounded text-xs font-medium border whitespace-nowrap shrink-0 transition-colors ${
                            isSelected
                              ? 'bg-sky-500 text-slate-950 border-sky-400'
                              : 'bg-slate-800/80 text-slate-200 border-slate-700 hover:bg-slate-700'
                          }`}
                        >
                          View Files
                        </button>
                        <button
                          type="button"
                          onClick={() => handleViewArchitecture(p.project_id)}
                          className={`px-2 py-1 rounded text-xs border whitespace-nowrap shrink-0 transition-colors ${
                            architectureOpenFor === p.project_id
                              ? 'bg-teal-500/20 text-teal-200 border-teal-500/50 font-medium'
                              : 'text-teal-300 border-teal-500/30 bg-teal-500/5 hover:bg-teal-500/15'
                          }`}
                        >
                          Architecture
                        </button>
                        <button
                          type="button"
                          onClick={() => navigate(`/tasks?project=${encodeURIComponent(p.project_id)}`)}
                          className="px-2 py-1 rounded text-xs text-slate-300 border border-slate-800 bg-[#090D16] hover:border-slate-700 hover:text-slate-100 whitespace-nowrap shrink-0"
                        >
                          Tasks
                        </button>
                        <button
                          type="button"
                          onClick={() => navigate(`/timeline?project=${encodeURIComponent(p.project_id)}`)}
                          className="px-2 py-1 rounded text-xs text-slate-300 border border-slate-800 bg-[#090D16] hover:border-slate-700 hover:text-slate-100 whitespace-nowrap shrink-0"
                        >
                          Timeline
                        </button>
                        <button
                          type="button"
                          onClick={() => navigate(`/memory?project=${encodeURIComponent(p.project_id)}`)}
                          className="px-2 py-1 rounded text-xs text-slate-300 border border-slate-800 bg-[#090D16] hover:border-slate-700 hover:text-slate-100 whitespace-nowrap shrink-0"
                        >
                          Memory
                        </button>
                      </div>

                      {isConfirming ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={deleteMutation.isPending}
                            onClick={() => deleteMutation.mutate(p.project_id)}
                            className="px-2 py-1 rounded text-[11px] font-medium bg-rose-500/20 text-rose-300 border border-rose-500/40 hover:bg-rose-500/30"
                          >
                            Move to Trash
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2 py-1 rounded text-[11px] text-slate-400 hover:text-slate-200"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(p.project_id)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded text-xs text-slate-400 hover:text-rose-400 transition-colors"
                        >
                          <IconTrash className="w-3.5 h-3.5" />
                          Delete
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* File Browser & Content Preview */}
        <section className="xl:col-span-7 rounded-lg border border-slate-800/90 bg-[#0F1623] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">
                {selectedProject ? `Workspace Files — ${selectedProject.label}` : 'Workspace File Browser'}
              </h2>
              {!selectedProject ? (
                <p className="text-xs text-slate-500">Select a project to inspect files</p>
              ) : null}
            </div>
            {selectedProject ? (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleRunProject(selectedProject.project_id)}
                  disabled={startPreviewMutation.isPending}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-emerald-500/50 bg-emerald-500/15 hover:bg-emerald-500/25 disabled:opacity-50 text-xs font-semibold text-emerald-300 whitespace-nowrap shrink-0"
                >
                  <IconPlay className="w-3 h-3" />
                  Run Project
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowNewFolderForm((v) => !v);
                    setFolderError(null);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-700 bg-slate-800/80 hover:bg-slate-700 text-xs text-slate-200 whitespace-nowrap shrink-0"
                >
                  <IconFolder className="w-3.5 h-3.5 text-sky-400" />
                  New Folder
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowNewFileForm((v) => !v);
                    setFileError(null);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-700 bg-slate-800/80 hover:bg-slate-700 text-xs text-slate-200 whitespace-nowrap shrink-0"
                >
                  <IconPlus className="w-3.5 h-3.5 text-sky-400" />
                  New File
                </button>
                <button
                  type="button"
                  disabled={exportingZip}
                  onClick={() => void handleExportZip(selectedProject)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-700 bg-slate-800/80 hover:bg-slate-700 disabled:opacity-50 text-xs text-slate-200 whitespace-nowrap shrink-0"
                >
                  <IconDownload className="w-3.5 h-3.5 text-sky-400" />
                  {exportingZip ? 'Exporting…' : 'Export ZIP'}
                </button>
                <button
                  type="button"
                  onClick={() => handleViewArchitecture(selectedProject.project_id)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded border text-xs whitespace-nowrap shrink-0 transition-colors ${
                    architectureOpenFor === selectedProject.project_id
                      ? 'border-teal-500/60 bg-teal-500/20 text-teal-200 font-medium'
                      : 'border-teal-500/40 bg-teal-500/10 hover:bg-teal-500/20 text-teal-300'
                  }`}
                >
                  Architecture
                </button>
                <button
                  type="button"
                  onClick={() => navigate(`/timeline?project=${encodeURIComponent(selectedProject.project_id)}`)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-700 bg-slate-800/80 hover:bg-slate-700 text-xs text-slate-200 whitespace-nowrap shrink-0"
                >
                  History
                </button>
                <button
                  type="button"
                  onClick={() => navigate(`/memory?project=${encodeURIComponent(selectedProject.project_id)}`)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-700 bg-slate-800/80 hover:bg-slate-700 text-xs text-slate-200 whitespace-nowrap shrink-0"
                >
                  Notes
                </button>
                <button
                  type="button"
                  onClick={() => navigate(`/tasks?project=${encodeURIComponent(selectedProject.project_id)}`)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-xs whitespace-nowrap shrink-0"
                >
                  <IconPlay className="w-3 h-3" />
                  Run Task
                </button>
              </div>
            ) : null}
          </div>

          {zipError ? (
            <ErrorBanner
              title="ZIP Export Unavailable"
              message={zipError}
            />
          ) : null}
          {zipNotice ? (
            <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-xs text-emerald-200">
              {zipNotice}
            </div>
          ) : null}

          {showNewFolderForm && selectedId ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!newFolderName.trim()) {
                  setFolderError('Folder path is required.');
                  return;
                }
                createFolderMutation.mutate({
                  targetProject: selectedId,
                  folderPath: newFolderName.trim(),
                });
              }}
              className="rounded-md border border-slate-800 bg-[#0B101B] p-4 space-y-3"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-200">Create Workspace Folder</span>
                <button
                  type="button"
                  onClick={() => setShowNewFolderForm(false)}
                  className="text-xs text-slate-400 hover:text-slate-200"
                >
                  Close
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  placeholder="e.g. docs or src/modules"
                  className="flex-1 min-w-[200px] rounded bg-[#090D16] border border-slate-800 px-3 py-1.5 text-xs font-mono text-slate-100"
                />
                <button
                  type="submit"
                  disabled={createFolderMutation.isPending}
                  className="px-3 py-1.5 rounded bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-xs whitespace-nowrap"
                >
                  {createFolderMutation.isPending ? 'Creating…' : 'Create Folder'}
                </button>
              </div>
              {folderError ? <p className="text-xs text-rose-400 font-mono">{folderError}</p> : null}
            </form>
          ) : null}

          {showNewFileForm && selectedId ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!newFileName.trim()) {
                  setFileError('Filename is required.');
                  return;
                }
                saveFileMutation.mutate({
                  targetProject: selectedId,
                  name: newFileName.trim(),
                  content: newFileContent,
                });
              }}
              className="rounded-md border border-slate-800 bg-[#0B101B] p-4 space-y-3"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-200">Create Workspace File</span>
                <button
                  type="button"
                  onClick={() => setShowNewFileForm(false)}
                  className="text-xs text-slate-400 hover:text-slate-200"
                >
                  Close
                </button>
              </div>
              <input
                type="text"
                value={newFileName}
                onChange={(e) => setNewFileName(e.target.value)}
                placeholder="e.g. index.html or docs/ARCHITECTURE.md"
                className="w-full rounded bg-[#090D16] border border-slate-800 px-3 py-1.5 text-xs font-mono text-slate-100"
              />
              <textarea
                rows={5}
                value={newFileContent}
                onChange={(e) => setNewFileContent(e.target.value)}
                placeholder="Enter file contents…"
                className="w-full rounded bg-[#090D16] border border-slate-800 px-3 py-2 text-xs font-mono text-slate-100"
              />
              {fileError ? <p className="text-xs text-rose-400 font-mono">{fileError}</p> : null}
              <button
                type="submit"
                disabled={saveFileMutation.isPending}
                className="px-3 py-1.5 rounded bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-xs"
              >
                {saveFileMutation.isPending ? 'Saving…' : 'Save File'}
              </button>
            </form>
          ) : null}

          {!selectedId ? (
            <EmptyState
              title="No workspace selected"
              description="Click View Files on any project card to browse its generated files."
            />
          ) : filesQuery.isLoading ? (
            <div className="space-y-2">
              <div className="h-10 rounded bg-slate-800/40 animate-pulse" />
              <div className="h-10 rounded bg-slate-800/40 animate-pulse" />
            </div>
          ) : filesQuery.isError ? (
            <ErrorBanner
              title="Failed to load project files"
              message={filesQuery.error instanceof Error ? filesQuery.error.message : 'Unable to query workspace'}
              onRetry={() => void filesQuery.refetch()}
            />
          ) : files.length === 0 && folders.length === 0 ? (
            <EmptyState
              title="This project has no files yet."
              description="Run a multi-agent task targeting this project—or click New File above—to create code, tests, and specifications."
            />
          ) : (
            <div className="space-y-4">
              {folders.length > 0 ? (
                <div className="flex flex-wrap items-center gap-2 rounded-md border border-slate-800/80 bg-[#0B101B] px-3 py-2">
                  <span className="text-[11px] font-medium text-slate-400">Folders:</span>
                  {folders.map((folder) => (
                    <button
                      key={folder}
                      type="button"
                      onClick={() => {
                        setNewFileName(`${folder}/`);
                        setShowNewFileForm(true);
                        setFileError(null);
                      }}
                      title={`Create file inside ${folder}/`}
                      className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-slate-800/80 hover:bg-slate-700 border border-slate-700/80 text-[11px] font-mono text-sky-300 transition-colors"
                    >
                      <IconFolder className="w-3 h-3 text-sky-400" />
                      {folder}/
                    </button>
                  ))}
                </div>
              ) : null}

              {files.length === 0 ? (
                <p className="text-xs text-slate-400">
                  Workspace folders are ready. Click a folder above or click New File to add files.
                </p>
              ) : null}

              {files.length > 0 ? (
                <div className="divide-y divide-slate-800/80 rounded-md border border-slate-800 bg-[#0B101B]">
                {files.map((file) => {
                  const isFileOpen = openFile === file.name;
                  const isRenaming = renamingFile === file.name;
                  const Icon = isCodeFile(file.name) ? IconFileCode : IconFileText;
                  return (
                    <div
                      key={file.name}
                      className={`px-3.5 py-2.5 transition-colors space-y-2 ${
                        isFileOpen ? 'bg-sky-500/10' : 'hover:bg-slate-800/40'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-3">
                        <button
                          type="button"
                          onClick={() => {
                            setOpenFile(file.name);
                            setIsEditingOpenFile(false);
                            setSearchParams({ project: selectedId, file: file.name });
                          }}
                          className="flex-1 min-w-0 flex items-center gap-2.5 text-left"
                        >
                          <Icon className="w-4 h-4 text-sky-400 shrink-0" />
                          <span className="text-xs font-mono text-slate-100 truncate">{file.name}</span>
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-slate-400">
                            {getFileTypeLabel(file.name)}
                          </span>
                        </button>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-[11px] font-mono tabular-nums text-slate-500">
                            {formatBytes(file.size)}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setRenamingFile(isRenaming ? null : file.name);
                              setRenameTargetName(file.name);
                              setRenameError(null);
                            }}
                            className="px-1.5 py-0.5 rounded border border-slate-800 bg-[#090D16] hover:border-slate-700 text-[10px] text-slate-300"
                            title={`Rename ${file.name}`}
                          >
                            Rename
                          </button>
                          <a
                            href={`${getApiBaseUrl()}${API_PATHS.projectFileContent(selectedId, file.name, true)}`}
                            download={file.name}
                            className="p-1 text-slate-400 hover:text-slate-100"
                            title={`Download ${file.name}`}
                          >
                            <IconDownload className="w-3.5 h-3.5" />
                          </a>
                          <button
                            type="button"
                            onClick={() =>
                              deleteFileMutation.mutate({ targetProject: selectedId, filename: file.name })
                            }
                            className="p-1 text-slate-500 hover:text-rose-400"
                            title={`Delete ${file.name}`}
                          >
                            <IconTrash className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                      {isRenaming ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            if (!renameTargetName.trim()) {
                              setRenameError('New filename is required.');
                              return;
                            }
                            renameFileMutation.mutate({
                              targetProject: selectedId,
                              oldName: file.name,
                              newName: renameTargetName.trim(),
                            });
                          }}
                          className="flex flex-wrap items-center gap-2 pt-1"
                        >
                          <input
                            type="text"
                            value={renameTargetName}
                            onChange={(e) => setRenameTargetName(e.target.value)}
                            className="flex-1 min-w-[180px] rounded bg-[#090D16] border border-slate-700 px-2.5 py-1 text-xs font-mono text-slate-100 focus:outline-none focus:border-sky-500"
                          />
                          <button
                            type="submit"
                            disabled={renameFileMutation.isPending}
                            className="px-2.5 py-1 rounded bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-[11px]"
                          >
                            {renameFileMutation.isPending ? 'Saving…' : 'Save Name'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setRenamingFile(null);
                              setRenameError(null);
                            }}
                            className="px-2 py-1 text-[11px] text-slate-400 hover:text-slate-200"
                          >
                            Cancel
                          </button>
                          {renameError ? <p className="w-full text-[11px] text-rose-400 font-mono">{renameError}</p> : null}
                        </form>
                      ) : null}
                    </div>
                  );
                })}
                </div>
              ) : null}

              {openFile ? (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-mono text-slate-300">
                      Preview: <span className="text-sky-400">{openFile}</span>
                    </span>
                    {!isBinaryZipOpen && typeof fileContentQuery.data === 'string' ? (
                      <button
                        type="button"
                        onClick={() => {
                          if (!isEditingOpenFile) {
                            setEditBuffer(fileContentQuery.data || '');
                            setIsEditingOpenFile(true);
                          } else {
                            setIsEditingOpenFile(false);
                          }
                        }}
                        className="px-2.5 py-1 rounded border border-slate-700 bg-slate-800/70 hover:bg-slate-800 text-[11px] text-slate-200"
                      >
                        {isEditingOpenFile ? 'Cancel Edit' : 'Edit File'}
                      </button>
                    ) : null}
                  </div>
                  {isBinaryZipOpen ? (
                    <div className="rounded-md border border-slate-800 bg-[#090D16] p-4 flex flex-wrap items-center justify-between gap-3">
                      <p className="text-xs text-slate-300">
                        Binary ZIP archive (<span className="font-mono text-sky-400">{openFile}</span>) ready to download and extract.
                      </p>
                      <a
                        href={`${getApiBaseUrl()}${API_PATHS.projectFileContent(selectedId, openFile, true)}`}
                        download={openFile.split('/').pop() || openFile}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-xs whitespace-nowrap shrink-0"
                      >
                        <IconDownload className="w-3.5 h-3.5" />
                        Download Archive
                      </a>
                    </div>
                  ) : fileContentQuery.isLoading ? (
                    <div className="h-40 rounded bg-slate-800/40 animate-pulse" />
                  ) : fileContentQuery.isError ? (
                    <ErrorBanner
                      title="Failed to read file content"
                      message={fileContentQuery.error instanceof Error ? fileContentQuery.error.message : 'Unable to fetch file'}
                      onRetry={() => void fileContentQuery.refetch()}
                    />
                  ) : isEditingOpenFile ? (
                    <div className="space-y-2">
                      <textarea
                        rows={12}
                        value={editBuffer}
                        onChange={(e) => setEditBuffer(e.target.value)}
                        className="w-full rounded-md bg-[#060911] border border-slate-700 p-3 text-xs font-mono text-slate-200 leading-relaxed focus:outline-none focus:border-sky-500"
                      />
                      <button
                        type="button"
                        disabled={saveFileMutation.isPending}
                        onClick={() =>
                          saveFileMutation.mutate({
                            targetProject: selectedId,
                            name: openFile,
                            content: editBuffer,
                          })
                        }
                        className="px-3 py-1.5 rounded bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-xs"
                      >
                        {saveFileMutation.isPending ? 'Saving…' : 'Save Changes'}
                      </button>
                    </div>
                  ) : (
                    <JsonView
                      data={parsedJsonPreview !== null ? parsedJsonPreview : (fileContentQuery.data ?? '')}
                      maxHeight="max-h-96"
                    />
                  )}
                </div>
              ) : (
                <p className="text-xs text-slate-500">Select any file above to inspect or edit its contents.</p>
              )}
            </div>
          )}
        </section>
      </div>

      {/* Live Project Preview Workspace */}
      {isPreviewPanelVisible && selectedProject ? (
        <section
          ref={previewSectionRef}
          className="rounded-lg border border-slate-800/90 bg-[#0F1623] p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80 pb-3">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2.5">
                <IconGlobe className="w-4 h-4 text-sky-400 shrink-0" />
                <h2 className="text-sm font-semibold text-slate-100 truncate">
                  Live Project Preview — {selectedProject.label}
                </h2>
                <span
                  className={`text-xs font-mono font-semibold ${
                    previewStatus?.status === 'running' ? 'text-emerald-400' : 'text-amber-300'
                  }`}
                >
                  {previewStatus?.status === 'running' ? 'Running' : 'Stopped'}
                </span>
                {(previewStatus?.stack_type || previewStatus?.project_type) ? (
                  <span className="text-[11px] font-mono text-slate-400">
                    ({previewStatus.stack_type || previewStatus.project_type}
                    {previewStatus.port ? ` · port ${previewStatus.port}` : ''} · {previewStatus.entry_file}
                    {previewStatus.preview_version ? ` · v${previewStatus.preview_version}` : ''})
                  </span>
                ) : null}
              </div>
              {previewOriginDisplay ? (
                <p className="text-xs font-mono text-slate-400 truncate">
                  Preview URL: <span className="text-sky-400">{previewOriginDisplay}</span>
                </p>
              ) : (
                <p className="text-xs text-slate-400">
                  {previewStatus?.reason || 'Isolated preview runtime confined strictly to project workspace.'}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {previewStatus?.status !== 'running' ? (
                <button
                  type="button"
                  disabled={startPreviewMutation.isPending}
                  onClick={() => startPreviewMutation.mutate(selectedProject.project_id)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-semibold text-xs whitespace-nowrap shrink-0"
                >
                  <IconPlay className="w-3.5 h-3.5" />
                  Run
                </button>
              ) : (
                <button
                  type="button"
                  disabled={stopPreviewMutation.isPending}
                  onClick={() => stopPreviewMutation.mutate(selectedProject.project_id)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-rose-500/40 bg-rose-500/15 hover:bg-rose-500/25 disabled:opacity-50 text-rose-200 font-semibold text-xs whitespace-nowrap shrink-0"
                >
                  <IconSquare className="w-3.5 h-3.5" />
                  Stop
                </button>
              )}
              <button
                type="button"
                disabled={restartPreviewMutation.isPending || !previewStatus?.entry_exists}
                onClick={() => restartPreviewMutation.mutate(selectedProject.project_id)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-slate-700 bg-slate-800/80 hover:bg-slate-700 disabled:opacity-40 text-xs text-slate-200 whitespace-nowrap shrink-0"
              >
                <IconRotateCcw className={`w-3.5 h-3.5 ${restartPreviewMutation.isPending ? 'animate-spin' : ''}`} />
                Restart
              </button>
              <button
                type="button"
                disabled={previewStatus?.status !== 'running'}
                onClick={() => setPreviewFrameNonce((n) => n + 1)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-slate-700 bg-slate-800/80 hover:bg-slate-700 disabled:opacity-40 text-xs text-slate-200 whitespace-nowrap shrink-0"
              >
                <IconRotateCcw className="w-3.5 h-3.5" />
                Refresh Preview
              </button>
              <button
                type="button"
                onClick={() => setShowPreviewLogs((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-slate-700 bg-slate-800/80 hover:bg-slate-700 text-xs text-slate-200 whitespace-nowrap shrink-0"
              >
                {showPreviewLogs ? 'Hide Logs' : 'Runtime Logs'}
              </button>
              {previewAbsoluteUrl ? (
                <a
                  href={`${previewAbsoluteUrl}${previewAbsoluteUrl.includes('?') ? '&' : '?'}v=${previewFrameNonce}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-sky-500/40 bg-sky-500/15 hover:bg-sky-500/25 text-xs font-medium text-sky-300 whitespace-nowrap shrink-0"
                >
                  <IconExternalLink className="w-3.5 h-3.5" />
                  Open Preview in New Tab
                </a>
              ) : null}
              <button
                type="button"
                onClick={() => {
                  setPreviewOpenFor(null);
                  setPreviewError(null);
                }}
                className="px-2.5 py-1.5 rounded text-xs text-slate-400 hover:text-slate-200 whitespace-nowrap shrink-0"
              >
                Hide
              </button>
            </div>
          </div>

          {previewError ? (
            <ErrorBanner
              title="Cannot Launch Live Preview"
              message={previewError}
              secondaryAction={
                <button
                  type="button"
                  onClick={() => navigate(`/tasks?project=${encodeURIComponent(selectedProject.project_id)}`)}
                  className="px-3 py-1.5 rounded bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-xs whitespace-nowrap"
                >
                  Run Task
                </button>
              }
            />
          ) : null}

          {showPreviewLogs ? (
            <div className="rounded-md border border-slate-800 bg-[#090D16] p-3 space-y-1.5">
              <div className="flex items-center justify-between text-[11px] font-mono text-slate-400">
                <span>Runtime Logs ({previewStatus?.stack_type || previewStatus?.project_type || 'preview'})</span>
                <button
                  type="button"
                  onClick={() => void previewLogsQuery.refetch()}
                  className="text-sky-400 hover:underline"
                >
                  Refresh Logs
                </button>
              </div>
              <div className="max-h-40 overflow-y-auto font-mono text-[11px] space-y-1">
                {((previewLogsQuery.data?.logs && previewLogsQuery.data.logs.length > 0)
                  ? previewLogsQuery.data.logs
                  : previewStatus?.runtime_logs || []
                ).length === 0 ? (
                  <p className="text-slate-500">No runtime log lines emitted yet.</p>
                ) : (
                  (previewLogsQuery.data?.logs || previewStatus?.runtime_logs || []).map((entry, idx) => (
                    <div
                      key={idx}
                      className={entry.stream === 'stderr' ? 'text-rose-300' : 'text-slate-300'}
                    >
                      <span className="text-slate-500">[{entry.stream || 'stdout'}]</span> {entry.message}
                    </div>
                  ))
                )}
              </div>
            </div>
          ) : null}

          {previewStatus?.status === 'running' && previewAbsoluteUrl ? (
            <div className="rounded-md border border-slate-800 bg-[#090D16] overflow-hidden">
              <iframe
                key={`${selectedProject.project_id}-${previewFrameNonce}`}
                title={`${selectedProject.label} Live Preview`}
                src={`${previewAbsoluteUrl}${previewAbsoluteUrl.includes('?') ? '&' : '?'}v=${previewFrameNonce}`}
                sandbox="allow-scripts allow-forms allow-modals allow-same-origin allow-downloads"
                className="w-full h-[520px] sm:h-[580px] border-0 bg-[#0b0f17]"
              />
            </div>
          ) : !previewError ? (
            <EmptyState
              title={
                previewStatus?.entry_exists
                  ? 'Preview session is stopped'
                  : 'Entry file index.html is missing'
              }
              description={
                previewStatus?.entry_exists
                  ? 'Click Run above to launch this workspace inside the embedded live preview frame.'
                  : previewStatus?.reason || 'Generate an HTML/CSS/JS or full-stack application to preview.'
              }
            />
          ) : null}
        </section>
      ) : null}

      {selectedProject && architectureOpenFor === selectedProject.project_id ? (
        <div ref={archSectionRef}>
          {projectArchitectureQuery.isLoading ? (
            <div className="rounded-lg border border-teal-500/30 bg-[#0F1623] p-5 space-y-3">
              <div className="h-4 w-56 rounded bg-slate-800 animate-pulse" />
              <div className="h-24 w-full rounded bg-slate-800/70 animate-pulse" />
            </div>
          ) : projectArchitectureQuery.isError ? (
            <ErrorBanner
              title="Unable to Load Project Architecture"
              message={
                projectArchitectureQuery.error instanceof Error
                  ? projectArchitectureQuery.error.message
                  : 'Architecture inspection request failed'
              }
              onRetry={() => void projectArchitectureQuery.refetch()}
            />
          ) : projectArchitectureQuery.data?.architecture ? (
            <ArchitecturePanel
              architecture={projectArchitectureQuery.data.architecture}
              projectId={selectedProject.project_id}
              heading={`Project Architecture — ${selectedProject.label}`}
              onOpenFile={(filePath) => {
                setOpenFile(filePath);
                setIsEditingOpenFile(false);
                setSearchParams({ project: selectedProject.project_id, file: filePath });
              }}
              onSyncDocs={() => syncArchitectureMutation.mutate(selectedProject.project_id)}
              isSyncingDocs={syncArchitectureMutation.isPending}
              onClose={() => {
                setArchitectureOpenFor(null);
                setSearchParams({ project: selectedProject.project_id });
              }}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
