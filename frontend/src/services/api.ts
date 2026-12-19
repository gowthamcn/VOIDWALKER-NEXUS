import { getApiBaseUrl } from '../lib/api-config';

function encodeWorkspaceFilePath(filename: string): string {
  return filename
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

export const API_PATHS = {
  health: '/api/v1/health',
  config: '/api/v1/config',
  profile: '/api/v1/profile',
  systemReset: '/api/v1/system/reset',
  projects: '/api/v1/projects',
  projectsTrash: '/api/v1/projects/trash',
  projectDelete: (projectId: string) => `/api/v1/projects/${encodeURIComponent(projectId)}`,
  projectPermanentDelete: (projectId: string) =>
    `/api/v1/projects/${encodeURIComponent(projectId)}?permanent=true`,
  projectRestore: (projectId: string) => `/api/v1/projects/${encodeURIComponent(projectId)}/restore`,
  projectExport: (projectId: string) => `/api/v1/projects/${encodeURIComponent(projectId)}/export`,
  projectArchitecture: (projectId: string) =>
    `/api/v1/projects/${encodeURIComponent(projectId)}/architecture`,
  projectPreviewStatus: (projectId: string) =>
    `/api/v1/projects/${encodeURIComponent(projectId)}/preview/status`,
  projectPreviewStart: (projectId: string) =>
    `/api/v1/projects/${encodeURIComponent(projectId)}/preview/start`,
  projectPreviewStop: (projectId: string) =>
    `/api/v1/projects/${encodeURIComponent(projectId)}/preview/stop`,
  projectPreviewRestart: (projectId: string) =>
    `/api/v1/projects/${encodeURIComponent(projectId)}/preview/restart`,
  projectPreviewLogs: (projectId: string) =>
    `/api/v1/projects/${encodeURIComponent(projectId)}/preview/logs`,
  projectPreviewApp: (projectId: string, cacheBust?: number) =>
    `/api/v1/projects/${encodeURIComponent(projectId)}/preview/app/${cacheBust ? `?v=${cacheBust}` : ''}`,
  projectFolders: (projectId: string) => `/api/v1/projects/${encodeURIComponent(projectId)}/folders`,
  projectFolderCreate: (projectId: string) => `/api/v1/projects/${encodeURIComponent(projectId)}/folders`,
  projectFiles: (projectId: string) => `/api/v1/projects/${encodeURIComponent(projectId)}/files`,
  projectFileSave: (projectId: string) => `/api/v1/projects/${encodeURIComponent(projectId)}/files`,
  projectFileRename: (projectId: string) => `/api/v1/projects/${encodeURIComponent(projectId)}/files/rename`,
  projectFileContent: (projectId: string, filename: string, download = false) =>
    `/api/v1/projects/${encodeURIComponent(projectId)}/files/${encodeWorkspaceFilePath(filename)}${download ? '?download=1' : ''}`,
  projectFileDelete: (projectId: string, filename: string) =>
    `/api/v1/projects/${encodeURIComponent(projectId)}/files/${encodeWorkspaceFilePath(filename)}`,
  tasks: '/api/v1/tasks',
  taskById: (taskId: string) => `/api/v1/tasks/${encodeURIComponent(taskId)}`,
  taskCancel: (taskId: string) => `/api/v1/tasks/${encodeURIComponent(taskId)}/cancel`,
  taskRetry: (taskId: string) => `/api/v1/tasks/${encodeURIComponent(taskId)}/retry`,
  agents: '/api/v1/agents',
  tools: '/api/v1/tools',
  timeline: '/api/v1/timeline',
  approvals: '/api/v1/approvals',
  approvalsApprove: '/api/v1/approvals/approve',
  approvalsModify: '/api/v1/approvals/modify',
  approvalsReject: '/api/v1/approvals/reject',
  debugging: '/api/v1/debugging',
  memory: '/api/v1/memory',
  memorySearch: '/api/v1/memory/search',
  memoryIndex: '/api/v1/memory/index',
  memoryDelete: (docId: string) => `/api/v1/memory/${encodeURIComponent(docId)}`,
  sseGlobal: '/api/v1/sse',
  sseTask: (taskId: string) => `/api/v1/sse/${encodeURIComponent(taskId)}`,
};

export interface ArchitecturePreview {
  project_id: string;
  title: string;
  architecture_style: string;
  summary: string;
  tech_stack: {
    frontend: string;
    backend: string;
    database: string;
    testing: string;
    deployment?: string;
  };
  needs_backend_api: boolean;
  needs_database: boolean;
  system_diagram: string;
  component_diagram?: string;
  sequence_diagram?: string;
  er_diagram?: string;
  deployment_diagram?: string;
  modules?: Array<{ name: string; purpose: string; deps: string }>;
  endpoints?: Array<{ method: string; path: string; purpose: string }>;
  entities?: Array<{ name: string; pk: string; fields: string[]; rels: string }>;
  folder_structure: string[];
  actual_files?: string[];
  doc_files: string[];
  modification_feedback?: string | null;
}

export interface ProjectArchitectureResponse {
  project_id: string;
  project_name: string;
  has_docs: boolean;
  architecture: ArchitecturePreview;
  architecture_review?: {
    passed: boolean;
    score: number;
    checks: Array<{ name: string; passed: boolean; detail: string }>;
    findings?: string[];
  } | null;
}

export async function apiRequest<T = unknown>(
  path: string,
  options: RequestInit & { responseType?: 'json' | 'text'; timeoutMs?: number } = {}
): Promise<T> {
  const baseUrl = getApiBaseUrl();
  const { responseType = 'json', timeoutMs = 15000, headers, signal, ...rest } = options;

  const controller = new AbortController();
  let timedOut = false;
  const onExternalAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      controller.abort();
    } else {
      signal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  const timer = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  let res: Response;
  try {
    res = await fetch(`${baseUrl}${path}`, {
      ...rest,
      signal: controller.signal,
      headers: {
        ...(rest.body && !(rest.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
    });
  } catch (err) {
    if (timedOut) {
      throw new Error('Request timed out — check backend availability');
    }
    throw err instanceof Error ? err : new Error('Network request failed');
  } finally {
    window.clearTimeout(timer);
    if (signal) {
      signal.removeEventListener('abort', onExternalAbort);
    }
  }

  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const errData = await res.json();
      message = errData?.error?.detail || errData?.error?.message || errData?.detail || message;
    } catch {
      try {
        const text = await res.text();
        if (text) message = text;
      } catch {
        // keep status message
      }
    }
    throw new Error(message);
  }

  if (responseType === 'text') {
    return (await res.text()) as unknown as T;
  }

  const contentType = res.headers.get('content-type') || '';
  const bodyText = await res.text();
  if (contentType && !contentType.includes('application/json') && !contentType.includes('+json')) {
    throw new Error(`Expected JSON from ${path} but received ${contentType || 'unknown content-type'}`);
  }
  try {
    return JSON.parse(bodyText) as T;
  } catch {
    throw new Error(`Invalid JSON response from backend (${res.status}) for ${path}`);
  }
}

export interface PreviewLogEntry {
  timestamp?: string | number;
  stream?: string;
  message?: string;
}

export interface PreviewStatusResponse {
  project_id: string;
  project_name: string;
  status: 'running' | 'stopped';
  supported: boolean;
  project_type: 'static_html' | 'node_fullstack' | 'unsupported' | string;
  stack_type?: string;
  port?: number | null;
  entry_file: string;
  entry_exists: boolean;
  static_file_count: number;
  reason: string;
  preview_url: string | null;
  started_at?: number | null;
  stopped_at?: number | null;
  restart_count?: number;
  preview_version?: number;
  last_synced_version?: number;
  preview_needs_reload?: boolean;
  last_workspace_change_at?: number | null;
  runtime_logs?: PreviewLogEntry[];
}

function sanitizeZipFilename(label?: string, fallbackId?: string): string {
  const base = String(label || fallbackId || 'workspace')
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .replace(/^[_.-]+|[_.-]+$/g, '');
  return `${base || 'workspace'}.zip`;
}

export async function exportProjectZip(
  projectId: string,
  projectLabel?: string
): Promise<{ filename: string; size: number; fileCount?: number }> {
  const baseUrl = getApiBaseUrl();
  const res = await fetch(`${baseUrl}${API_PATHS.projectExport(projectId)}`, {
    method: 'GET',
    cache: 'no-store',
  });

  if (!res.ok) {
    let message = `ZIP export failed (${res.status})`;
    try {
      const errData = await res.json();
      message = errData?.error?.detail || errData?.error?.message || errData?.detail || message;
    } catch {
      try {
        const text = await res.text();
        if (text) message = text.slice(0, 220);
      } catch {
        // keep default message
      }
    }
    throw new Error(message);
  }

  const blob = await res.blob();
  if (blob.size < 22) {
    throw new Error('Downloaded ZIP archive is empty or incomplete.');
  }

  const sig = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
  const isZipHeader = sig[0] === 0x50 && sig[1] === 0x4b && (sig[2] === 0x03 || sig[2] === 0x05);
  if (!isZipHeader) {
    throw new Error('Server did not return a valid ZIP archive.');
  }

  let filename = sanitizeZipFilename(projectLabel, projectId);
  const disposition = res.headers.get('content-disposition') || '';
  const match = disposition.match(/filename\*?=(?:UTF-8''|")?([^";\r\n"]+)/i);
  if (match?.[1]) {
    filename = decodeURIComponent(match[1].replace(/["']/g, '').trim()) || filename;
  }

  const fileCountHeader = res.headers.get('x-export-file-count');
  const fileCount = fileCountHeader ? Number(fileCountHeader) : undefined;

  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);

  return { filename, size: blob.size, fileCount };
}

export interface StreamEventPayload {
  type: string;
  task_id?: string;
  status?: string;
  active_agent?: string;
  from_agent?: string | null;
  to_agent?: string;
  subtask?: string;
  current_subtask?: string;
  lifecycle_stage?: string;
  progress_label?: string;
  preview_version?: number;
  [key: string]: unknown;
}

/**
 * Fetch-based SSE client with automatic polling fallback for task progress.
 */
export function streamTaskEvents(
  taskId: string,
  onEvent: (event: StreamEventPayload) => void,
  onError?: (err: Error) => void
): () => void {
  const controller = new AbortController();
  let stopped = false;
  let pollTimer: number | null = null;

  const startPollingFallback = () => {
    if (stopped || pollTimer !== null) return;
    pollTimer = window.setInterval(async () => {
      if (stopped) return;
      try {
        const task = await apiRequest<Record<string, unknown>>(API_PATHS.taskById(taskId), {
          signal: controller.signal,
        });
        onEvent({
          type: 'poll_snapshot',
          task_id: taskId,
          status: String(task.status || ''),
          active_agent: typeof task.active_agent === 'string' ? task.active_agent : undefined,
          current_subtask: typeof task.current_subtask === 'string' ? task.current_subtask : undefined,
          task,
        });
        if (['completed', 'failed', 'cancelled'].includes(String(task.status))) {
          cleanup();
        }
      } catch (err) {
        if (!stopped && onError) {
          onError(err instanceof Error ? err : new Error(String(err)));
        }
      }
    }, 900);
  };

  const connectSse = async () => {
    const baseUrl = getApiBaseUrl();
    try {
      const response = await fetch(`${baseUrl}${API_PATHS.sseTask(taskId)}`, {
        headers: { Accept: 'text/event-stream' },
        signal: controller.signal,
      });
      if (!response.ok || !response.body) {
        startPollingFallback();
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (!stopped) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          if (!line.startsWith('data:')) continue;
          const raw = line.slice(5).trim();
          if (!raw) continue;
          try {
            const parsed = JSON.parse(raw) as StreamEventPayload;
            if (parsed.type !== 'heartbeat') {
              onEvent(parsed);
            }
          } catch {
            // ignore malformed frame
          }
        }
      }
      if (!stopped) startPollingFallback();
    } catch {
      if (!stopped) startPollingFallback();
    }
  };

  const cleanup = () => {
    stopped = true;
    controller.abort();
    if (pollTimer !== null) {
      window.clearInterval(pollTimer);
      pollTimer = null;
    }
  };

  void connectSse();
  return cleanup;
}

/**
 * Global SSE stream for live cross-page agent switching updates.
 */
export function streamGlobalEvents(onEvent: (event: StreamEventPayload) => void): () => void {
  const controller = new AbortController();
  let stopped = false;

  const connect = async () => {
    const baseUrl = getApiBaseUrl();
    try {
      const response = await fetch(`${baseUrl}${API_PATHS.sseGlobal}`, {
        headers: { Accept: 'text/event-stream' },
        signal: controller.signal,
      });
      if (!response.ok || !response.body) return;

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (!stopped) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          if (!line.startsWith('data:')) continue;
          const raw = line.slice(5).trim();
          if (!raw) continue;
          try {
            const parsed = JSON.parse(raw) as StreamEventPayload;
            if (parsed.type !== 'heartbeat') {
              onEvent(parsed);
            }
          } catch {
            // ignore malformed frame
          }
        }
      }
    } catch {
      if (!stopped) {
        window.setTimeout(() => {
          if (!stopped) void connect();
        }, 3000);
      }
    }
  };

  void connect();
  return () => {
    stopped = true;
    controller.abort();
  };
}
