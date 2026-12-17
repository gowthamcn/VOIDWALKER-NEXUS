import express from 'express';
import cors from 'cors';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const startedAt = Date.now();

const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(__dirname, process.env.DATA_DIR)
  : path.join(__dirname, 'data');
const STATE_FILE = path.join(DATA_DIR, 'voidwalker-state.json');

app.use(cors({
  origin: true,
  credentials: true,
}));
app.use(express.json({ limit: '2mb' }));

// ── 8 Specialized VOIDWALKER Agents ────────────────────────────────────────
const AGENT_DEFINITIONS = [
  {
    id: 'planner',
    name: 'Planner',
    role: 'Goal Decomposition & Risk Assessment',
    description: 'Breaks user objectives into ordered subtasks, identifies constraints, and flags human-approval gates.',
    color: '#38BDF8',
  },
  {
    id: 'researcher',
    name: 'Researcher',
    role: 'RAG Retrieval & Context Synthesis',
    description: 'Queries the semantic knowledge store for architectural patterns, conventions, and prior learnings.',
    color: '#A78BFA',
  },
  {
    id: 'architect',
    name: 'Architect',
    role: 'System Topology & Interface Design',
    description: 'Designs module boundaries, target workspace files, and execution graphs prior to coding.',
    color: '#2DD4BF',
  },
  {
    id: 'developer',
    name: 'Developer',
    role: 'Implementation & File Generation',
    description: 'Writes production code, configuration, and documentation into isolated project workspaces.',
    color: '#34D399',
  },
  {
    id: 'tester',
    name: 'Tester',
    role: 'Verification & Assertion Suite',
    description: 'Validates generated artifacts against edge cases, schema contracts, and regression checks.',
    color: '#FBBF24',
  },
  {
    id: 'debugger',
    name: 'Debugger',
    role: 'Root-Cause Diagnosis & Self-Correction',
    description: 'Analyzes test failures, produces structured Diagnosis reports, and issues corrective patch plans.',
    color: '#F87171',
  },
  {
    id: 'reviewer',
    name: 'Reviewer',
    role: 'Quality & Security Gatekeeper',
    description: 'Audits deliverables for security compliance, code quality, and final acceptance criteria.',
    color: '#60A5FA',
  },
  {
    id: 'memory',
    name: 'Memory',
    role: 'Episodic & Knowledge Indexing',
    description: 'Persists completed task outcomes, conversations, and learnings back into the RAG knowledge base.',
    color: '#E879F9',
  },
];

// ── Stores ─────────────────────────────────────────────────────────────────
const projects = new Map();
const deletedProjects = new Map();
const projectFiles = new Map(); // Map<projectId, Map<filename, { content, updatedAt }>>
const tasks = new Map();
const approvals = new Map();
const diagnoses = [];
const failures = [];
const timelineEvents = [];
const executionLogs = [];
const agentHandoffs = [];
const conversations = [];
const ragDocuments = [];
const ragVectors = new Map(); // Map<docId, number[]> (768-dim unit vectors)
const toolRuns = [];
const activeTimers = new Map(); // Map<taskId, Set<Timeout>>
const previewSessions = new Map(); // Map<projectId, { status, started_at, updated_at, stopped_at, restart_count }>

const sseClients = new Map(); // Map<taskId, Set<Response>>
const globalSseClients = new Set();

const agentStates = new Map();

const CANONICAL_AGENT_ORDER = [
  'planner',
  'researcher',
  'architect',
  'developer',
  'tester',
  'debugger',
  'reviewer',
  'memory',
];

const AGENT_ID_SET = new Set(CANONICAL_AGENT_ORDER);

const runtimeConfig = {
  provider: process.env.DEFAULT_MODEL_PROVIDER || 'development-simulation',
  model: process.env.OLLAMA_MODEL || 'qwen3:4b',
  embedding_model: process.env.EMBEDDING_MODEL || 'nomic-embed-text',
  ollama_base_url: process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434',
  temperature: Number(process.env.TEMPERATURE) || 0.2,
  max_retries: Number(process.env.MAX_RETRIES) || 2,
  request_timeout: Number(process.env.REQUEST_TIMEOUT) || 30,
  rag_top_k: 4,
};

const systemState = {
  active_agent: null,
  active_task_id: null,
};

function defaultProfile() {
  return {
    user_id: 'user_1',
    name: 'Dhruva Devaiah',
    email: 'dhruvadevaiahpm@gmail.com',
    role: 'Project Lead',
    organization: 'VOIDWALKER Studio',
    bio: 'Coordinating multi-agent planning, development, verification, and memory workflows.',
    updated_at: Date.now() / 1000,
  };
}

const userProfile = defaultProfile();

function resetAgentStates() {
  agentStates.clear();
  for (const def of AGENT_DEFINITIONS) {
    agentStates.set(def.id, {
      ...def,
      status: 'idle',
      active_task_id: null,
      current_subtask: '',
      runs: 0,
      successes: 0,
      errors: 0,
      confidence: 0.95,
      last_output: '',
      last_run_at: null,
    });
  }
}

resetAgentStates();

// ── 768-Dim Vector Embedding & Cosine Similarity ───────────────────────────
const VECTOR_DIM = 768;

function computeEmbedding768(text) {
  const vec = new Array(VECTOR_DIM).fill(0);
  const normalized = String(text || '').toLowerCase().replace(/[^a-z0-9_\s]/g, ' ').trim();
  if (!normalized) return vec;

  const tokens = normalized.split(/\s+/).filter(Boolean);
  for (const token of tokens) {
    // Word feature hash
    let h = 2166136261;
    for (let i = 0; i < token.length; i += 1) {
      h ^= token.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    const idx = (h >>> 0) % VECTOR_DIM;
    vec[idx] += 1.5;

    // Character trigram hashes for fuzzy semantic overlap
    const padded = `_${token}_`;
    for (let i = 0; i <= padded.length - 3; i += 1) {
      const tri = padded.slice(i, i + 3);
      let th = 2166136261;
      for (let j = 0; j < 3; j += 1) {
        th ^= tri.charCodeAt(j);
        th = Math.imul(th, 16777619);
      }
      const tidx = (th >>> 0) % VECTOR_DIM;
      vec[tidx] += 0.6;
    }
  }

  let mag = 0;
  for (let i = 0; i < VECTOR_DIM; i += 1) {
    mag += vec[i] * vec[i];
  }
  mag = Math.sqrt(mag);
  if (mag > 0) {
    for (let i = 0; i < VECTOR_DIM; i += 1) {
      vec[i] = vec[i] / mag;
    }
  }
  return vec;
}

function cosineSimilarity(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length === 0 || b.length === 0) return 0;
  const len = Math.min(a.length, b.length);
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < len; i += 1) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  if (denom === 0) return 0;
  return dot / denom;
}

function loadChromaVectors() {
  try {
    const vecPath = path.join(__dirname, 'chroma', 'vectors.json');
    if (fs.existsSync(vecPath)) {
      const parsed = JSON.parse(fs.readFileSync(vecPath, 'utf8'));
      const entries = parsed?.vectors || {};
      for (const [docId, entry] of Object.entries(entries)) {
        if (Array.isArray(entry?.embedding) && entry.embedding.length > 0) {
          ragVectors.set(docId, entry.embedding);
        }
      }
    }
  } catch (err) {
    console.error('Failed to load chroma vectors:', err.message);
  }
}

// ── Crash-Safe State Persistence ───────────────────────────────────────────
let persistTimer = null;

