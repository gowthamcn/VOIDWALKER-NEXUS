export interface AgentMeta {
  id: string;
  name: string;
  role: string;
  cssVar: string;
  color: string;
  order: number;
}

export const AGENT_LIST: AgentMeta[] = [
  { id: 'planner', name: 'Planner', role: 'Goal Planning', cssVar: '--agent-planner', color: '#38BDF8', order: 1 },
  { id: 'researcher', name: 'Researcher', role: 'Knowledge Search', cssVar: '--agent-researcher', color: '#A78BFA', order: 2 },
  { id: 'architect', name: 'Architect', role: 'Structure Design', cssVar: '--agent-architect', color: '#2DD4BF', order: 3 },
  { id: 'developer', name: 'Developer', role: 'Implementation', cssVar: '--agent-developer', color: '#34D399', order: 4 },
  { id: 'tester', name: 'Tester', role: 'Verification', cssVar: '--agent-tester', color: '#FBBF24', order: 5 },
  { id: 'debugger', name: 'Debugger', role: 'Issue Recovery', cssVar: '--agent-debugger', color: '#F87171', order: 6 },
  { id: 'reviewer', name: 'Reviewer', role: 'Quality Review', cssVar: '--agent-reviewer', color: '#60A5FA', order: 7 },
  { id: 'memory', name: 'Memory', role: 'Project Memory', cssVar: '--agent-memory', color: '#E879F9', order: 8 },
];

export const AGENT_MAP: Record<string, AgentMeta> = Object.fromEntries(
  AGENT_LIST.map((a) => [a.id, a])
);

export function toList<T = Record<string, unknown>>(value: unknown, nestedKey?: string): T[] {
  if (Array.isArray(value)) return value as T[];
  if (value && typeof value === 'object' && nestedKey) {
    const inner = (value as Record<string, unknown>)[nestedKey];
    if (Array.isArray(inner)) return inner as T[];
  }
  return [];
}

export function pickText(obj: unknown, keys: string[], fallback = ''): string {
  if (!obj || typeof obj !== 'object') return fallback;
  const record = obj as Record<string, unknown>;
  for (const key of keys) {
    const val = record[key];
    if (typeof val === 'string' && val.trim() !== '') return val;
    if (typeof val === 'number') return String(val);
  }
  return fallback;
}

export function formatTimestamp(ts?: number | string | null): string {
  if (ts === null || ts === undefined || ts === '') return '—';
  const num = typeof ts === 'number' ? ts : Number(ts);
  if (Number.isNaN(num)) return String(ts);
  const ms = num < 10_000_000_000 ? num * 1000 : num;
  const d = new Date(ms);
  return d.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function formatDateTime(ts?: number | string | null): string {
  if (ts === null || ts === undefined || ts === '') return '—';
  const num = typeof ts === 'number' ? ts : Number(ts);
  if (Number.isNaN(num)) return String(ts);
  const ms = num < 10_000_000_000 ? num * 1000 : num;
  const d = new Date(ms);
  return `${d.toLocaleDateString()} ${d.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;
}

export function formatBytes(bytes?: number): string {
  if (bytes === undefined || bytes === null || Number.isNaN(bytes)) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function getInitials(name?: string | null): string {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'VW';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}