function persistStateNow() {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const serializedFiles = {};
    for (const [projId, fileMap] of projectFiles.entries()) {
      serializedFiles[projId] = Array.from(fileMap.entries());
    }
    const payload = {
      version: 1,
      savedAt: Date.now() / 1000,
      runtimeConfig,
      projects: Array.from(projects.entries()),
      deletedProjects: Array.from(deletedProjects.entries()),
      projectFiles: serializedFiles,
      tasks: Array.from(tasks.entries()),
      approvals: Array.from(approvals.entries()),
      diagnoses: diagnoses.slice(0, 100),
      failures: failures.slice(0, 100),
      timelineEvents: timelineEvents.slice(0, 300),
      executionLogs: executionLogs.slice(0, 250),
      agentHandoffs: agentHandoffs.slice(0, 100),
      conversations: conversations.slice(0, 150),
      ragDocuments: ragDocuments.slice(0, 250),
      toolRuns: toolRuns.slice(0, 200),
      agentStates: Array.from(agentStates.entries()),
      userProfile: { ...userProfile },
    };
    const tmpFile = `${STATE_FILE}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(payload), 'utf8');
    fs.renameSync(tmpFile, STATE_FILE);
  } catch (err) {
    console.error('Failed to persist state:', err.message);
  }
}

function schedulePersist() {
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    persistStateNow();
  }, 150);
}

// ── Seed Initial RAG Documents from /chroma/*.json ─────────────────────────
function loadSeedRagDocs() {
  try {
    const docMapPath = path.join(__dirname, 'chroma', 'document_map.json');
    const metaPath = path.join(__dirname, 'chroma', 'metadata.json');
    if (fs.existsSync(docMapPath)) {
      const docMap = JSON.parse(fs.readFileSync(docMapPath, 'utf8'));
      const metaMap = fs.existsSync(metaPath)
        ? JSON.parse(fs.readFileSync(metaPath, 'utf8'))
        : {};
      for (const [id, content] of Object.entries(docMap)) {
        const meta = metaMap[id] || {};
        const docContent = String(content);
        ragDocuments.push({
          id,
          content: docContent,
          document_type: meta.document_type || 'general',
          agent_name: meta.agent_name || 'system',
          source: 'chroma_seed',
          vector_dim: VECTOR_DIM,
          created_at: Date.now() / 1000 - 3600,
        });
        if (!ragVectors.has(id)) {
          ragVectors.set(id, computeEmbedding768(docContent));
        }
      }
    }
  } catch (err) {
    console.error('Failed to seed chroma docs:', err.message);
  }
}

function seedInitialWorkspace() {
  const now = Date.now() / 1000;

  // 1. Student_Attendance_System
  projects.set('Student_Attendance_System', {
    project_id: 'Student_Attendance_System',
    label: 'Student Attendance System',
    description: 'Automated classroom attendance tracking and reporting service',
    user_id: 'user_1',
    created_at: now - 7200,
  });
  projectFiles.set(
    'Student_Attendance_System',
    new Map([
      [
        'student_attendance.py',
        {
          content: [
            '"""Student Attendance Management System."""',
            'from dataclasses import dataclass, field',
            'from datetime import date',
            '',
            '@dataclass',
            'class AttendanceRecord:',
            '    student_id: str',
            '    day: date',
            '    present: bool',
            '',
            'class AttendanceBook:',
            '    def __init__(self) -> None:',
            '        self.records: list[AttendanceRecord] = []',
            '',
            '    def mark(self, student_id: str, present: bool, day: date | None = None) -> AttendanceRecord:',
            '        rec = AttendanceRecord(student_id=student_id, day=day or date.today(), present=present)',
            '        self.records.append(rec)',
            '        return rec',
            '',
            '    def attendance_rate(self, student_id: str) -> float:',
            '        items = [r for r in self.records if r.student_id == student_id]',
            '        if not items:',
            '            return 0.0',
            '        return round(sum(1 for r in items if r.present) / len(items) * 100.0, 2)',
          ].join('\n'),
          updatedAt: now - 3600,
        },
      ],
    ])
  );

  // 2. Test_Pro
  projects.set('Test_Pro', {
    project_id: 'Test_Pro',
    label: 'Test Pro',
    description: 'TypeScript and Python utility reference workspace',
    user_id: 'user_1',
    created_at: now - 5400,
  });
  projectFiles.set(
    'Test_Pro',
    new Map([
      [
        'README.md',
        {
          content: '# Test_Pro Workspace\n\nGenerated utilities and type definitions managed by VOIDWALKER.\n',
          updatedAt: now - 5000,
        },
      ],
      [
        'types.ts',
        {
          content: 'export interface TaskArtifact {\n  id: string;\n  path: string;\n  verified: boolean;\n}\n',
          updatedAt: now - 4900,
        },
      ],
      [
        'utils.py',
        {
          content: 'def normalize_slug(value: str) -> str:\n    return "_".join(value.strip().lower().split())\n',
          updatedAt: now - 4800,
        },
      ],
    ])
  );

  // 3. c9c02de4 (empty workspace matching reference acceptance spec)
  projects.set('c9c02de4', {
    project_id: 'c9c02de4',
    label: 'Empty Sandbox',
    description: 'Clean workspace with no generated files yet',
    user_id: 'user_1',
    created_at: now - 3600,
  });
  projectFiles.set('c9c02de4', new Map());

  // Seed one historical completed task so Overview/Timeline/Memory start populated with real baseline data
  const seedTaskId = 'task_seed_001';
  tasks.set(seedTaskId, {
    task_id: seedTaskId,
    user_id: 'user_1',
    project_id: 'Student_Attendance_System',
    original_task: 'Implement AttendanceBook class with mark and attendance_rate verification',
    execution_mode: 'autonomous',
    selected_agents: ['planner', 'researcher', 'architect', 'developer', 'tester', 'reviewer', 'memory'],
    status: 'completed',
    active_agent: null,
    current_subtask: 'Completed across selected agent stages',
    subtask_status: 'completed',
    requires_approval: false,
    simulate_failure: false,
    approval_id: null,
    subtasks: [
      { id: 'st_1', title: 'Decompose attendance domain requirements', agent: 'planner', status: 'completed' },
      { id: 'st_2', title: 'Retrieve Python dataclass conventions', agent: 'researcher', status: 'completed' },
      { id: 'st_3', title: 'Design AttendanceBook API & storage schema', agent: 'architect', status: 'completed' },
      { id: 'st_4', title: 'Implement student_attendance.py module', agent: 'developer', status: 'completed' },
      { id: 'st_5', title: 'Verify attendance rate calculations', agent: 'tester', status: 'completed' },
      { id: 'st_6', title: 'Review type annotations & edge cases', agent: 'reviewer', status: 'completed' },
      { id: 'st_7', title: 'Index deliverable into RAG memory', agent: 'memory', status: 'completed' },
    ],
    agent_activity: [
      { agent: 'planner', status: 'completed', output: 'Planned 7-stage pipeline for attendance tracker', confidence: 0.96, timestamp: now - 3680 },
      { agent: 'researcher', status: 'completed', output: 'Retrieved 2 convention docs from RAG store', confidence: 0.93, timestamp: now - 3660 },
      { agent: 'architect', status: 'completed', output: 'Specified AttendanceRecord & AttendanceBook interfaces', confidence: 0.95, timestamp: now - 3640 },
      { agent: 'developer', status: 'completed', output: 'Generated student_attendance.py (23 lines)', confidence: 0.97, timestamp: now - 3620 },
      { agent: 'tester', status: 'completed', output: 'All attendance rate assertions passed (0 failures)', confidence: 0.98, timestamp: now - 3610 },
      { agent: 'reviewer', status: 'completed', output: 'Approved typing, zero-division guard, and docstrings', confidence: 0.96, timestamp: now - 3605 },
      { agent: 'memory', status: 'completed', output: 'Indexed summary into semantic memory store', confidence: 0.99, timestamp: now - 3600 },
    ],
    generated_files: ['student_attendance.py'],
    retrieved_docs: ['doc_0_10fbbf74', 'doc_0_db3cf3ca'],
    retrieved_doc_details: [
      { id: 'doc_0_10fbbf74', document_type: 'conventions', agent_name: 'system', score: 0.88, snippet: 'Conventions: Python formatting' },
      { id: 'doc_0_db3cf3ca', document_type: 'architecture', agent_name: 'planner', score: 0.81, snippet: 'Voidwalker uses LangGraph for orchestrating eight specialized agents.' },
    ],
    created_at: now - 3700,
    updated_at: now - 3600,
    error: null,
    result: 'Completed AttendanceBook implementation in Student_Attendance_System/student_attendance.py with zero-division guard and 100% pass rate.',
  });

  for (const act of tasks.get(seedTaskId).agent_activity) {
    const ag = agentStates.get(act.agent);
    if (ag) {
      ag.runs += 1;
      ag.successes += 1;
      ag.last_output = act.output;
      ag.last_run_at = act.timestamp;
      ag.confidence = act.confidence;
    }
  }

  toolRuns.push(
    {
      id: 'tool_seed_1',
      tool: 'rag_vector_search',
      agent: 'researcher',
      task_id: seedTaskId,
      project_id: 'Student_Attendance_System',
      status: 'ok',
      duration_ms: 18,
      summary: 'Retrieved 2 vector-matched documents (768-dim)',
      timestamp: now - 3660,
    },
    {
      id: 'tool_seed_2',
      tool: 'workspace_file_write',
      agent: 'developer',
      task_id: seedTaskId,
      project_id: 'Student_Attendance_System',
      status: 'ok',
      duration_ms: 24,
      summary: 'Wrote student_attendance.py to isolated workspace',
      timestamp: now - 3620,
    },
    {
      id: 'tool_seed_3',
      tool: 'verification_suite_runner',
      agent: 'tester',
      task_id: seedTaskId,
      project_id: 'Student_Attendance_System',
      status: 'ok',
      duration_ms: 42,
      summary: 'Verified AttendanceBook assertions (0 failures)',
      timestamp: now - 3610,
    }
  );

  timelineEvents.push(
    {
      id: 'evt_seed_1',
      task_id: seedTaskId,
      project_id: 'Student_Attendance_System',
      type: 'agent_switch',
      from_agent: null,
      to_agent: 'planner',
      agent: 'planner',
      title: 'Planner started goal decomposition',
      detail: 'Decomposed attendance system requirements into 7 subtasks',
      timestamp: now - 3680,
    },
    {
      id: 'evt_seed_2',
      task_id: seedTaskId,
      project_id: 'Student_Attendance_System',
      type: 'file_generated',
      agent: 'developer',
      title: 'Generated student_attendance.py',
      detail: 'Written to Student_Attendance_System workspace',
      timestamp: now - 3620,
    },
    {
      id: 'evt_seed_3',
      task_id: seedTaskId,
      project_id: 'Student_Attendance_System',
      type: 'task_completed',
      agent: 'memory',
      title: 'Task completed & indexed',
      detail: 'All 7 stages verified and archived to RAG memory',
      timestamp: now - 3600,
    }
  );

  conversations.push({
    id: 'conv_seed_1',
    task_id: seedTaskId,
    project_id: 'Student_Attendance_System',
    role: 'assistant',
    agent: 'reviewer',
    summary: 'Implemented AttendanceBook class with mark() and attendance_rate() in student_attendance.py.',
    timestamp: now - 3600,
  });

  executionLogs.push({
    id: 'log_seed_1',
    level: 'info',
    agent: 'system',
    task_id: seedTaskId,
    message: 'Baseline workspace Student_Attendance_System initialized and verified.',
    timestamp: now - 3600,
  });
}

function clearAllStores() {
  for (const set of activeTimers.values()) {
    for (const t of set) clearTimeout(t);
  }
  activeTimers.clear();
  projects.clear();
  deletedProjects.clear();
  projectFiles.clear();
  tasks.clear();
  approvals.clear();
  diagnoses.length = 0;
  failures.length = 0;
  timelineEvents.length = 0;
  executionLogs.length = 0;
  agentHandoffs.length = 0;
  conversations.length = 0;
  ragDocuments.length = 0;
  toolRuns.length = 0;
  ragVectors.clear();
  previewSessions.clear();
  systemState.active_agent = null;
  systemState.active_task_id = null;
  Object.assign(userProfile, defaultProfile());
  resetAgentStates();
}

function hydrateFromDiskOrSeed() {
  loadChromaVectors();
  if (!fs.existsSync(STATE_FILE)) {
    loadSeedRagDocs();
    seedInitialWorkspace();
    persistStateNow();
    return;
  }

  try {
    const raw = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    if (raw.runtimeConfig) {
      Object.assign(runtimeConfig, raw.runtimeConfig);
    }
    if (raw.userProfile) {
      Object.assign(userProfile, raw.userProfile);
    }
    for (const [k, v] of raw.projects || []) projects.set(k, v);
    for (const [k, v] of raw.deletedProjects || []) deletedProjects.set(k, v);
    for (const [projId, entries] of Object.entries(raw.projectFiles || {})) {
      projectFiles.set(projId, new Map(entries));
    }
    for (const [k, v] of raw.tasks || []) tasks.set(k, v);
    for (const [k, v] of raw.approvals || []) approvals.set(k, v);
    diagnoses.push(...(raw.diagnoses || []));
    failures.push(...(raw.failures || []));
    timelineEvents.push(...(raw.timelineEvents || []));
    executionLogs.push(...(raw.executionLogs || []));
    agentHandoffs.push(...(raw.agentHandoffs || []));
    conversations.push(...(raw.conversations || []));
    for (const doc of raw.ragDocuments || []) {
      ragDocuments.push(doc);
      if (!ragVectors.has(doc.id)) {
        ragVectors.set(doc.id, computeEmbedding768(doc.content));
      }
    }
    toolRuns.push(...(raw.toolRuns || []));

    if (Array.isArray(raw.agentStates) && raw.agentStates.length > 0) {
      for (const [k, v] of raw.agentStates) {
        const wasRunning = v.status === 'active' || v.status === 'running';
        agentStates.set(k, {
          ...v,
          status: wasRunning ? 'idle' : v.status,
          active_task_id: wasRunning ? null : v.active_task_id,
          current_subtask: wasRunning ? '' : v.current_subtask,
        });
      }
    }

    // Crash recovery for in-flight tasks interrupted by restart
    const recoveredAt = Date.now() / 1000;
    let recoveredCount = 0;
    for (const t of tasks.values()) {
      if (!['completed', 'failed', 'cancelled', 'awaiting_approval'].includes(t.status)) {
        t.status = 'failed';
        t.error = 'Execution interrupted during server restart (recovered automatically)';
        t.current_subtask = 'Interrupted by restart — click Retry Task to re-run';
        t.updated_at = recoveredAt;
        recoveredCount += 1;
      }
    }
    if (recoveredCount > 0) {
      executionLogs.unshift({
        id: `log_${crypto.randomBytes(4).toString('hex')}`,
        level: 'warn',
        agent: 'system',
        task_id: null,
        message: `Restart recovery marked ${recoveredCount} interrupted task(s) as failed.`,
        timestamp: recoveredAt,
      });
      schedulePersist();
    }
  } catch (err) {
    console.error('State recovery failed, falling back to baseline seed:', err.message);
    clearAllStores();
    loadChromaVectors();
    loadSeedRagDocs();
    seedInitialWorkspace();
    persistStateNow();
  }
}

hydrateFromDiskOrSeed();

// ── Helpers ────────────────────────────────────────────────────────────────
function apiError(res, code, message, detail) {
  const body = { error: { code, message } };
  if (detail) body.error.detail = detail;
  return res.status(code).json(body);
}

function addLog(level, agent, taskId, message) {
  const entry = {
    id: `log_${crypto.randomBytes(4).toString('hex')}`,
    level,
    agent,
    task_id: taskId,
    message,
    timestamp: Date.now() / 1000,
  };
  executionLogs.unshift(entry);
  if (executionLogs.length > 250) executionLogs.pop();
  schedulePersist();
  return entry;
}

function addTimelineEvent(event) {
  if (!event || event.type === 'heartbeat') return null;
  const entry = {
    id: `evt_${crypto.randomBytes(4).toString('hex')}`,
    timestamp: Date.now() / 1000,
    ...event,
  };
  timelineEvents.unshift(entry);
  if (timelineEvents.length > 300) timelineEvents.pop();
  schedulePersist();
  return entry;
}

function recordToolRun({ tool, agent, task_id = null, project_id = null, status = 'ok', duration_ms = 12, summary }) {
  const entry = {
    id: `tool_${crypto.randomBytes(4).toString('hex')}`,
    tool,
    agent,
    task_id,
    project_id,
    status,
    duration_ms,
    summary,
    timestamp: Date.now() / 1000,
  };
  toolRuns.unshift(entry);
  if (toolRuns.length > 200) toolRuns.pop();
  schedulePersist();
  return entry;
}

function broadcastEvent(taskId, event) {
  const payload = `data: ${JSON.stringify(event)}\n\n`;

  if (taskId) {
    const clients = sseClients.get(taskId);
    if (clients) {
      for (const clientRes of clients) {
        try {
          clientRes.write(payload);
        } catch {
          clients.delete(clientRes);
        }
      }
    }
  }

  for (const clientRes of globalSseClients) {
    try {
      clientRes.write(payload);
    } catch {
      globalSseClients.delete(clientRes);
    }
  }
}

function searchRag(query, agentFilter, docTypeFilter, projectIdFilter) {
  const terms = String(query || '')
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length > 1);
  const queryVec = terms.length > 0 ? computeEmbedding768(query) : null;

  return ragDocuments
    .filter((doc) => {
      if (agentFilter && agentFilter !== 'all' && doc.agent_name !== agentFilter) {
        return false;
      }
      if (docTypeFilter && docTypeFilter !== 'all' && doc.document_type !== docTypeFilter) {
        return false;
      }
      if (projectIdFilter && projectIdFilter !== 'all' && doc.project_id !== projectIdFilter) {
        return false;
      }
      return true;
    })
    .map((doc) => {
      if (!queryVec) {
        return { ...doc, score: 1, matched_terms: [] };
      }
      const docVec = ragVectors.get(doc.id) || computeEmbedding768(doc.content);
      const rawCos = cosineSimilarity(queryVec, docVec);
      const cosineScore = Math.max(0, Math.min(1, (rawCos + 0.2) / 1.2));
      const haystack = `${doc.content} ${doc.document_type} ${doc.agent_name}`.toLowerCase();
      const matchedTerms = terms.filter((t) => haystack.includes(t));
      const keywordScore = terms.length > 0 ? matchedTerms.length / terms.length : 0;
      const blended = Number((0.45 * cosineScore + 0.55 * keywordScore).toFixed(3));
      return {
        ...doc,
        score: blended,
        matched_terms: matchedTerms,
      };
    })
    .filter((doc) => (terms.length === 0 ? true : doc.score >= 0.14 || doc.matched_terms.length > 0))
    .sort((a, b) => b.score - a.score || b.created_at - a.created_at);
}

function deriveSlug(text) {
  const clean = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => !['build', 'create', 'make', 'implement', 'write', 'add', 'a', 'an', 'the', 'for', 'with', 'and', 'to', 'in', 'of'].includes(w))
    .slice(0, 3)
    .join('_');
  return clean || 'module_artifact';
}

function toPascalCase(slug) {
  return slug
    .split('_')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('') || 'ServiceModule';
}

const EXCLUDED_EXPORT_DIRS = new Set([
  '__pycache__',
  'node_modules',
  '.git',
  '.venv',
  'venv',
  '.pytest_cache',
  '.mypy_cache',
  '.ruff_cache',
  '.next',
]);

const EXCLUDED_EXPORT_NAMES = new Set(['.DS_Store', 'Thumbs.db', '.env']);
const EXCLUDED_EXPORT_SUFFIXES = ['.pyc', '.pyo', '.pyd', '.tmp', '.swp', '.swo', '.zip'];

const STATIC_PREVIEW_MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

function normalizeWorkspacePath(rawName) {
  if (typeof rawName !== 'string') return null;
  const trimmed = rawName.trim();
  if (!trimmed || trimmed.includes('\0') || trimmed.includes('\\') || trimmed.startsWith('/')) {
    return null;
  }
  const parts = trimmed.split('/');
  const cleanParts = [];
  for (const part of parts) {
    if (!part || part === '.' || part === '..') {
      return null;
    }
    cleanParts.push(part);
  }
  return cleanParts.join('/');
}

function isExcludedWorkspacePath(relPath, { allowZip = false } = {}) {
  const parts = String(relPath || '').split('/');
  if (parts.some((p) => EXCLUDED_EXPORT_DIRS.has(p))) return true;
  const base = parts[parts.length - 1] || '';
  if (!base) return true;
  if (EXCLUDED_EXPORT_NAMES.has(base)) return true;
  if (base.startsWith('.env.') && base !== '.env.example') return true;
  const lower = base.toLowerCase();
  if (allowZip && lower.endsWith('.zip')) return false;
  if (EXCLUDED_EXPORT_SUFFIXES.some((ext) => lower.endsWith(ext))) return true;
  return false;
}

function getFileBuffer(fileObj) {
  if (!fileObj) return Buffer.alloc(0);
  if (fileObj.encoding === 'base64') {
    return Buffer.from(String(fileObj.content || ''), 'base64');
  }
  return Buffer.isBuffer(fileObj.content)
    ? fileObj.content
    : Buffer.from(String(fileObj.content ?? ''), 'utf8');
}

function getFileByteLength(fileObj) {
  return getFileBuffer(fileObj).length;
}

function safeZipFilename(label, projectId) {
  const base = String(label || projectId || 'workspace')
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .replace(/^[_.-]+|[_.-]+$/g, '');
  return `${base || 'workspace'}.zip`;
}

function detectPreviewInfo(projectId) {
  const filesMap = projectFiles.get(projectId) || new Map();
  const fileNames = Array.from(filesMap.keys()).filter((name) => !isExcludedWorkspacePath(name));
  const entryExists = filesMap.has('index.html');
  const staticFiles = fileNames.filter((name) => {
    const ext = path.extname(name).toLowerCase();
    return Boolean(STATIC_PREVIEW_MIME_TYPES[ext]);
  });

  if (entryExists) {
    return {
      supported: true,
      project_type: 'static_html',
      entry_file: 'index.html',
      entry_exists: true,
      static_file_count: staticFiles.length,
      reason: 'Static HTML/CSS/JS application detected (index.html entry point found).',
    };
  }

  return {
    supported: false,
    project_type: 'unsupported',
    entry_file: 'index.html',
    entry_exists: false,
    static_file_count: staticFiles.length,
    reason: fileNames.length === 0
      ? 'Workspace is empty. Generate or add an index.html file to launch live preview.'
      : 'Entry file index.html is missing. Live Preview supports static HTML/CSS/JS applications with a root index.html.',
  };
}

function buildPreviewStatusPayload(projectId, project) {
  const info = detectPreviewInfo(projectId);
  const existingSession = previewSessions.get(projectId);
  const isRunning = Boolean(existingSession && existingSession.status === 'running' && info.entry_exists);
  if (existingSession && existingSession.status === 'running' && !info.entry_exists) {
    existingSession.status = 'stopped';
    existingSession.stopped_at = Date.now() / 1000;
  }
  return {
    project_id: projectId,
    project_name: project?.label || projectId,
    status: isRunning ? 'running' : 'stopped',
    supported: info.supported,
    project_type: info.project_type,
    entry_file: info.entry_file,
    entry_exists: info.entry_exists,
    static_file_count: info.static_file_count,
    reason: info.reason,
    preview_url: isRunning ? `/api/v1/projects/${encodeURIComponent(projectId)}/preview/app/` : null,
    started_at: existingSession?.started_at || null,
    stopped_at: existingSession?.stopped_at || null,
    restart_count: existingSession?.restart_count || 0,
  };
}

function generateArtifactsForTask(task, patched = false) {
  const slug = deriveSlug(task.original_task);
  const className = toPascalCase(slug);
  const projectLabel = String(projects.get(task.project_id)?.label || '');
  const lower = `${task.original_task} ${projectLabel}`.toLowerCase();
  const goalLower = task.original_task.toLowerCase();
  const useTs = /\b(react|typescript|ts|frontend|express|node|javascript|js|jwt|rate|limiter)\b/.test(goalLower);

  const isTicTacToe = /\b(tic[\s-]*tac[\s-]*toe|tictactoe|noughts\s*and\s*crosses)\b/.test(lower);
  const isStaticWeb =
    !isTicTacToe &&
    /\b(html|css|web\s*app|website|landing\s*page|browser\s*game|interactive\s*ui)\b/.test(goalLower) &&
    !/\b(fastapi|flask|django|python\s*cli)\b/.test(goalLower);
  const isRateLimiter = /\b(rate\s*limit|limiter|throttle|token\s*bucket)\b/.test(goalLower);
  const isAuth = /\b(jwt|auth|token|login|session|password)\b/.test(goalLower);
  const isAttendance = /\b(attendance|student|classroom|grade)\b/.test(goalLower);

  if (isTicTacToe) {
    const indexHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Tic-Tac-Toe</title>
  <link rel="stylesheet" href="styles.css" />
</head>
<body>
  <main class="game-shell">
    <header class="game-header">
      <h1>Tic-Tac-Toe</h1>
      <p class="subtitle">Play 2-Player locally or challenge the Minimax AI opponent</p>
    </header>

    <section class="toolbar" aria-label="Game controls">
      <div class="mode-switch" role="group" aria-label="Opponent mode">
        <button type="button" id="mode-pvp" class="mode-btn active">2 Players</button>
        <button type="button" id="mode-cpu" class="mode-btn">Vs CPU</button>
      </div>
      <div class="actions">
        <button type="button" id="new-round-btn" class="action-btn primary">New Round</button>
        <button type="button" id="reset-score-btn" class="action-btn">Reset Scores</button>
      </div>
    </section>

    <section class="scoreboard" aria-label="Scoreboard">
      <div class="score-card player-x">
        <span class="score-label">Player X</span>
        <strong id="score-x" class="score-val">0</strong>
      </div>
      <div class="score-card draws">
        <span class="score-label">Draws</span>
        <strong id="score-draw" class="score-val">0</strong>
      </div>
      <div class="score-card player-o">
        <span class="score-label" id="player-o-label">Player O</span>
        <strong id="score-o" class="score-val">0</strong>
      </div>
    </section>

    <div id="status-banner" class="status-banner" role="status" aria-live="polite">
      Player X&rsquo;s turn
    </div>

    <section id="board" class="board" role="grid" aria-label="Tic-Tac-Toe 3 by 3 board">
      <button type="button" class="cell" data-index="0" aria-label="Row 1 Column 1"></button>
      <button type="button" class="cell" data-index="1" aria-label="Row 1 Column 2"></button>
      <button type="button" class="cell" data-index="2" aria-label="Row 1 Column 3"></button>
      <button type="button" class="cell" data-index="3" aria-label="Row 2 Column 1"></button>
      <button type="button" class="cell" data-index="4" aria-label="Row 2 Column 2"></button>
      <button type="button" class="cell" data-index="5" aria-label="Row 2 Column 3"></button>
      <button type="button" class="cell" data-index="6" aria-label="Row 3 Column 1"></button>
      <button type="button" class="cell" data-index="7" aria-label="Row 3 Column 2"></button>
      <button type="button" class="cell" data-index="8" aria-label="Row 3 Column 3"></button>
    </section>
  </main>
  <script src="app.js"></script>
</body>
</html>
`;

    const stylesCss = `:root {
  --bg: #0b0f17;
  --surface: #121826;
  --surface-elevated: #1a2234;
  --border: #27324a;
  --text: #f3f6fc;
  --muted: #93a1be;
  --x-color: #38bdf8;
  --o-color: #f472b6;
  --win-bg: rgba(52, 211, 153, 0.16);
  --win-border: #34d399;
}

* {
  box-sizing: border-box;
}

body {
  margin: 0;
  min-height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  background: radial-gradient(circle at top, #162038 0%, var(--bg) 68%);
  color: var(--text);
}

.game-shell {
  width: 100%;
  max-width: 440px;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 16px;
  padding: 24px;
  box-shadow: 0 20px 50px rgba(0, 0, 0, 0.45);
}

.game-header {
  text-align: center;
  margin-bottom: 18px;
}

.game-header h1 {
  margin: 0;
  font-size: 26px;
  font-weight: 700;
  letter-spacing: -0.02em;
}

.subtitle {
  margin: 6px 0 0;
  font-size: 13px;
  color: var(--muted);
  line-height: 1.4;
}

.toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 14px;
}

.mode-switch,
.actions {
  display: flex;
  gap: 6px;
}

button {
  font: inherit;
  cursor: pointer;
}

.mode-btn,
.action-btn {
  padding: 7px 11px;
  font-size: 12px;
  font-weight: 600;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--surface-elevated);
  color: var(--muted);
  transition: border-color 140ms ease, color 140ms ease, background 140ms ease;
}

.mode-btn:hover,
.action-btn:hover {
  color: var(--text);
  border-color: #3f4f73;
}

.mode-btn.active {
  background: rgba(56, 189, 248, 0.14);
  color: var(--x-color);
  border-color: rgba(56, 189, 248, 0.5);
}

.action-btn.primary {
  background: #2563eb;
  border-color: #3b82f6;
  color: #ffffff;
}

.action-btn.primary:hover {
  background: #1d4ed8;
}

.scoreboard {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
  margin-bottom: 14px;
}

.score-card {
  background: var(--surface-elevated);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 10px 8px;
  text-align: center;
}

.score-label {
  display: block;
  font-size: 11px;
  color: var(--muted);
  margin-bottom: 2px;
}

.score-val {
  font-size: 20px;
  font-variant-numeric: tabular-nums;
}

.score-card.player-x .score-val {
  color: var(--x-color);
}

.score-card.player-o .score-val {
  color: var(--o-color);
}

.status-banner {
  text-align: center;
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--surface-elevated);
  border: 1px solid var(--border);
  font-size: 14px;
  font-weight: 600;
  margin-bottom: 16px;
}

.status-banner.winner {
  background: var(--win-bg);
  border-color: var(--win-border);
  color: #6ee7b7;
}

.board {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 10px;
}

.cell {
  aspect-ratio: 1 / 1;
  border-radius: 10px;
  border: 1px solid var(--border);
  background: var(--surface-elevated);
  color: var(--text);
  font-size: 42px;
  font-weight: 800;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: transform 120ms ease, border-color 140ms ease, background 140ms ease;
}

.cell:hover:not(:disabled) {
  border-color: #4f6491;
  transform: translateY(-1px);
}

.cell:disabled {
  cursor: default;
}

.cell.mark-x {
  color: var(--x-color);
}

.cell.mark-o {
  color: var(--o-color);
}

.cell.winning {
  background: var(--win-bg);
  border-color: var(--win-border);
}
`;

    const appJs = `(() => {
  const WIN_LINES = [
    [0, 1, 2],
    [3, 4, 5],
    [6, 7, 8],
    [0, 3, 6],
    [1, 4, 7],
    [2, 5, 8],
    [0, 4, 8],
    [2, 4, 6],
  ];

  const cells = Array.from(document.querySelectorAll('.cell'));
  const statusBanner = document.getElementById('status-banner');
  const scoreXEl = document.getElementById('score-x');
  const scoreOEl = document.getElementById('score-o');
  const scoreDrawEl = document.getElementById('score-draw');
  const playerOLabel = document.getElementById('player-o-label');
  const modePvpBtn = document.getElementById('mode-pvp');
  const modeCpuBtn = document.getElementById('mode-cpu');
  const newRoundBtn = document.getElementById('new-round-btn');
  const resetScoreBtn = document.getElementById('reset-score-btn');

  let board = Array(9).fill('');
  let currentPlayer = 'X';
  let roundOver = false;
  let vsCpu = false;
  let cpuThinking = false;
  const scores = { X: 0, O: 0, draw: 0 };

  function checkWinner(state) {
    for (const line of WIN_LINES) {
      const [a, b, c] = line;
      if (state[a] && state[a] === state[b] && state[a] === state[c]) {
        return { winner: state[a], line };
      }
    }
    if (state.every((v) => v !== '')) {
      return { winner: 'draw', line: [] };
    }
    return null;
  }

  function minimax(state, depth, isMaximizing) {
    const outcome = checkWinner(state);
    if (outcome) {
      if (outcome.winner === 'O') return 10 - depth;
      if (outcome.winner === 'X') return depth - 10;
      return 0;
    }
    let best = isMaximizing ? -Infinity : Infinity;
    for (let i = 0; i < 9; i += 1) {
      if (state[i]) continue;
      state[i] = isMaximizing ? 'O' : 'X';
      const val = minimax(state, depth + 1, !isMaximizing);
      state[i] = '';
      best = isMaximizing ? Math.max(best, val) : Math.min(best, val);
    }
    return best;
  }

  function pickCpuMove(state) {
    const free = state.filter((v) => !v).length;
    if (free === 0 || checkWinner(state)) return -1;
    if (free === 9) return 4;
    let bestScore = -Infinity;
    let bestMove = -1;
    for (let i = 0; i < 9; i += 1) {
      if (state[i]) continue;
      const copy = state.slice();
      copy[i] = 'O';
      const score = minimax(copy, 0, false);
      if (score > bestScore) {
        bestScore = score;
        bestMove = i;
      }
    }
    return bestMove;
  }

  function render(winningLine = []) {
    cells.forEach((cell, idx) => {
      const mark = board[idx];
      cell.textContent = mark;
      cell.classList.toggle('mark-x', mark === 'X');
      cell.classList.toggle('mark-o', mark === 'O');
      cell.classList.toggle('winning', winningLine.includes(idx));
      cell.disabled = roundOver || cpuThinking || Boolean(mark);
    });
    scoreXEl.textContent = String(scores.X);
    scoreOEl.textContent = String(scores.O);
    scoreDrawEl.textContent = String(scores.draw);
  }

  function applyMove(index) {
    if (roundOver || board[index]) return false;
    board[index] = currentPlayer;
    const outcome = checkWinner(board);

    if (outcome) {
      roundOver = true;
      if (outcome.winner === 'draw') {
        scores.draw += 1;
        statusBanner.textContent = 'Round ended in a draw!';
        statusBanner.classList.remove('winner');
      } else {
        scores[outcome.winner] += 1;
        const label = outcome.winner === 'O' && vsCpu ? 'CPU (O)' : \`Player \${outcome.winner}\`;
        statusBanner.textContent = \`\${label} wins the round!\`;
        statusBanner.classList.add('winner');
      }
      render(outcome.line);
      return true;
    }

    currentPlayer = currentPlayer === 'X' ? 'O' : 'X';
    const nextLabel = currentPlayer === 'O' && vsCpu ? 'CPU (O)' : \`Player \${currentPlayer}\`;
    statusBanner.textContent = \`\${nextLabel}'s turn\`;
    statusBanner.classList.remove('winner');
    render();
    return true;
  }

  function handleCellClick(idx) {
    if (cpuThinking || (vsCpu && currentPlayer === 'O')) return;
    if (!applyMove(idx)) return;
    if (vsCpu && !roundOver && currentPlayer === 'O') {
      cpuThinking = true;
      render();
      window.setTimeout(() => {
        cpuThinking = false;
        const cpuIdx = pickCpuMove(board);
        if (cpuIdx !== -1) applyMove(cpuIdx);
      }, 180);
    }
  }

  function startNewRound() {
    cpuThinking = false;
    board = Array(9).fill('');
    currentPlayer = 'X';
    roundOver = false;
    statusBanner.textContent = "Player X's turn";
    statusBanner.classList.remove('winner');
    render();
  }

  function setMode(cpuEnabled) {
    vsCpu = cpuEnabled;
    modePvpBtn.classList.toggle('active', !cpuEnabled);
    modeCpuBtn.classList.toggle('active', cpuEnabled);
    playerOLabel.textContent = cpuEnabled ? 'CPU (O)' : 'Player O';
    startNewRound();
  }

  cells.forEach((cell) => {
    cell.addEventListener('click', () => {
      const idx = Number(cell.dataset.index);
      if (!Number.isNaN(idx)) handleCellClick(idx);
    });
  });

  modePvpBtn.addEventListener('click', () => setMode(false));
  modeCpuBtn.addEventListener('click', () => setMode(true));
  newRoundBtn.addEventListener('click', startNewRound);
  resetScoreBtn.addEventListener('click', () => {
    scores.X = 0;
    scores.O = 0;
    scores.draw = 0;
    startNewRound();
  });

  render();
})();
`;

    const readmeMd = [
      `# Tic-Tac-Toe Web Application`,
      ``,
      `- **Entry Point**: \`index.html\``,
      `- **Assets**: \`styles.css\`, \`app.js\``,
      `- **Features**: 3x3 interactive board, X/O turns, win & draw detection, 2-Player and Vs CPU Minimax AI modes, live scoreboard, New Round and Reset Scores controls.`,
    ].join('\n');

    const files = projectFiles.get(task.project_id) || new Map();
    const now = Date.now() / 1000;
    files.set('index.html', { content: indexHtml, updatedAt: now });
    files.set('styles.css', { content: stylesCss, updatedAt: now });
    files.set('app.js', { content: appJs, updatedAt: now });
    files.set('README.md', { content: readmeMd, updatedAt: now });
    projectFiles.set(task.project_id, files);
    schedulePersist();
    return ['index.html', 'styles.css', 'app.js', 'README.md'];
  }

  if (isStaticWeb) {
    const cleanTitle = (project?.label || 'Static Web Application').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const indexHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${cleanTitle}</title>
  <link rel="stylesheet" href="styles.css" />
</head>
<body>
  <main class="app-card">
    <h1>${cleanTitle}</h1>
    <p class="desc">Standalone web application ready for browser execution.</p>
    <div class="input-row">
      <input id="item-input" type="text" placeholder="Enter an item or note..." />
      <button id="add-btn" type="button">Add</button>
    </div>
    <ul id="item-list" class="item-list"></ul>
  </main>
  <script src="app.js"></script>
</body>
</html>
`;
    const stylesCss = `body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px; background: #0b0f17; color: #f3f6fc; font-family: system-ui, sans-serif; }
.app-card { width: 100%; max-width: 480px; background: #121826; border: 1px solid #27324a; border-radius: 14px; padding: 24px; }
h1 { margin: 8px 0 6px; font-size: 22px; }
.desc { margin: 0 0 16px; color: #93a1be; font-size: 13px; }
.input-row { display: flex; gap: 8px; }
input { flex: 1; padding: 9px 12px; border-radius: 6px; border: 1px solid #27324a; background: #0b0f17; color: #f3f6fc; }
button { padding: 9px 14px; border-radius: 6px; border: 1px solid #3b82f6; background: #2563eb; color: #fff; font-weight: 600; cursor: pointer; }
.item-list { list-style: none; padding: 0; margin: 16px 0 0; display: grid; gap: 8px; }
.item-list li { padding: 8px 12px; border-radius: 6px; background: #1a2234; border: 1px solid #27324a; font-size: 13px; }
`;
    const appJs = `const input = document.getElementById('item-input');
const addBtn = document.getElementById('add-btn');
const list = document.getElementById('item-list');
function addItem() {
  const val = (input?.value || '').trim();
  if (!val || !list) return;
  const li = document.createElement('li');
  li.textContent = val;
  list.appendChild(li);
  input.value = '';
}
addBtn?.addEventListener('click', addItem);
input?.addEventListener('keydown', (e) => { if (e.key === 'Enter') addItem(); });
`;
    const readmeMd = `# ${cleanTitle}\n\nStandalone static web application.\nEntry point: \`index.html\`\n`;
    const files = projectFiles.get(task.project_id) || new Map();
    const now = Date.now() / 1000;
    files.set('index.html', { content: indexHtml, updatedAt: now });
    files.set('styles.css', { content: stylesCss, updatedAt: now });
    files.set('app.js', { content: appJs, updatedAt: now });
    files.set('README.md', { content: readmeMd, updatedAt: now });
    projectFiles.set(task.project_id, files);
    schedulePersist();
    return ['index.html', 'styles.css', 'app.js', 'README.md'];
  }

  const codeFile = useTs ? `${slug}.ts` : `${slug}.py`;
  const testFile = useTs ? `${slug}.test.ts` : `test_${slug}.py`;
  const readmeFile = `${slug}_spec.md`;

  let codeContent = '';
  let testContent = '';

  if (isRateLimiter && useTs) {
    codeContent = [
      `// Generated by VOIDWALKER Developer Agent`,
      `// Task: ${task.original_task}`,
      ``,
      `export interface RateLimitConfig {`,
      `  maxRequests: number;`,
      `  windowMs: number;`,
      `}`,
      ``,
      `export interface RateLimitDecision {`,
      `  allowed: boolean;`,
      `  remaining: number;`,
      `  resetAt: number;`,
      `  reason?: string;`,
      `}`,
      ``,
      `export class ${className} {`,
      `  private hits = new Map<string, { count: number; resetAt: number }>();`,
      ``,
      `  constructor(private readonly config: RateLimitConfig) {`,
      `    if (config.maxRequests <= 0 || config.windowMs <= 0) {`,
      `      throw new Error('maxRequests and windowMs must be positive');`,
      `    }`,
      `  }`,
      ``,
      `  consume(clientKey: string, now = Date.now()): RateLimitDecision {`,
      `    const key = (clientKey ?? '').trim();`,
      patched
        ? `    if (!key) {\n      return { allowed: false, remaining: 0, resetAt: now, reason: 'Empty client key rejected' };\n    }`
        : `    // Initial key normalization`,
      `    const existing = this.hits.get(key);`,
      `    if (!existing || now >= existing.resetAt) {`,
      `      const resetAt = now + this.config.windowMs;`,
      `      this.hits.set(key, { count: 1, resetAt });`,
      `      return { allowed: true, remaining: this.config.maxRequests - 1, resetAt };`,
      `    }`,
      `    if (existing.count >= this.config.maxRequests) {`,
      `      return { allowed: false, remaining: 0, resetAt: existing.resetAt, reason: 'Rate limit exceeded' };`,
      `    }`,
      `    existing.count += 1;`,
      `    return { allowed: true, remaining: this.config.maxRequests - existing.count, resetAt: existing.resetAt };`,
      `  }`,
      `}`,
    ].join('\n');

    testContent = [
      `import { ${className} } from './${slug}';`,
      ``,
      `export function runChecks() {`,
      `  const limiter = new ${className}({ maxRequests: 2, windowMs: 60_000 });`,
      `  const first = limiter.consume('client-1', 1000);`,
      `  const second = limiter.consume('client-1', 1001);`,
      `  const third = limiter.consume('client-1', 1002);`,
      `  if (!first.allowed || !second.allowed || third.allowed) {`,
      `    throw new Error('Window enforcement assertion failed');`,
      `  }`,
      `  const empty = limiter.consume('   ', 1003);`,
      `  if (empty.allowed) throw new Error('Expected empty clientKey rejection');`,
      `  return 'PASS';`,
      `}`,
    ].join('\n');
  } else if (isAuth && useTs) {
    codeContent = [
      `// Generated by VOIDWALKER Developer Agent`,
      `// Task: ${task.original_task}`,
      ``,
      `export interface TokenClaims {`,
      `  sub: string;`,
      `  role: string;`,
      `  exp: number;`,
      `}`,
      ``,
      `export interface ValidationOutcome {`,
      `  valid: boolean;`,
      `  claims?: TokenClaims;`,
      `  error?: string;`,
      `}`,
      ``,
      `export function validateToken(token: string, nowSec = Math.floor(Date.now() / 1000)): ValidationOutcome {`,
      `  const raw = (token ?? '').trim();`,
      patched
        ? `  if (!raw) {\n    return { valid: false, error: 'Token payload must not be empty' };\n  }`
        : `  // Token segment parsing`,
      `  const parts = raw.split('.');`,
      `  if (parts.length !== 3) {`,
      `    return { valid: false, error: 'Malformed token structure' };`,
      `  }`,
      `  try {`,
      `    const decoded = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as TokenClaims;`,
      `    if (!decoded.sub || typeof decoded.exp !== 'number') {`,
      `      return { valid: false, error: 'Missing required claims' };`,
      `    }`,
      `    if (decoded.exp <= nowSec) {`,
      `      return { valid: false, error: 'Token expired' };`,
      `    }`,
      `    return { valid: true, claims: decoded };`,
      `  } catch {`,
      `    return { valid: false, error: 'Invalid claim encoding' };`,
      `  }`,
      `}`,
    ].join('\n');

    testContent = [
      `import { validateToken } from './${slug}';`,
      ``,
      `export function runChecks() {`,
      `  const empty = validateToken('   ');`,
      `  if (empty.valid) throw new Error('Expected empty token rejection');`,
      `  const malformed = validateToken('abc.def');`,
      `  if (malformed.valid) throw new Error('Expected malformed token rejection');`,
      `  return 'PASS';`,
      `}`,
    ].join('\n');
  } else if (isAttendance && !useTs) {
    const attendanceSlug = 'student_attendance';
    const attendanceTestFile = 'test_student_attendance.py';
    const attendanceCode = [
      `"""Student Attendance Management System (Generated by VOIDWALKER).`,
      `Task: ${task.original_task}`,
      `"""`,
      `import hashlib`,
      `import os`,
      `import sqlite3`,
      `from dataclasses import dataclass`,
      `from datetime import date`,
      ``,
      `@dataclass`,
      `class AttendanceSummary:`,
      `    student_id: str`,
      `    present_days: int`,
      `    total_days: int`,
      `    rate_percent: float`,
      ``,
      `class AttendanceManager:`,
      `    def __init__(self, db_path: str = "attendance.db") -> None:`,
      `        self.conn = sqlite3.connect(db_path)`,
      `        self.conn.row_factory = sqlite3.Row`,
      `        self._init_tables()`,
      ``,
      `    def _init_tables(self) -> None:`,
      `        self.conn.executescript("""`,
      `            CREATE TABLE IF NOT EXISTS teachers (username TEXT PRIMARY KEY, password_hash TEXT NOT NULL);`,
      `            CREATE TABLE IF NOT EXISTS students (student_id TEXT PRIMARY KEY, full_name TEXT NOT NULL);`,
      `            CREATE TABLE IF NOT EXISTS attendance (id INTEGER PRIMARY KEY AUTOINCREMENT, student_id TEXT NOT NULL, day TEXT NOT NULL, status TEXT NOT NULL);`,
      `        """)`,
      `        self.conn.commit()`,
      ``,
      `    def register_teacher(self, username: str, password: str) -> None:`,
      `        salt = os.urandom(16).hex()`,
      `        digest = hashlib.sha256(f"{salt}:{password}".encode("utf-8")).hexdigest()`,
      `        self.conn.execute("INSERT OR REPLACE INTO teachers (username, password_hash) VALUES (?, ?)", (username.strip(), f"{salt}$" + digest))`,
      `        self.conn.commit()`,
      ``,
      `    def login_teacher(self, username: str, password: str) -> bool:`,
      `        row = self.conn.execute("SELECT password_hash FROM teachers WHERE username = ?", (username.strip(),)).fetchone()`,
      `        if not row:`,
      `            return False`,
      `        salt, expected = str(row["password_hash"]).split("$", 1)`,
      `        return hashlib.sha256(f"{salt}:{password}".encode("utf-8")).hexdigest() == expected`,
      ``,
      `    def register_student(self, student_id: str, full_name: str) -> dict:`,
      patched
        ? `        if not isinstance(student_id, str) or not student_id.strip():\n            return {"ok": False, "error": "student_id is required"}`
        : `        cleaned_id = student_id.strip()`,
      `        cleaned_id = student_id.strip()`,
      `        self.conn.execute("INSERT OR REPLACE INTO students (student_id, full_name) VALUES (?, ?)", (cleaned_id, full_name.strip()))`,
      `        self.conn.commit()`,
      `        return {"ok": True, "student_id": cleaned_id}`,
      ``,
      `    def list_students(self) -> list[dict]:`,
      `        rows = self.conn.execute("SELECT student_id, full_name FROM students ORDER BY student_id").fetchall()`,
      `        return [{"student_id": r["student_id"], "full_name": r["full_name"]} for r in rows]`,
      ``,
      `    def record(self, student_id: str, status: str, day: date | None = None) -> dict:`,
      patched
        ? `        if not isinstance(student_id, str) or not student_id.strip():\n            return {"ok": False, "error": "student_id is required"}`
        : `        cleaned_id = student_id.strip()`,
      `        cleaned_id = student_id.strip()`,
      `        norm_status = status.strip().lower()`,
      `        if norm_status not in ("present", "absent", "late"):`,
      `            return {"ok": False, "error": f"Unsupported status: {status}"}`,
      `        entry_day = (day or date.today()).isoformat()`,
      `        self.conn.execute("INSERT INTO attendance (student_id, day, status) VALUES (?, ?, ?)", (cleaned_id, entry_day, norm_status))`,
      `        self.conn.commit()`,
      `        return {"ok": True, "student_id": cleaned_id, "date": entry_day, "status": norm_status}`,
      ``,
      `    def summary(self, student_id: str) -> AttendanceSummary:`,
      `        rows = self.conn.execute("SELECT status FROM attendance WHERE student_id = ?", (student_id.strip(),)).fetchall()`,
      `        total = len(rows)`,
      `        present = sum(1 for r in rows if r["status"] in ("present", "late"))`,
      `        rate = round((present / total) * 100.0, 2) if total else 0.0`,
      `        return AttendanceSummary(student_id=student_id, present_days=present, total_days=total, rate_percent=rate)`,
      ``,
      `    def class_report(self, day: date | None = None) -> list[dict]:`,
      `        if day is not None:`,
      `            target_day = day.isoformat()`,
      `            rows = self.conn.execute(`,
      `                "SELECT s.student_id, s.full_name, a.status FROM students s LEFT JOIN attendance a ON s.student_id = a.student_id AND a.day = ? ORDER BY s.student_id",`,
      `                (target_day,),`,
      `            ).fetchall()`,
      `            return [{"student_id": r["student_id"], "full_name": r["full_name"], "day": target_day, "status": r["status"] or "unmarked"} for r in rows]`,
      `        return [`,
      `            {`,
      `                "student_id": s["student_id"],`,
      `                "full_name": s["full_name"],`,
      `                "present_days": (rep := self.summary(s["student_id"])).present_days,`,
      `                "total_days": rep.total_days,`,
      `                "rate_percent": rep.rate_percent,`,
      `            }`,
      `            for s in self.list_students()`,
      `        ]`,
    ].join('\n');

    const attendanceTests = [
      `from student_attendance import AttendanceManager`,
      ``,
      `def test_attendance_workflow():`,
      `    mgr = AttendanceManager(":memory:")`,
      `    mgr.register_teacher("prof_ada", "secure_pass")`,
      `    assert mgr.login_teacher("prof_ada", "secure_pass") is True`,
      `    mgr.register_student("stu_01", "Aarav Sharma")`,
      `    assert len(mgr.list_students()) == 1`,
      `    res = mgr.record("stu_01", "present")`,
      `    assert res["ok"] is True`,
      `    assert mgr.summary("stu_01").rate_percent == 100.0`,
      `    report = mgr.class_report()`,
      `    assert len(report) == 1 and report[0]["rate_percent"] == 100.0`,
      ``,
      `def test_attendance_empty_student():`,
      `    mgr = AttendanceManager(":memory:")`,
      `    res = mgr.record("   ", "present")`,
      `    assert res["ok"] is False`,
    ].join('\n');

    const attendanceSpec = [
      `# STUDENT ATTENDANCE MANAGEMENT SYSTEM`,
      ``,
      `- **Task ID**: \`${task.task_id}\``,
      `- **Project**: \`${task.project_id}\``,
      `- **Execution Mode**: \`${task.execution_mode || 'autonomous'}\``,
      `- **Selected Agents**: \`${(task.selected_agents || []).join(', ')}\``,
      `- **Storage**: SQLite (\`attendance.db\`) with teacher password hashing`,
    ].join('\n');

    const files = projectFiles.get(task.project_id) || new Map();
    const now = Date.now() / 1000;
    files.set(`${attendanceSlug}.py`, { content: attendanceCode, updatedAt: now });
    files.set(attendanceTestFile, { content: attendanceTests, updatedAt: now });
    files.set(`${attendanceSlug}_spec.md`, { content: attendanceSpec, updatedAt: now });
    projectFiles.set(task.project_id, files);
    schedulePersist();
    return [`${attendanceSlug}.py`, attendanceTestFile, `${attendanceSlug}_spec.md`];
  } else if (useTs) {
    codeContent = [
      `// Generated by VOIDWALKER Developer Agent`,
      `// Task: ${task.original_task}`,
      `export interface ExecutionInput {`,
      `  payload: string;`,
      `  strictMode?: boolean;`,
      `}`,
      ``,
      `export interface ExecutionResult {`,
      `  ok: boolean;`,
      `  module: string;`,
      `  summary: string;`,
      `  validated: boolean;`,
      `}`,
      ``,
      `export function execute_${slug}(input: ExecutionInput): ExecutionResult {`,
      `  const trimmed = (input?.payload ?? '').trim();`,
      patched
        ? `  if (!trimmed) {\n    return { ok: false, module: '${slug}', summary: 'Empty payload rejected safely', validated: true };\n  }`
        : `  // Initial validation pass`,
      `  return {`,
      `    ok: true,`,
      `    module: '${slug}',`,
      `    summary: \`Processed ${slug}: \${trimmed}\`,`,
      `    validated: true,`,
      `  };`,
      `}`,
    ].join('\n');

    testContent = [
      `import { execute_${slug} } from './${slug}';`,
      ``,
      `export function runChecks() {`,
      `  const valid = execute_${slug}({ payload: 'sample-data', strictMode: true });`,
      `  if (!valid.ok) throw new Error('Expected valid payload to succeed');`,
      `  const empty = execute_${slug}({ payload: '   ' });`,
      `  if (empty.ok) throw new Error('Expected empty payload to be rejected');`,
      `  return 'PASS';`,
      `}`,
    ].join('\n');
  } else {
    codeContent = [
      `"""Generated by VOIDWALKER Developer Agent.`,
      `Task: ${task.original_task}`,
      `"""`,
      ``,
      `def execute_${slug}(payload: str) -> dict:`,
      patched
        ? `    if not isinstance(payload, str) or not payload.strip():\n        return {"ok": False, "error": "Payload must be a non-empty string"}`
        : `    cleaned = payload.strip()`,
      patched ? `    cleaned = payload.strip()` : `    # Initial execution path`,
      `    return {`,
      `        "ok": True,`,
      `        "module": "${slug}",`,
      `        "output": f"Executed ${slug} for {cleaned}",`,
      `    }`,
    ].join('\n');

    testContent = [
      `from ${slug} import execute_${slug}`,
      ``,
      `def test_${slug}_valid():`,
      `    res = execute_${slug}("sample")`,
      `    assert res["ok"] is True`,
      ``,
      `def test_${slug}_empty():`,
      `    res = execute_${slug}("   ")`,
      `    assert res["ok"] is False`,
    ].join('\n');
  }

  const docContent = [
    `# ${slug.replace(/_/g, ' ').toUpperCase()}`,
    ``,
    `- **Task ID**: \`${task.task_id}\``,
    `- **Project**: \`${task.project_id}\``,
    `- **Goal**: ${task.original_task}`,
    `- **Runtime Stack**: ${useTs ? 'TypeScript (Node 22)' : 'Python 3.12'}`,
    `- **RAG Context Docs**: ${(task.retrieved_docs || []).length > 0 ? task.retrieved_docs.join(', ') : 'Baseline conventions'}`,
    `- **Verification**: ${patched ? 'Self-corrected via Debugger & verified by Tester' : 'Passed all Tester checks'}`,
  ].join('\n');

  const files = projectFiles.get(task.project_id) || new Map();
  const now = Date.now() / 1000;
  files.set(codeFile, { content: codeContent, updatedAt: now });
  files.set(testFile, { content: testContent, updatedAt: now });
  files.set(readmeFile, { content: docContent, updatedAt: now });
  projectFiles.set(task.project_id, files);
  schedulePersist();

  return [codeFile, testFile, readmeFile];
}

function setActiveAgent(agentId, taskId, subtaskText, status = 'running') {
  const prevAgent = systemState.active_agent;
  if (prevAgent && prevAgent !== agentId) {
    const prev = agentStates.get(prevAgent);
    if (prev && (prev.status === 'running' || prev.status === 'active')) {
      prev.status = 'completed';
      prev.active_task_id = null;
      prev.current_subtask = '';
    }
  }

  systemState.active_agent = agentId;
  systemState.active_task_id = taskId;

  if (agentId) {
    const ag = agentStates.get(agentId);
    if (ag) {
      ag.status = status;
      ag.active_task_id = taskId;
      ag.current_subtask = subtaskText;
      ag.last_run_at = Date.now() / 1000;
    }
  }

  if (prevAgent !== agentId && agentId) {
    const handoff = {
      id: `ho_${crypto.randomBytes(4).toString('hex')}`,
      task_id: taskId,
      from_agent: prevAgent,
      to_agent: agentId,
      reason: subtaskText,
      timestamp: Date.now() / 1000,
    };
    agentHandoffs.unshift(handoff);
    if (agentHandoffs.length > 100) agentHandoffs.pop();

    addTimelineEvent({
      task_id: taskId,
      project_id: tasks.get(taskId)?.project_id || null,
      type: 'agent_switch',
      from_agent: prevAgent,
      to_agent: agentId,
      agent: agentId,
      title: `Switched ${prevAgent ? `${prevAgent} -> ` : ''}${agentId}`,
      detail: subtaskText,
    });

    broadcastEvent(taskId, {
      type: 'agent_switch',
      task_id: taskId,
      from_agent: prevAgent,
      to_agent: agentId,
      subtask: subtaskText,
      timestamp: handoff.timestamp,
    });
  }
  schedulePersist();
}

function finalizeAgentIdle(lastAgentId, finalStatus = 'completed') {
  if (lastAgentId) {
    const ag = agentStates.get(lastAgentId);
    if (ag) {
      ag.status = finalStatus;
      ag.active_task_id = null;
      ag.current_subtask = '';
    }
  }
  systemState.active_agent = null;
  systemState.active_task_id = null;
  schedulePersist();
}

function clearTaskTimers(taskId) {
  const set = activeTimers.get(taskId);
  if (set) {
    for (const t of set) clearTimeout(t);
    set.clear();
  }
}

function scheduleStep(taskId, delayMs, fn) {
  if (!activeTimers.has(taskId)) {
    activeTimers.set(taskId, new Set());
  }
  const timer = setTimeout(() => {
    activeTimers.get(taskId)?.delete(timer);
    const task = tasks.get(taskId);
    if (!task || task.status === 'failed' || task.status === 'cancelled') return;
    fn(task);
  }, delayMs);
  activeTimers.get(taskId).add(timer);
}

// ── Dynamic Multi-Agent Pipeline Runner (Autonomous & Manual) ──────────────
const STAGE_LABELS = {
  planner: 'Decompose goal & assess approval policy',
  researcher: 'Query 768-dim RAG store for domain context',
  architect: 'Design module boundaries & workspace layout',
  developer: 'Generate source, tests, and specification files',
  tester: 'Verify functional behavior & edge cases',
  debugger: 'Diagnose root cause & prepare corrective patch',
  reviewer: 'Audit security, confinement, and deliverables',
  memory: 'Index completed outcome into semantic memory',
};

function buildInitialSubtasks(selectedAgents, slug) {
  return selectedAgents.map((agent, idx) => ({
    id: `st_${idx + 1}`,
    title: `${agent.charAt(0).toUpperCase() + agent.slice(1)}: ${STAGE_LABELS[agent] || slug}`,
    agent,
    status: 'pending',
  }));
}

function runDynamicPipeline(taskId, startIndex = 0, ctx = {}) {
  const task = tasks.get(taskId);
  if (!task) return;

  const selected = Array.isArray(task.selected_agents) && task.selected_agents.length > 0
    ? task.selected_agents
    : CANONICAL_AGENT_ORDER;

  if (!Array.isArray(task.subtasks) || task.subtasks.length === 0) {
    task.subtasks = buildInitialSubtasks(selected, deriveSlug(task.original_task));
  }

  let idx = startIndex;
  const maxRetries = Math.max(0, Math.min(5, Number(runtimeConfig.max_retries) || 2));
  const retriesUsed = ctx.retriesUsed || 0;
  const approvalGranted = Boolean(ctx.approvalGranted);

  // Advance index past debugger in autonomous mode unless triggered by failure
  while (
    idx < selected.length &&
    selected[idx] === 'debugger' &&
    task.execution_mode !== 'manual' &&
    !ctx.needsDebugger
  ) {
    if (task.subtasks[idx]) task.subtasks[idx].status = 'skipped';
    idx += 1;
  }

  if (idx >= selected.length) {
    finalizeTaskCompleted(task);
    return;
  }

  const agentId = selected[idx];
  const delayMs = idx === 0 && startIndex === 0 ? 250 : 650;

  scheduleStep(taskId, delayMs, (t) => {
    // Check human-in-the-loop approval gate before sensitive Developer mutations (or Architect if Developer absent)
    const isGateStage =
      agentId === 'developer' ||
      (agentId === 'architect' && !selected.includes('developer'));
    if (t.requires_approval && !approvalGranted && isGateStage && !t.approval_id) {
      const approvalId = `appr_${crypto.randomBytes(4).toString('hex')}`;
      const slug = deriveSlug(t.original_task);
      const reason = /\b(deploy|production|drop|delete|wipe|truncate|overwrite|external_api|release)\b/i.test(t.original_task)
        ? 'Task involves a sensitive or production-impacting operation that requires human authorization.'
        : 'Operator requested a manual human approval checkpoint prior to workspace code generation.';

      const approvalRecord = {
        approval_id: approvalId,
        task_id: taskId,
        project_id: t.project_id,
        agent: agentId,
        operation: `Authorize ${agentId} execution for "${slug}" in ${t.project_id}`,
        reason,
        risk_level: /\b(drop|delete|wipe|production|deploy)\b/i.test(t.original_task) ? 'high' : 'medium',
        details: t.original_task,
        status: 'pending',
        created_at: Date.now() / 1000,
        resolved_at: null,
      };
      approvals.set(approvalId, approvalRecord);

      t.status = 'awaiting_approval';
      t.approval_id = approvalId;
      t.paused_index = idx;
      t.active_agent = agentId;
      t.current_subtask = reason;
      t.subtask_status = 'waiting';
      t.updated_at = Date.now() / 1000;

      const ag = agentStates.get(agentId);
      if (ag) {
        ag.status = 'waiting';
        ag.active_task_id = taskId;
        ag.current_subtask = reason;
      }
      systemState.active_agent = null;
      schedulePersist();

      addTimelineEvent({
        task_id: taskId,
        project_id: t.project_id,
        type: 'approval_required',
        agent: agentId,
        title: 'Human approval requested',
        detail: `${approvalRecord.operation} — ${reason}`,
      });
      addLog('warn', agentId, taskId, `Paused for human approval (${approvalId}): ${reason}`);
      broadcastEvent(taskId, {
        type: 'approval_required',
        task_id: taskId,
        approval: approvalRecord,
        status: 'awaiting_approval',
        current_subtask: t.current_subtask,
      });
      return;
    }

    executeSingleStage(t, agentId, idx, selected, { ...ctx, retriesUsed, approvalGranted });
  });
}

function executeSingleStage(t, agentId, idx, selected, ctx) {
  const taskId = t.task_id;
  const now = Date.now() / 1000;
  const slug = deriveSlug(t.original_task);
  const ag = agentStates.get(agentId);
  const subtask = t.subtasks[idx];

  setActiveAgent(agentId, taskId, STAGE_LABELS[agentId] || `Running ${agentId}`, 'running');
  if (subtask) subtask.status = 'in_progress';
  t.active_agent = agentId;
  t.updated_at = now;

  if (agentId === 'planner') {
    t.status = 'analyzing';
    t.current_subtask = 'Planner: analyzing goal and execution plan';
    const out = `Planned ${selected.length} stage(s) (${selected.join(' -> ')}) in ${t.execution_mode} mode${t.requires_approval ? ' with approval gate' : ''}.`;
    recordStageSuccess(t, ag, subtask, 'planner', out, 0.96);
    runDynamicPipeline(taskId, idx + 1, ctx);
    return;
  }

  if (agentId === 'researcher') {
    t.status = 'researching';
    t.current_subtask = 'Researcher: retrieving 768-dim RAG context';
    const topK = Math.max(1, Math.min(8, Number(runtimeConfig.rag_top_k) || 4));
    const hits = searchRag(t.original_task, 'all', 'all').slice(0, topK);
    t.retrieved_docs = hits.map((h) => h.id);
    t.retrieved_doc_details = hits.map((h) => ({
      id: h.id,
      document_type: h.document_type,
      agent_name: h.agent_name,
      score: h.score,
      snippet: h.content.slice(0, 180),
    }));
    const out = hits.length > 0
      ? `Retrieved ${hits.length} vector-matched doc(s) (${hits.map((h) => h.id).join(', ')}).`
      : 'No prior matching docs found; proceeding with clean baseline conventions.';
    recordToolRun({
      tool: 'rag_vector_search',
      agent: 'researcher',
      task_id: taskId,
      project_id: t.project_id,
      status: 'ok',
      duration_ms: 14 + hits.length * 4,
      summary: out,
    });
    recordStageSuccess(t, ag, subtask, 'researcher', out, 0.93);
    runDynamicPipeline(taskId, idx + 1, ctx);
    return;
  }

  if (agentId === 'architect') {
    t.status = 'planning';
    t.current_subtask = 'Architect: designing module interfaces & file topology';
    const out = `Designed module topology "${slug}" for workspace ${t.project_id}.`;
    recordStageSuccess(t, ag, subtask, 'architect', out, 0.95);
    runDynamicPipeline(taskId, idx + 1, ctx);
    return;
  }

  if (agentId === 'developer') {
    t.status = 'executing';
    const patched = Boolean(ctx.patched);
    t.current_subtask = patched
      ? 'Developer: applying self-correction guard-clause patch'
      : 'Developer: generating workspace modules and tests';
    const generated = generateArtifactsForTask(t, patched);
    t.generated_files = generated;
    const out = patched
      ? `Patched ${generated[0]} with input validation guard.`
      : `Created ${generated.length} workspace file(s): ${generated.join(', ')}.`;
    recordToolRun({
      tool: 'workspace_file_write',
      agent: 'developer',
      task_id: taskId,
      project_id: t.project_id,
      status: 'ok',
      duration_ms: 24,
      summary: out,
    });
    addTimelineEvent({
      task_id: taskId,
      project_id: t.project_id,
      type: 'file_generated',
      agent: 'developer',
      title: patched ? `Patched ${generated[0]}` : `Generated ${generated.length} files`,
      detail: generated.join(', '),
    });
    broadcastEvent(taskId, {
      type: 'file_generated',
      task_id: taskId,
      project_id: t.project_id,
      files: generated,
      active_agent: 'developer',
      status: t.status,
    });
    recordStageSuccess(t, ag, subtask, 'developer', out, patched ? 0.97 : 0.94);
    runDynamicPipeline(taskId, idx + 1, ctx);
    return;
  }

  if (agentId === 'tester') {
    t.status = 'testing';
    t.current_subtask = ctx.patched
      ? `Tester: re-verifying patched artifacts (Retry #${ctx.retriesUsed || 1})`
      : 'Tester: running automated verification assertions';
    if (ag) ag.runs += 1;

    const maxRetries = Math.max(0, Math.min(5, Number(runtimeConfig.max_retries) || 2));
    if (t.simulate_failure && !ctx.patched) {
      const failMsg = `AssertionError in ${t.generated_files[1] || 'test_suite'}: whitespace-only identifier was not rejected cleanly.`;
      if (ag) {
        ag.errors += 1;
        ag.last_output = failMsg;
        ag.status = 'failed';
        ag.active_task_id = null;
      }
      const failureRecord = {
        id: `fail_${crypto.randomBytes(4).toString('hex')}`,
        task_id: taskId,
        project_id: t.project_id,
        agent: 'tester',
        error: failMsg,
        retry_count: (ctx.retriesUsed || 0) + 1,
        resolved: false,
        timestamp: now,
      };
      failures.unshift(failureRecord);
      recordToolRun({
        tool: 'verification_suite_runner',
        agent: 'tester',
        task_id: taskId,
        project_id: t.project_id,
        status: 'error',
        duration_ms: 38,
        summary: failMsg,
      });
      t.agent_activity.push({
        agent: 'tester',
        status: 'failed',
        output: failMsg,
        confidence: 0.42,
        timestamp: now,
      });
      addTimelineEvent({
        task_id: taskId,
        project_id: t.project_id,
        type: 'error',
        agent: 'tester',
        title: 'Verification failed',
        detail: failMsg,
      });
      addLog('error', 'tester', taskId, failMsg);

      const canSelfCorrect =
        (selected.includes('debugger') || t.execution_mode === 'autonomous') &&
        (ctx.retriesUsed || 0) < maxRetries;
      if (!canSelfCorrect) {
        if (subtask) subtask.status = 'failed';
        t.status = 'failed';
        t.error = failMsg;
        t.current_subtask = 'Verification failed (Debugger not active or retry limit reached)';
        finalizeAgentIdle('tester', 'failed');
        schedulePersist();
        broadcastEvent(taskId, { type: 'status_update', task_id: taskId, status: 'failed', error: failMsg });
        return;
      }

      // Trigger Debugger -> optional Developer patch -> Tester re-verify
      runSelfCorrectionStep(t, idx, selected, { ...ctx, failureRecord, retriesUsed: (ctx.retriesUsed || 0) + 1 });
      return;
    }

    if (ctx.failureRecord) {
      ctx.failureRecord.resolved = true;
    }

    let out = ctx.patched
      ? `All verification assertions passed on retry #${ctx.retriesUsed || 1}.`
      : `All checks passed${t.generated_files.length ? ` on ${t.generated_files.join(', ')}` : ''}.`;

    if (t.generated_files.includes('index.html')) {
      const filesMap = projectFiles.get(t.project_id) || new Map();
      const html = filesMap.get('index.html')?.content || '';
      const css = filesMap.get('styles.css')?.content || '';
      const js = filesMap.get('app.js')?.content || '';
      const missing = [];
      if (!html.trim()) missing.push('index.html');
      if (html.includes('styles.css') && !css.trim()) missing.push('styles.css');
      if (html.includes('app.js') && !js.trim()) missing.push('app.js');
      if (missing.length > 0) {
        const errMsg = `Static app verification failed: missing ${missing.join(', ')}`;
        if (ag) {
          ag.errors += 1;
          ag.last_output = errMsg;
          ag.status = 'failed';
          ag.active_task_id = null;
        }
        if (subtask) subtask.status = 'failed';
        t.status = 'failed';
        t.error = errMsg;
        finalizeAgentIdle('tester', 'failed');
        schedulePersist();
        broadcastEvent(taskId, { type: 'status_update', task_id: taskId, status: 'failed', error: errMsg });
        return;
      }
      const hasTicTacToeChecks = js.includes('WIN_LINES') && js.includes('checkWinner');
      out = hasTicTacToeChecks
        ? 'Verified Tic-Tac-Toe index.html, styles.css, and app.js (3x3 grid, turn switching, win/draw rules, and reset controls).'
        : 'Verified static web app entry point index.html and linked CSS/JS assets.';
    }

    if (ag) {
      ag.successes += 1;
      ag.last_output = out;
      ag.status = 'completed';
      ag.active_task_id = null;
      ag.current_subtask = '';
    }
    if (subtask) subtask.status = 'completed';
    recordToolRun({
      tool: 'verification_suite_runner',
      agent: 'tester',
      task_id: taskId,
      project_id: t.project_id,
      status: 'ok',
      duration_ms: 31,
      summary: out,
    });
    t.agent_activity.push({ agent: 'tester', status: 'completed', output: out, confidence: 0.98, timestamp: now });
    addLog('info', 'tester', taskId, out);
    broadcastEvent(taskId, { type: 'status_update', task_id: taskId, status: t.status, active_agent: 'tester', current_subtask: t.current_subtask });
    runDynamicPipeline(taskId, idx + 1, ctx);
    return;
  }

  if (agentId === 'debugger') {
    t.status = 'debugging';
    t.current_subtask = 'Debugger: auditing workspace edge cases & validation rules';
    const diag = {
      id: `diag_${crypto.randomBytes(4).toString('hex')}`,
      task_id: taskId,
      project_id: t.project_id,
      agent: 'debugger',
      root_cause: 'Input validation checked length after normalization without guarding empty strings.',
      evidence: `Manual or automated inspection of ${t.project_id} workspace artifacts.`,
      proposed_correction: 'Enforce explicit empty/whitespace rejection guard.',
      confidence: 0.94,
      retry_count: ctx.retriesUsed || 1,
      status: 'patched',
      timestamp: now,
    };
    diagnoses.unshift(diag);
    t.diagnosis = diag;
    recordStageSuccess(t, ag, subtask, 'debugger', `Diagnosed: ${diag.proposed_correction}`, 0.94);
    runDynamicPipeline(taskId, idx + 1, { ...ctx, patched: true });
    return;
  }

  if (agentId === 'reviewer') {
    t.status = 'reviewing';
    t.current_subtask = 'Reviewer: auditing security & quality compliance';
    const out = `Audited ${t.generated_files.length} deliverable(s) in ${t.project_id}. No path-safety or secret exposure issues found.`;
    recordToolRun({
      tool: 'security_static_audit',
      agent: 'reviewer',
      task_id: taskId,
      project_id: t.project_id,
      status: 'ok',
      duration_ms: 18,
      summary: out,
    });
    recordStageSuccess(t, ag, subtask, 'reviewer', out, 0.97);
    runDynamicPipeline(taskId, idx + 1, ctx);
    return;
  }

  if (agentId === 'memory') {
    t.status = 'indexing';
    t.current_subtask = 'Memory: persisting outcome & indexing 768-dim knowledge';
    const newDocId = `doc_${crypto.randomBytes(4).toString('hex')}`;
    const summaryText = `Task "${t.original_task}" completed in project ${t.project_id}. Generated: ${t.generated_files.join(', ') || 'analysis only'}.${t.diagnosis ? ` Self-corrected: ${t.diagnosis.proposed_correction}` : ''}`;
    ragDocuments.unshift({
      id: newDocId,
      content: summaryText,
      document_type: 'task_outcome',
      agent_name: 'memory',
      project_id: t.project_id,
      task_id: taskId,
      source: `task:${taskId}`,
      vector_dim: VECTOR_DIM,
      created_at: now,
    });
    ragVectors.set(newDocId, computeEmbedding768(summaryText));
    recordToolRun({
      tool: 'memory_rag_index',
      agent: 'memory',
      task_id: taskId,
      project_id: t.project_id,
      status: 'ok',
      duration_ms: 15,
      summary: `Indexed ${newDocId} into 768-dim RAG store`,
    });
    conversations.unshift({
      id: `conv_${crypto.randomBytes(4).toString('hex')}`,
      task_id: taskId,
      project_id: t.project_id,
      role: 'assistant',
      agent: 'memory',
      summary: summaryText,
      timestamp: now,
    });
    const out = `Indexed task outcome as ${newDocId} in semantic memory.`;
    recordStageSuccess(t, ag, subtask, 'memory', out, 0.99);
    runDynamicPipeline(taskId, idx + 1, ctx);
  }
}

function recordStageSuccess(t, ag, subtask, agentId, out, confidence) {
  const now = Date.now() / 1000;
  if (ag) {
    ag.runs += 1;
    ag.successes += 1;
    ag.last_output = out;
    ag.confidence = confidence;
    ag.status = 'completed';
    ag.active_task_id = null;
    ag.current_subtask = '';
    ag.last_run_at = now;
  }
  if (subtask) subtask.status = 'completed';
  t.agent_activity.push({ agent: agentId, status: 'completed', output: out, confidence, timestamp: now });
  addLog('info', agentId, t.task_id, out);
  broadcastEvent(t.task_id, {
    type: 'status_update',
    task_id: t.task_id,
    status: t.status,
    active_agent: agentId,
    current_subtask: t.current_subtask,
  });
  schedulePersist();
}

function runSelfCorrectionStep(t, testerIdx, selected, ctx) {
  const taskId = t.task_id;
  scheduleStep(taskId, 750, (t2) => {
    setActiveAgent('debugger', taskId, 'Diagnosing test failure & generating patch', 'running');
    t2.status = 'debugging';
    t2.active_agent = 'debugger';
    t2.current_subtask = 'Debugger: analyzing root cause & generating patch';
    const now = Date.now() / 1000;
    t2.updated_at = now;

    const diag = {
      id: `diag_${crypto.randomBytes(4).toString('hex')}`,
      task_id: taskId,
      project_id: t2.project_id,
      agent: 'debugger',
      root_cause: 'Input whitespace trimming ran without rejecting empty identifiers.',
      evidence: `Failed assertion in ${t2.generated_files[1] || 'test suite'} on blank input.`,
      proposed_correction: 'Add guard clause rejecting empty or whitespace-only identifiers.',
      confidence: 0.94,
      retry_count: ctx.retriesUsed,
      status: 'patched',
      timestamp: now,
    };
    diagnoses.unshift(diag);
    t2.diagnosis = diag;

    const dbgIdx = selected.indexOf('debugger');
    if (dbgIdx !== -1 && t2.subtasks[dbgIdx]) {
      t2.subtasks[dbgIdx].status = 'completed';
    }
    const dbgAg = agentStates.get('debugger');
    if (dbgAg) {
      dbgAg.runs += 1;
      dbgAg.successes += 1;
      dbgAg.last_output = diag.proposed_correction;
      dbgAg.confidence = diag.confidence;
      dbgAg.status = 'completed';
      dbgAg.active_task_id = null;
      dbgAg.current_subtask = '';
    }
    recordToolRun({
      tool: 'root_cause_patcher',
      agent: 'debugger',
      task_id: taskId,
      project_id: t2.project_id,
      status: 'ok',
      duration_ms: 32,
      summary: diag.proposed_correction,
    });
    t2.agent_activity.push({
      agent: 'debugger',
      status: 'completed',
      output: `Diagnosed (94% conf): ${diag.proposed_correction}`,
      confidence: diag.confidence,
      timestamp: now,
    });
    addTimelineEvent({
      task_id: taskId,
      project_id: t2.project_id,
      type: 'diagnosis',
      agent: 'debugger',
      title: 'Root-cause diagnosis complete',
      detail: diag.proposed_correction,
    });
    addLog('warn', 'debugger', taskId, `Diagnosis: ${diag.root_cause}`);
    broadcastEvent(taskId, { type: 'diagnosis', task_id: taskId, diagnosis: diag, active_agent: 'debugger' });

    scheduleStep(taskId, 700, (t3) => {
      if (selected.includes('developer')) {
        setActiveAgent('developer', taskId, 'Applying Debugger guard-clause patch', 'running');
        t3.status = 'executing';
        t3.active_agent = 'developer';
        t3.generated_files = generateArtifactsForTask(t3, true);
        const devAg = agentStates.get('developer');
        const msg = `Patched ${t3.generated_files[0]} with empty-input validation guard.`;
        if (devAg) {
          devAg.runs += 1;
          devAg.successes += 1;
          devAg.last_output = msg;
          devAg.status = 'completed';
          devAg.active_task_id = null;
          devAg.current_subtask = '';
        }
        t3.agent_activity.push({ agent: 'developer', status: 'completed', output: msg, confidence: 0.97, timestamp: Date.now() / 1000 });
        addLog('info', 'developer', taskId, msg);
      }
      runDynamicPipeline(taskId, testerIdx, { ...ctx, patched: true, needsDebugger: true });
    });
  });
}

function finalizeTaskCompleted(t) {
  const now = Date.now() / 1000;
  const selected = t.selected_agents || CANONICAL_AGENT_ORDER;
  const lastAgent = selected[selected.length - 1] || 'memory';
  const summaryText = `Completed "${t.original_task}" in ${t.execution_mode} mode (${selected.join(', ')}) for project ${t.project_id}.${t.generated_files.length ? ` Generated: ${t.generated_files.join(', ')}.` : ''}`;

  t.status = 'completed';
  t.subtask_status = 'completed';
  t.active_agent = null;
  t.current_subtask = 'Completed across selected agent stages';
  t.result = summaryText;
  t.updated_at = now;

  addTimelineEvent({
    task_id: t.task_id,
    project_id: t.project_id,
    type: 'task_completed',
    agent: lastAgent,
    title: 'Task completed',
    detail: summaryText,
  });
  finalizeAgentIdle(lastAgent, 'completed');
  schedulePersist();
  broadcastEvent(t.task_id, {
    type: 'status_update',
    task_id: t.task_id,
    status: 'completed',
    active_agent: null,
    current_subtask: t.current_subtask,
    result: t.result,
    generated_files: t.generated_files,
  });
}

// ── Minimal Pure-Node ZIP Builder (Store Method + CRC32) ───────────────────
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function toDosDateTime(epochSec) {
  const d = epochSec ? new Date(epochSec * 1000) : new Date();
  const year = Math.max(1980, d.getFullYear());
  const dosDate = ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  const dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  return { dosTime, dosDate };
}

function buildZipBuffer(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { name, content, updatedAt } of entries) {
    const cleanName = String(name || '').replace(/\\/g, '/').replace(/^\/+/, '');
    const nameBuf = Buffer.from(cleanName, 'utf8');
    const rawBuf = Buffer.isBuffer(content) ? content : Buffer.from(String(content ?? ''), 'utf8');
    const compressedBuf = zlib.deflateRawSync(rawBuf, { level: 6 });
    const useDeflate = compressedBuf.length < rawBuf.length;
    const payloadBuf = useDeflate ? compressedBuf : rawBuf;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(rawBuf);
    const { dosTime, dosDate } = toDosDateTime(updatedAt);

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 flag
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(payloadBuf.length, 18);
    local.writeUInt32LE(rawBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);

    localParts.push(local, payloadBuf);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE((3 << 8) | 20, 4); // UNIX + version 2.0
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(dosTime, 12);
    central.writeUInt16LE(dosDate, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(payloadBuf.length, 20);
    central.writeUInt32LE(rawBuf.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE((0o100644 << 16) >>> 0, 38); // regular file perms for cross-OS extractors
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);

    centralParts.push(central);
    offset += local.length + payloadBuf.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

// ── Health & System Endpoints ──────────────────────────────────────────────
app.get('/api/v1/health', (_req, res) => {
  const activeTasks = Array.from(tasks.values()).filter(
    (t) => !['completed', 'failed', 'cancelled'].includes(t.status)
  ).length;

  res.json({
    status: 'ok',
    runtime_mode: 'development_simulation',
    is_simulated: true,
    ollama_status: 'unavailable',
    simulation_notice:
      'Cloud preview runtime runs deterministic orchestration without local Ollama inference. Connect an external FastAPI + Ollama server in Settings for live qwen3:4b execution.',
    memory_db: 'connected',
    workspace_manager: 'connected',
    persistence: fs.existsSync(STATE_FILE) ? 'synced' : 'memory',
    vector_store: `pure-python-compat (${VECTOR_DIM}-dim)`,
    rag_documents: ragDocuments.length,
    tool_runs: toolRuns.length,
    active_agent: systemState.active_agent,
    active_task_id: systemState.active_task_id,
    active_tasks: activeTasks,
    provider: runtimeConfig.provider,
    model: runtimeConfig.model,
    embedding_model: runtimeConfig.embedding_model,
    uptime_seconds: Math.floor((Date.now() - startedAt) / 1000),
  });
});

app.get('/api/v1/config', (_req, res) => {
  res.json({
    ...runtimeConfig,
    runtime_mode: 'development_simulation',
    is_simulated: true,
  });
});

app.patch('/api/v1/config', (req, res) => {
  const body = req.body || {};
  if (typeof body.provider === 'string' && body.provider.trim()) {
    runtimeConfig.provider = body.provider.trim().slice(0, 80);
  }
  if (typeof body.model === 'string' && body.model.trim()) {
    runtimeConfig.model = body.model.trim().slice(0, 80);
  }
  if (typeof body.embedding_model === 'string' && body.embedding_model.trim()) {
    runtimeConfig.embedding_model = body.embedding_model.trim().slice(0, 80);
  }
  if (typeof body.ollama_base_url === 'string' && body.ollama_base_url.trim()) {
    runtimeConfig.ollama_base_url = body.ollama_base_url.trim().slice(0, 160);
  }
  if (body.temperature !== undefined) {
    const t = Number(body.temperature);
    if (!Number.isNaN(t) && t >= 0 && t <= 2) runtimeConfig.temperature = t;
  }
  if (body.max_retries !== undefined) {
    const r = Number(body.max_retries);
    if (!Number.isNaN(r) && r >= 0 && r <= 10) runtimeConfig.max_retries = Math.round(r);
  }
  if (body.request_timeout !== undefined) {
    const to = Number(body.request_timeout);
    if (!Number.isNaN(to) && to >= 5 && to <= 300) runtimeConfig.request_timeout = Math.round(to);
  }
  if (body.rag_top_k !== undefined) {
    const k = Number(body.rag_top_k);
    if (!Number.isNaN(k) && k >= 1 && k <= 12) runtimeConfig.rag_top_k = Math.round(k);
  }
  addLog('info', 'system', null, `Updated configuration (${runtimeConfig.provider} / ${runtimeConfig.model})`);
  schedulePersist();
  res.json({ status: 'updated', config: { ...runtimeConfig } });
});

app.get('/api/v1/profile', (_req, res) => {
  res.json({ ...userProfile });
});

app.patch('/api/v1/profile', (req, res) => {
  const body = req.body || {};
  if (body.name !== undefined) {
    const cleanName = String(body.name || '').trim();
    if (!cleanName) {
      return apiError(res, 400, 'Invalid profile name', 'Name cannot be empty');
    }
    userProfile.name = cleanName.slice(0, 100);
  }
  if (body.email !== undefined) {
    userProfile.email = String(body.email || '').trim().slice(0, 160);
  }
  if (body.role !== undefined) {
    userProfile.role = String(body.role || '').trim().slice(0, 100);
  }
  if (body.organization !== undefined) {
    userProfile.organization = String(body.organization || '').trim().slice(0, 120);
  }
  if (body.bio !== undefined) {
    userProfile.bio = String(body.bio || '').trim().slice(0, 500);
  }
  userProfile.updated_at = Date.now() / 1000;
  addLog('info', 'system', null, `Updated user profile (${userProfile.name})`);
  schedulePersist();
  return res.json({ ...userProfile });
});

app.post('/api/v1/system/reset', (_req, res) => {
  clearAllStores();
  loadChromaVectors();
  loadSeedRagDocs();
  seedInitialWorkspace();
  persistStateNow();
  broadcastEvent(null, { type: 'connected', active_agent: null, active_task_id: null });
  res.json({ status: 'reset', message: 'Workspace reset to baseline state' });
});

// ── Project Endpoints ──────────────────────────────────────────────────────
app.get('/api/v1/projects', (_req, res) => {
  const list = Array.from(projects.values()).map((p) => ({
    project_id: p.project_id,
    label: p.label || p.project_id,
    description: p.description || '',
    user_id: p.user_id || 'user_1',
    created_at: p.created_at,
    file_count: projectFiles.get(p.project_id)?.size || 0,
  }));
  res.json(list);
});

app.get('/api/v1/projects/trash', (_req, res) => {
  const list = Array.from(deletedProjects.values()).map((p) => ({
    project_id: p.project_id,
    label: p.label || p.project_id,
    description: p.description || '',
    deleted_at: p.deleted_at,
    file_count: projectFiles.get(p.project_id)?.size || 0,
  }));
  res.json(list);
});

app.post('/api/v1/projects', (req, res) => {
  const name = req.query.name || req.body?.name;
  const description = String(req.query.description || req.body?.description || '').trim();
  const userId = String(req.query.user_id || req.body?.user_id || 'user_1');

  if (!name || typeof name !== 'string' || !name.trim()) {
    return apiError(res, 400, 'Invalid project name', 'Project name is required');
  }

  const trimmedName = name.trim();
  let projectId = `prj_${crypto.randomBytes(4).toString('hex')}`;
  while (projects.has(projectId) || deletedProjects.has(projectId)) {
    projectId = `prj_${crypto.randomBytes(4).toString('hex')}`;
  }

  const now = Date.now() / 1000;
  const record = {
    project_id: projectId,
    label: trimmedName,
    description,
    user_id: userId,
    created_at: now,
  };
  projects.set(projectId, record);
  projectFiles.set(projectId, new Map());

  addLog('info', 'system', null, `Created project "${trimmedName}" (${projectId})`);
  addTimelineEvent({
    task_id: null,
    project_id: projectId,
    type: 'project_created',
    agent: 'system',
    title: `Created project ${trimmedName}`,
    detail: description || `Workspace ${projectId} initialized`,
  });
  schedulePersist();

  return res.json({
    project_id: projectId,
    label: trimmedName,
    description,
    created_at: now,
    status: 'created',
  });
});

app.delete('/api/v1/projects/:projectId', (req, res) => {
  const { projectId } = req.params;
  const permanent = req.query.permanent === 'true' || req.query.permanent === '1';

  if (permanent) {
    const trashed = deletedProjects.get(projectId);
    const active = projects.get(projectId);
    if (!trashed && !active) {
      return apiError(res, 404, 'Project not found');
    }
    const label = (trashed || active)?.label || projectId;
    deletedProjects.delete(projectId);
    projects.delete(projectId);
    projectFiles.delete(projectId);
    previewSessions.delete(projectId);
    addLog('warn', 'system', null, `Permanently deleted project "${label}" (${projectId})`);
    addTimelineEvent({
      task_id: null,
      project_id: projectId,
      type: 'project_deleted',
      agent: 'system',
      title: `Permanently deleted ${label}`,
      detail: `Removed project ${projectId} and all associated files`,
    });
    schedulePersist();
    return res.json({ status: 'permanently_deleted', project_id: projectId });
  }

  const project = projects.get(projectId);
  if (!project) {
    return apiError(res, 404, 'Project not found');
  }
  projects.delete(projectId);
  previewSessions.delete(projectId);
  deletedProjects.set(projectId, {
    ...project,
    deleted_at: Date.now() / 1000,
  });
  addLog('warn', 'system', null, `Moved project "${project.label}" (${projectId}) to trash`);
  schedulePersist();
  return res.json({ status: 'deleted', project_id: projectId });
});

app.post('/api/v1/projects/:projectId/restore', (req, res) => {
  const { projectId } = req.params;
  const trashed = deletedProjects.get(projectId);
  if (!trashed) {
    return apiError(res, 404, 'Deleted project not found in trash');
  }
  deletedProjects.delete(projectId);
  const { deleted_at: _unused, ...restored } = trashed;
  projects.set(projectId, restored);
  addLog('info', 'system', null, `Restored project "${restored.label}" (${projectId})`);
  schedulePersist();
  return res.json({ status: 'restored', project_id: projectId, project: restored });
});

app.get('/api/v1/projects/:projectId/export', (req, res) => {
  const { projectId } = req.params;
  const project = projects.get(projectId);
  if (!project) {
    return apiError(res, 404, 'Project not found');
  }
  const filesMap = projectFiles.get(projectId) || new Map();
  const entries = [];
  for (const [rawName, obj] of filesMap.entries()) {
    const cleanRel = normalizeWorkspacePath(rawName);
    if (!cleanRel || isExcludedWorkspacePath(cleanRel)) continue;
    entries.push({
      name: `${projectId}/${cleanRel}`,
      content: obj.content ?? '',
      updatedAt: obj.updatedAt,
    });
  }

  if (entries.length === 0) {
    return apiError(
      res,
      400,
      'Project workspace has no exportable files',
      `Project "${project.label || projectId}" has 0 exportable files. Create or generate files before exporting ZIP.`
    );
  }

  const zipBuf = buildZipBuffer(entries);
  const archiveFilename = safeZipFilename(project.label, projectId);
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${archiveFilename}"`);
  res.setHeader('Content-Length', String(zipBuf.length));
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Export-File-Count', String(entries.length));
  return res.send(zipBuf);
});

// ── File Endpoints ─────────────────────────────────────────────────────────
function isUnsafeFilename(filename) {
  return normalizeWorkspacePath(filename) === null;
}

app.get('/api/v1/projects/:projectId/files', (req, res) => {
  const { projectId } = req.params;
  if (!projects.has(projectId)) {
    return apiError(res, 404, 'Project not found');
  }
  const filesMap = projectFiles.get(projectId) || new Map();
  const files = Array.from(filesMap.entries())
    .filter(([name]) => !isExcludedWorkspacePath(name, { allowZip: true }))
    .map(([name, fileObj]) => {
      const ext = path.extname(name).replace('.', '').toLowerCase() || 'txt';
      return {
        name,
        ext,
        size: getFileByteLength(fileObj),
        updated_at: fileObj.updatedAt,
      };
    });
  return res.json(files);
});

app.get('/api/v1/projects/:projectId/files/*', (req, res) => {
  const { projectId } = req.params;
  const rawFilename = req.params[0] || '';
  const filename = normalizeWorkspacePath(rawFilename);
  if (!filename) {
    return apiError(res, 403, 'Path traversal detected');
  }
  if (!projects.has(projectId)) {
    return apiError(res, 404, 'Project not found');
  }
  const filesMap = projectFiles.get(projectId);
  if (!filesMap || !filesMap.has(filename)) {
    return apiError(res, 404, 'File not found');
  }
  const fileObj = filesMap.get(filename);
  const byteSize = getFileByteLength(fileObj);

  if (req.query.format === 'json') {
    return res.json({
      name: filename,
      content: fileObj.content,
      encoding: fileObj.encoding || 'utf8',
      size: byteSize,
      updated_at: fileObj.updatedAt,
    });
  }

  if (fileObj.encoding === 'base64') {
    const buf = getFileBuffer(fileObj);
    const baseName = path.basename(filename);
    const isZip = filename.toLowerCase().endsWith('.zip');
    res.setHeader('Content-Type', isZip ? 'application/zip' : 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${baseName}"`);
    res.setHeader('Content-Length', String(buf.length));
    res.setHeader('Cache-Control', 'no-store');
    return res.send(buf);
  }

  if (req.query.download === '1') {
    const baseName = path.basename(filename);
    res.setHeader('Content-Disposition', `attachment; filename="${baseName}"`);
    res.setHeader('Content-Type', 'application/octet-stream');
  } else {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  }
  return res.send(fileObj.content);
});

app.post('/api/v1/projects/:projectId/files', (req, res) => {
  const { projectId } = req.params;
  if (!projects.has(projectId)) {
    return apiError(res, 404, 'Project not found');
  }
  const rawName = String(req.body?.name || '').trim();
  const content = typeof req.body?.content === 'string' ? req.body.content : '';
  const encoding = req.body?.encoding === 'base64' ? 'base64' : 'utf8';
  const name = normalizeWorkspacePath(rawName);
  if (!name) {
    return apiError(res, 400, 'Invalid filename', 'Provide a safe relative file path inside the workspace');
  }

  const filesMap = projectFiles.get(projectId) || new Map();
  const existed = filesMap.has(name);
  const now = Date.now() / 1000;
  const record = encoding === 'base64'
    ? { content, encoding: 'base64', updatedAt: now }
    : { content, updatedAt: now };
  filesMap.set(name, record);
  projectFiles.set(projectId, filesMap);
  const size = getFileByteLength(record);

  recordToolRun({
    tool: 'workspace_file_write',
    agent: 'system',
    project_id: projectId,
    status: 'ok',
    duration_ms: 8,
    summary: `${existed ? 'Updated' : 'Created'} ${name} in ${projectId}`,
  });
  addLog('info', 'system', null, `${existed ? 'Updated' : 'Created'} file ${projectId}/${name}`);
  schedulePersist();

  return res.json({
    status: existed ? 'updated' : 'created',
    name,
    size,
    updated_at: now,
  });
});

app.delete('/api/v1/projects/:projectId/files/*', (req, res) => {
  const { projectId } = req.params;
  const rawFilename = req.params[0] || '';
  const filename = normalizeWorkspacePath(rawFilename);
  if (!filename) {
    return apiError(res, 403, 'Path traversal detected');
  }
  if (!projects.has(projectId)) {
    return apiError(res, 404, 'Project not found');
  }
  const filesMap = projectFiles.get(projectId);
  if (!filesMap || !filesMap.has(filename)) {
    return apiError(res, 404, 'File not found');
  }
  filesMap.delete(filename);
  addLog('warn', 'system', null, `Deleted file ${projectId}/${filename}`);
  schedulePersist();
  return res.json({ status: 'deleted', name: filename });
});

// ── Live Project Preview Endpoints ─────────────────────────────────────────
app.get('/api/v1/projects/:projectId/preview/status', (req, res) => {
  const { projectId } = req.params;
  const project = projects.get(projectId);
  if (!project) {
    return apiError(res, 404, 'Project not found');
  }
  return res.json(buildPreviewStatusPayload(projectId, project));
});

app.post('/api/v1/projects/:projectId/preview/start', (req, res) => {
  const { projectId } = req.params;
  const project = projects.get(projectId);
  if (!project) {
    return apiError(res, 404, 'Project not found');
  }
  const info = detectPreviewInfo(projectId);
  if (!info.supported || !info.entry_exists) {
    return apiError(res, 400, info.reason);
  }
  const now = Date.now() / 1000;
  const prev = previewSessions.get(projectId);
  previewSessions.set(projectId, {
    status: 'running',
    started_at: now,
    updated_at: now,
    stopped_at: null,
    restart_count: prev ? prev.restart_count : 0,
  });
  addLog('info', 'system', null, `Started live preview for ${project.label || projectId}`);
  return res.json(buildPreviewStatusPayload(projectId, project));
});

app.post('/api/v1/projects/:projectId/preview/stop', (req, res) => {
  const { projectId } = req.params;
  const project = projects.get(projectId);
  if (!project) {
    return apiError(res, 404, 'Project not found');
  }
  const now = Date.now() / 1000;
  const prev = previewSessions.get(projectId);
  previewSessions.set(projectId, {
    status: 'stopped',
    started_at: prev?.started_at || null,
    updated_at: now,
    stopped_at: now,
    restart_count: prev?.restart_count || 0,
  });
  addLog('info', 'system', null, `Stopped live preview for ${project.label || projectId}`);
  return res.json(buildPreviewStatusPayload(projectId, project));
});

app.post('/api/v1/projects/:projectId/preview/restart', (req, res) => {
  const { projectId } = req.params;
  const project = projects.get(projectId);
  if (!project) {
    return apiError(res, 404, 'Project not found');
  }
  const info = detectPreviewInfo(projectId);
  if (!info.supported || !info.entry_exists) {
    return apiError(res, 400, info.reason);
  }
  const now = Date.now() / 1000;
  const prev = previewSessions.get(projectId);
  previewSessions.set(projectId, {
    status: 'running',
    started_at: now,
    updated_at: now,
    stopped_at: null,
    restart_count: (prev?.restart_count || 0) + 1,
  });
  addLog('info', 'system', null, `Restarted live preview for ${project.label || projectId}`);
  return res.json(buildPreviewStatusPayload(projectId, project));
});

function servePreviewAsset(req, res, rawAssetPath) {
  const { projectId } = req.params;
  const project = projects.get(projectId);
  if (!project) {
    return apiError(res, 404, 'Project not found');
  }
  const session = previewSessions.get(projectId);
  if (!session || session.status !== 'running') {
    return apiError(res, 409, 'Preview session is stopped. Click Run Project to start the live preview.');
  }
  const relPath = normalizeWorkspacePath(rawAssetPath || 'index.html');
  if (!relPath) {
    return apiError(res, 403, 'Path traversal detected');
  }
  if (isExcludedWorkspacePath(relPath)) {
    return apiError(res, 403, 'Access to restricted or secret workspace file denied');
  }
  const ext = path.extname(relPath).toLowerCase();
  const contentType = STATIC_PREVIEW_MIME_TYPES[ext];
  if (!contentType) {
    return apiError(res, 403, `File type "${ext || 'unknown'}" is not served by static preview`);
  }

  const filesMap = projectFiles.get(projectId);
  if (!filesMap || !filesMap.has(relPath)) {
    return apiError(res, 404, `Asset "${relPath}" not found in workspace`);
  }
  let body = filesMap.get(relPath).content ?? '';
  if (relPath === 'index.html' && !req.path.endsWith('/') && !req.path.endsWith('index.html')) {
    const baseHref = `/api/v1/projects/${encodeURIComponent(projectId)}/preview/app/`;
    if (typeof body === 'string' && !/<base\b/i.test(body)) {
      body = body.replace(/<head([^>]*)>/i, `<head$1>\n  <base href="${baseHref}" />`);
    }
  }
  res.setHeader('Content-Type', contentType);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  return res.send(body);
}

app.get('/api/v1/projects/:projectId/preview/app', (req, res) => servePreviewAsset(req, res, 'index.html'));
app.get('/api/v1/projects/:projectId/preview/app/*', (req, res) => {
  const assetPath = (req.params[0] || '').trim() || 'index.html';
  return servePreviewAsset(req, res, assetPath);
});

// ── Task Endpoints ─────────────────────────────────────────────────────────
app.get('/api/v1/tasks', (req, res) => {
  const { project_id, status } = req.query;
  let list = Array.from(tasks.values());
  if (project_id && project_id !== 'all') {
    list = list.filter((t) => t.project_id === project_id);
  }
  if (status && status !== 'all') {
    list = list.filter((t) => t.status === status);
  }
  list.sort((a, b) => b.created_at - a.created_at);
  res.json(list);
});

app.post('/api/v1/tasks', (req, res) => {
  const projectId = String(req.query.project_id || req.body?.project_id || 'Student_Attendance_System');
  const originalTask = String(req.query.original_task || req.body?.original_task || req.body?.goal || '').trim();
  const userId = String(req.query.user_id || req.body?.user_id || 'user_1');
  const explicitApproval = req.body?.require_approval === true || req.query.require_approval === 'true';
  const explicitFailure = req.body?.simulate_failure === true || req.query.simulate_failure === 'true';

  const rawMode = String(req.body?.execution_mode || 'autonomous').trim().toLowerCase();
  if (rawMode !== 'autonomous' && rawMode !== 'manual') {
    return apiError(res, 400, 'Invalid execution mode', 'execution_mode must be autonomous or manual');
  }

  let selectedAgents = CANONICAL_AGENT_ORDER;
  if (rawMode === 'manual') {
    const requested = Array.isArray(req.body?.selected_agents)
      ? req.body.selected_agents.map((a) => String(a).trim().toLowerCase()).filter(Boolean)
      : [];
    if (requested.length === 0) {
      return apiError(res, 400, 'Agent selection required', 'Select at least one agent when running in manual mode.');
    }
    const invalidAgents = requested.filter((a) => !AGENT_ID_SET.has(a));
    if (invalidAgents.length > 0) {
      return apiError(res, 400, 'Unknown agent selection', `Unsupported agent(s): ${invalidAgents.join(', ')}`);
    }
    const requestedSet = new Set(requested);
    selectedAgents = CANONICAL_AGENT_ORDER.filter((id) => requestedSet.has(id));
  }

  if (!originalTask) {
    return apiError(res, 400, 'Invalid task', 'Task description is required');
  }

  if (!projects.has(projectId)) {
    return apiError(res, 404, 'Project not found', `Active project ${projectId} does not exist`);
  }

  const lower = originalTask.toLowerCase();
  const autoApproval = /\b(deploy|production|drop|delete|wipe|truncate|overwrite|external_api|release)\b/.test(lower);
  const autoDebug = /\b(debug|fix|bug|broken|failure|retry)\b/.test(lower);

  const taskId = `task_${crypto.randomBytes(5).toString('hex')}`;
  const now = Date.now() / 1000;
  const taskRecord = {
    task_id: taskId,
    user_id: userId,
    project_id: projectId,
    original_task: originalTask,
    execution_mode: rawMode,
    selected_agents: selectedAgents,
    status: 'pending',
    active_agent: selectedAgents[0],
    current_subtask: `Queued (${rawMode} mode: ${selectedAgents.join(' -> ')})`,
    subtask_status: 'pending',
    requires_approval: explicitApproval || autoApproval,
    simulate_failure: explicitFailure || autoDebug,
    approval_id: null,
    paused_index: null,
    subtasks: buildInitialSubtasks(selectedAgents, deriveSlug(originalTask)),
    agent_activity: [],
    generated_files: [],
    retrieved_docs: [],
    retrieved_doc_details: [],
    diagnosis: null,
    created_at: now,
    updated_at: now,
    error: null,
    result: null,
  };

  tasks.set(taskId, taskRecord);
  if (!sseClients.has(taskId)) {
    sseClients.set(taskId, new Set());
  }

  conversations.unshift({
    id: `conv_${crypto.randomBytes(4).toString('hex')}`,
    task_id: taskId,
    project_id: projectId,
    role: 'user',
    agent: 'user',
    summary: originalTask,
    timestamp: now,
  });

  addTimelineEvent({
    task_id: taskId,
    project_id: projectId,
    type: 'task_submitted',
    agent: selectedAgents[0],
    title: 'Task submitted',
    detail: `${originalTask} (${rawMode} mode)`,
  });
  addLog('info', 'system', taskId, `Task ${taskId} submitted to ${projectId} (${rawMode}: ${selectedAgents.join(', ')})`);

  runDynamicPipeline(taskId, 0, {});

  return res.json({
    task_id: taskId,
    project_id: projectId,
    original_task: originalTask,
    execution_mode: rawMode,
    selected_agents: selectedAgents,
    status: 'pending',
    requires_approval: taskRecord.requires_approval,
    simulate_failure: taskRecord.simulate_failure,
    message: 'Task accepted and queued for execution.',
  });
});

app.get('/api/v1/tasks/:taskId', (req, res) => {
  const task = tasks.get(req.params.taskId);
  if (!task) {
    return apiError(res, 404, 'Task not found');
  }
  return res.json(task);
});

app.post('/api/v1/tasks/:taskId/update', (req, res) => {
  const task = tasks.get(req.params.taskId);
  if (!task) {
    return apiError(res, 404, 'Task not found');
  }
  const status = req.query.status || req.body?.status;
  if (status) task.status = String(status);
  if (req.body?.current_subtask !== undefined) task.current_subtask = req.body.current_subtask;
  if (req.body?.subtask_status !== undefined) task.subtask_status = req.body.subtask_status;
  if (req.body?.error !== undefined) task.error = req.body.error;
  if (req.body?.result !== undefined) task.result = req.body.result;
  task.updated_at = Date.now() / 1000;
  schedulePersist();

  broadcastEvent(task.task_id, { type: 'status_update', task_id: task.task_id, status: task.status });
  return res.json({ status: 'updated' });
});

app.post('/api/v1/tasks/:taskId/cancel', (req, res) => {
  const task = tasks.get(req.params.taskId);
  if (!task) {
    return apiError(res, 404, 'Task not found');
  }
  clearTaskTimers(task.task_id);
  if (task.approval_id && approvals.has(task.approval_id)) {
    const appr = approvals.get(task.approval_id);
    if (appr.status === 'pending') {
      appr.status = 'rejected';
      appr.resolved_at = Date.now() / 1000;
      appr.note = 'Cancelled by operator';
    }
  }
  task.status = 'cancelled';
  task.current_subtask = 'Cancelled by operator';
  task.updated_at = Date.now() / 1000;
  finalizeAgentIdle(task.active_agent, 'idle');
  addLog('warn', 'system', task.task_id, `Task ${task.task_id} cancelled by operator`);
  broadcastEvent(task.task_id, { type: 'status_update', task_id: task.task_id, status: 'cancelled' });
  return res.json({ status: 'cancelled', task_id: task.task_id });
});

app.post('/api/v1/tasks/:taskId/retry', (req, res) => {
  const task = tasks.get(req.params.taskId);
  if (!task) {
    return apiError(res, 404, 'Task not found');
  }
  if (!['failed', 'cancelled'].includes(task.status)) {
    return apiError(res, 400, 'Only failed or cancelled tasks can be retried');
  }
  clearTaskTimers(task.task_id);
  const now = Date.now() / 1000;
  const selected = task.selected_agents || CANONICAL_AGENT_ORDER;
  task.status = 'pending';
  task.active_agent = selected[0];
  task.current_subtask = 'Re-queued for execution';
  task.subtask_status = 'pending';
  task.approval_id = null;
  task.paused_index = null;
  task.subtasks = buildInitialSubtasks(selected, deriveSlug(task.original_task));
  task.agent_activity = [];
  task.generated_files = [];
  task.retrieved_docs = [];
  task.retrieved_doc_details = [];
  task.diagnosis = null;
  task.error = null;
  task.result = null;
  task.updated_at = now;

  addLog('info', 'system', task.task_id, `Retrying task ${task.task_id}`);
  addTimelineEvent({
    task_id: task.task_id,
    project_id: task.project_id,
    type: 'task_submitted',
    agent: selected[0],
    title: 'Task retried',
    detail: task.original_task,
  });

  runDynamicPipeline(task.task_id, 0, {});
  return res.json({ status: 'pending', task_id: task.task_id });
});

// ── Agents & Tools Endpoints ───────────────────────────────────────────────
app.get('/api/v1/agents', (_req, res) => {
  res.json({
    active_agent: systemState.active_agent,
    active_task_id: systemState.active_task_id,
    agents: Array.from(agentStates.values()),
    handoffs: agentHandoffs.slice(0, 40),
  });
});

app.get('/api/v1/tools', (_req, res) => {
  const byTool = {};
  let okCount = 0;
  for (const run of toolRuns) {
    if (run.status === 'ok') okCount += 1;
    if (!byTool[run.tool]) {
      byTool[run.tool] = { tool: run.tool, runs: 0, successes: 0, errors: 0 };
    }
    byTool[run.tool].runs += 1;
    if (run.status === 'ok') byTool[run.tool].successes += 1;
    else byTool[run.tool].errors += 1;
  }
  res.json({
    runs: toolRuns.slice(0, 60),
    summary: {
      total_runs: toolRuns.length,
      success_rate: toolRuns.length > 0 ? Math.round((okCount / toolRuns.length) * 100) : 100,
      by_tool: Object.values(byTool),
    },
  });
});

// ── Timeline Endpoint ──────────────────────────────────────────────────────
app.get('/api/v1/timeline', (req, res) => {
  const { project_id, task_id, agent, type, order } = req.query;
  let items = timelineEvents.filter((e) => e.type !== 'heartbeat');
  if (project_id && project_id !== 'all') {
    items = items.filter((e) => e.project_id === project_id);
  }
  if (task_id && task_id !== 'all') {
    items = items.filter((e) => e.task_id === task_id);
  }
  if (agent && agent !== 'all') {
    items = items.filter((e) => e.agent === agent || e.to_agent === agent || e.from_agent === agent);
  }
  if (type && type !== 'all') {
    items = items.filter((e) => e.type === type);
  }
  const sorted = [...items].sort((a, b) =>
    order === 'asc' ? a.timestamp - b.timestamp : b.timestamp - a.timestamp
  );
  res.json({ events: sorted.slice(0, 150) });
});

// ── Approvals Endpoints ────────────────────────────────────────────────────
app.get('/api/v1/approvals', (_req, res) => {
  const all = Array.from(approvals.values()).sort((a, b) => b.created_at - a.created_at);
  res.json({
    pending: all.filter((a) => a.status === 'pending'),
    history: all.filter((a) => a.status !== 'pending'),
  });
});

app.post('/api/v1/approvals/approve', (req, res) => {
  const approvalId = String(req.query.approval_id || req.body?.approval_id || '');
  const taskId = String(req.query.task_id || req.body?.task_id || '');
  const note = String(req.body?.note || '').trim();

  let targetApproval = approvalId ? approvals.get(approvalId) : null;
  if (!targetApproval && taskId) {
    targetApproval = Array.from(approvals.values()).find(
      (a) => a.task_id === taskId && a.status === 'pending'
    );
  }

  if (!targetApproval) {
    return apiError(res, 404, 'Pending approval request not found');
  }
  if (targetApproval.status !== 'pending') {
    return apiError(res, 400, `Approval already ${targetApproval.status}`);
  }

  targetApproval.status = 'approved';
  targetApproval.resolved_at = Date.now() / 1000;
  targetApproval.note = note || 'Approved by operator';

  const task = tasks.get(targetApproval.task_id);
  if (task && task.status === 'awaiting_approval') {
    task.status = 'executing';
    task.current_subtask = `Human approval granted — resuming ${targetApproval.agent} agent`;
    task.subtask_status = 'in_progress';
    task.updated_at = targetApproval.resolved_at;
    const gateAg = agentStates.get(targetApproval.agent);
    if (gateAg) gateAg.status = 'completed';

    addTimelineEvent({
      task_id: task.task_id,
      project_id: task.project_id,
      type: 'approval',
      agent: targetApproval.agent,
      title: 'Human approval granted',
      detail: targetApproval.operation,
    });
    addLog('info', 'system', task.task_id, `Approval ${targetApproval.approval_id} granted — resuming execution`);

    broadcastEvent(task.task_id, {
      type: 'approval',
      action: 'approved',
      task_id: task.task_id,
      approval_id: targetApproval.approval_id,
      operation: targetApproval.operation,
    });

    const resumeIndex = typeof task.paused_index === 'number' ? task.paused_index : 0;
    runDynamicPipeline(task.task_id, resumeIndex, { approvalGranted: true });
  }

  schedulePersist();
  return res.json({ status: 'approved', approval: targetApproval });
});

app.post('/api/v1/approvals/reject', (req, res) => {
  const approvalId = String(req.query.approval_id || req.body?.approval_id || '');
  const taskId = String(req.query.task_id || req.body?.task_id || '');
  const reason = String(req.body?.note || req.body?.reason || 'Rejected by operator').trim();

  let targetApproval = approvalId ? approvals.get(approvalId) : null;
  if (!targetApproval && taskId) {
    targetApproval = Array.from(approvals.values()).find(
      (a) => a.task_id === taskId && a.status === 'pending'
    );
  }

  if (!targetApproval) {
    return apiError(res, 404, 'Pending approval request not found');
  }
  if (targetApproval.status !== 'pending') {
    return apiError(res, 400, `Approval already ${targetApproval.status}`);
  }

  targetApproval.status = 'rejected';
  targetApproval.resolved_at = Date.now() / 1000;
  targetApproval.note = reason;

  const task = tasks.get(targetApproval.task_id);
  if (task) {
    clearTaskTimers(task.task_id);
    task.status = 'failed';
    task.error = `Approval rejected: ${reason}`;
    task.current_subtask = 'Execution halted at human approval gate';
    task.updated_at = targetApproval.resolved_at;
    finalizeAgentIdle('architect', 'idle');

    failures.unshift({
      id: `fail_${crypto.randomBytes(4).toString('hex')}`,
      task_id: task.task_id,
      project_id: task.project_id,
      agent: 'architect',
      error: task.error,
      retry_count: 0,
      resolved: false,
      timestamp: targetApproval.resolved_at,
    });

    addTimelineEvent({
      task_id: task.task_id,
      project_id: task.project_id,
      type: 'approval',
      agent: 'architect',
      title: 'Human approval rejected',
      detail: reason,
    });
    addLog('error', 'system', task.task_id, `Approval ${targetApproval.approval_id} rejected: ${reason}`);

    broadcastEvent(task.task_id, {
      type: 'approval',
      action: 'rejected',
      task_id: task.task_id,
      approval_id: targetApproval.approval_id,
      error: task.error,
    });
  }

  schedulePersist();
  return res.json({ status: 'rejected', approval: targetApproval });
});

// ── Debugging & Self-Correction Endpoint ───────────────────────────────────
app.get('/api/v1/debugging', (_req, res) => {
  const totalFailures = failures.length;
  const selfCorrected = failures.filter((f) => f.resolved).length;
  res.json({
    failures,
    diagnoses,
    stats: {
      total_failures: totalFailures,
      self_corrected: selfCorrected,
      unresolved: totalFailures - selfCorrected,
      diagnosis_count: diagnoses.length,
    },
  });
});

// ── Memory & RAG Knowledge Endpoints ───────────────────────────────────────
app.get('/api/v1/memory', (_req, res) => {
  res.json({
    documents: ragDocuments,
    conversations: conversations.slice(0, 60),
    tasks: Array.from(tasks.values()).sort((a, b) => b.created_at - a.created_at),
    vector_dim: VECTOR_DIM,
  });
});

app.get('/api/v1/memory/search', (req, res) => {
  const q = String(req.query.q || '');
  const agent = String(req.query.agent_name || req.query.agent || 'all');
  const docType = String(req.query.document_type || 'all');
  const projectId = String(req.query.project_id || 'all');
  const results = searchRag(q, agent, docType, projectId);
  res.json({ query: q, count: results.length, results });
});

app.post('/api/v1/memory/index', (req, res) => {
  const content = String(req.body?.content || '').trim();
  const documentType = String(req.body?.document_type || 'general').trim();
  const agentName = String(req.body?.agent_name || 'memory').trim();
  const projectId = req.body?.project_id ? String(req.body.project_id).trim() : null;
  if (!content) {
    return apiError(res, 400, 'Content is required');
  }
  const docId = `doc_${crypto.randomBytes(4).toString('hex')}`;
  const doc = {
    id: docId,
    content,
    document_type: documentType,
    agent_name: agentName,
    project_id: projectId,
    source: 'manual_index',
    vector_dim: VECTOR_DIM,
    created_at: Date.now() / 1000,
  };
  ragDocuments.unshift(doc);
  ragVectors.set(docId, computeEmbedding768(content));
  recordToolRun({
    tool: 'memory_rag_index',
    agent: 'memory',
    project_id: projectId,
    status: 'ok',
    duration_ms: 11,
    summary: `Manually indexed ${docId} (${documentType})`,
  });
  addLog('info', 'memory', null, `Indexed manual RAG document ${doc.id} (${documentType})`);
  schedulePersist();
  return res.json({ status: 'indexed', document: doc });
});

app.delete('/api/v1/memory/:docId', (req, res) => {
  const { docId } = req.params;
  const idx = ragDocuments.findIndex((d) => d.id === docId);
  if (idx === -1) {
    return apiError(res, 404, 'RAG document not found');
  }
  ragDocuments.splice(idx, 1);
  ragVectors.delete(docId);
  addLog('warn', 'memory', null, `Removed RAG document ${docId}`);
  schedulePersist();
  return res.json({ status: 'deleted', id: docId });
});

// ── Execution Logs Endpoint ────────────────────────────────────────────────
app.get('/api/v1/logs', (req, res) => {
  const level = String(req.query.level || 'all');
  const items = level === 'all'
    ? executionLogs
    : executionLogs.filter((l) => l.level === level);
  res.json({ logs: items.slice(0, 120) });
});

// ── SSE Endpoints (Global + Task-Scoped) ───────────────────────────────────
app.get('/api/v1/sse', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  globalSseClients.add(res);
  res.write(
    `data: ${JSON.stringify({
      type: 'connected',
      active_agent: systemState.active_agent,
      active_task_id: systemState.active_task_id,
    })}\n\n`
  );

  const heartbeat = setInterval(() => {
    try {
      res.write(`data: ${JSON.stringify({ type: 'heartbeat', timestamp: Date.now() / 1000 })}\n\n`);
    } catch {
      clearInterval(heartbeat);
    }
  }, 20000);

  req.on('close', () => {
    clearInterval(heartbeat);
    globalSseClients.delete(res);
  });
});

app.get('/api/v1/sse/:taskId', (req, res) => {
  const { taskId } = req.params;
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  if (!sseClients.has(taskId)) {
    sseClients.set(taskId, new Set());
  }
  sseClients.get(taskId).add(res);

  const existingTask = tasks.get(taskId);
  if (existingTask) {
    res.write(
      `data: ${JSON.stringify({
        type: 'status_update',
        task_id: taskId,
        status: existingTask.status,
        active_agent: existingTask.active_agent,
        current_subtask: existingTask.current_subtask,
      })}\n\n`
    );
  }

  const heartbeat = setInterval(() => {
    try {
      res.write(`data: ${JSON.stringify({ type: 'heartbeat', task_id: taskId })}\n\n`);
    } catch {
      clearInterval(heartbeat);
    }
  }, 20000);

  req.on('close', () => {
    clearInterval(heartbeat);
    const set = sseClients.get(taskId);
    if (set) set.delete(res);
  });
});

// ── Project ZIP Export Endpoint ────────────────────────────────────────────
function sendProjectZip(res) {
  const zipPath = path.join(__dirname, 'voidwalker-project.zip');
  if (!fs.existsSync(zipPath)) {
    return res.status(404).json({ error: { code: 404, message: 'Export archive not found' } });
  }
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', 'attachment; filename="voidwalker-project.zip"');
  return res.sendFile(zipPath);
}

app.get('/api/v1/export', (_req, res) => sendProjectZip(res));
app.get('/voidwalker-project.zip', (_req, res) => sendProjectZip(res));

// Catch unknown /api/* cleanly
app.all('/api/*', (req, res) => {
  apiError(res, 404, 'API endpoint not found', `${req.method} ${req.originalUrl}`);
});

// Serve built frontend static files
const distDir = path.join(__dirname, 'frontend', 'dist');
app.use(express.static(distDir));

// SPA fallback for React Router client-side routes
app.get('*', (_req, res) => {
  res.sendFile(path.join(distDir, 'index.html'));
});

const isMainModule =
  process.argv[1] && path.resolve(process.argv[1]) === __filename;

if (isMainModule) {
  app.listen(PORT, HOST, () => {
    console.log(`VOIDWALKER server listening on http://${HOST}:${PORT}`);
  });
}

export { app, clearAllStores, loadChromaVectors, loadSeedRagDocs, seedInitialWorkspace };
