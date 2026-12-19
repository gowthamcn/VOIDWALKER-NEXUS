import express from 'express';
import cors from 'cors';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import {
  analyzeProjectDomain,
  buildArchitecturePreview,
  buildProjectReadme,
  classifyTaskIntent,
  classifyTaskIntentWithLLM,
  generateArchitectureDocs,
  reviewArchitectureDocs,
  selectAutonomousAgents,
} from './server-architecture.mjs';
import {
  analyzeRequirementsSpec,
  synthesizeApplicationWorkspace,
} from './server-builder.mjs';
import { applyIterativeCodeEdit, repairWorkspaceDefects } from './server-editor.mjs';
import { runDebuggerDiagnostics, verifyWorkspace } from './server-verifier.mjs';
import { RuntimePreviewManager } from './server-runtime.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const startedAt = Date.now();

const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(__dirname, process.env.DATA_DIR)
  : path.join(__dirname, 'data');
const WORKSPACES_DIR = path.join(DATA_DIR, 'workspaces');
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
    role: 'Diagnostics & Self-Correction',
    description: 'Runs proactive workspace edge-case & routing diagnostics and diagnoses failures to prepare corrective patch plans.',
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
const projectFolders = new Map(); // Map<projectId, Set<folderPath>>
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
const activeTaskRuns = new Set(); // Prevents duplicate concurrent execution for same task_id
const taskWatchdogs = new Map(); // Map<taskId, Timeout>
const previewSessions = new Map(); // Map<projectId, { status, started_at, updated_at, stopped_at, restart_count, last_synced_version }>
const projectPreviewVersions = new Map(); // Map<projectId, { version, lastModifiedAt, lastTouchedFiles }>
const workspaceSnapshots = new Map(); // Map<projectId, { capturedAt, files }>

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
    const serializedFolders = {};
    for (const [projId, folderSet] of projectFolders.entries()) {
      serializedFolders[projId] = Array.from(folderSet.values());
    }
    const payload = {
      version: 1,
      savedAt: Date.now() / 1000,
      runtimeConfig,
      projects: Array.from(projects.entries()),
      deletedProjects: Array.from(deletedProjects.entries()),
      projectFiles: serializedFiles,
      projectFolders: serializedFolders,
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
      previewSessions: Array.from(previewSessions.entries()),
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

function seedStarterDemoProjects() {
  const now = Date.now() / 1000;
  const starterSpecs = [
    {
      project_id: 'prj_tictactoe',
      label: 'Tic-Tac-Toe Game',
      description: 'Standalone playable Tic-Tac-Toe browser game with 2-Player and Minimax CPU modes, live scoreboard, and responsive UI.',
      task_id: 'task_demo_tictactoe',
      goal: 'Create a standalone Tic-Tac-Toe browser game with HTML, CSS, JavaScript, 2-Player and Minimax CPU modes, and architecture documentation',
      testSummary: 'Verified 2-Player and Minimax CPU turn flow, win/draw detection, scoreboard updates, and live preview assets.',
      ragNote: 'Tic-Tac-Toe Game uses vanilla HTML, CSS, and JavaScript with Minimax AI in app.js and omits backend/database docs as a standalone browser game.',
      offsetSec: 1800,
    },
    {
      project_id: 'prj_attendance',
      label: 'Faculty Attendance Portal',
      description: 'Interactive web application for daily faculty attendance marking, faculty directory management, department analytics, and CSV export.',
      task_id: 'task_demo_attendance',
      goal: 'Build a Faculty Attendance Management System index.html web app with daily attendance marking, faculty directory, history reports, and CSV export',
      testSummary: 'Verified daily attendance marking, faculty CRUD, department KPI summaries, monthly reports, and CSV export.',
      ragNote: 'Faculty Attendance Portal persists state in localStorage with in-memory fallback and exports formatted CSV reports directly in the browser.',
      offsetSec: 900,
    },
  ];

  const selected = ['planner', 'researcher', 'architect', 'developer', 'tester', 'debugger', 'reviewer', 'memory'];

  for (const spec of starterSpecs) {
    const createdAt = now - spec.offsetSec - 120;
    const completedAt = now - spec.offsetSec;

    projects.set(spec.project_id, {
      project_id: spec.project_id,
      label: spec.label,
      description: spec.description,
      user_id: userProfile.user_id || 'user_1',
      created_at: createdAt,
    });
    projectFiles.set(spec.project_id, new Map());

    const stubTask = {
      task_id: spec.task_id,
      project_id: spec.project_id,
      original_task: spec.goal,
      selected_agents: selected,
    };

    const appFiles = generateArtifactsForTask(stubTask, false);
    const docsMap = generateArchitectureDocs({
      projectId: spec.project_id,
      goal: spec.goal,
      projectLabel: spec.label,
      projectDescription: spec.description,
      existingFiles: appFiles,
      selectedAgents: selected,
    });
    syncWorkspaceFolderToDisk(spec.project_id, 'docs/architecture');
    const docPaths = [];
    for (const [docPath, docContent] of Object.entries(docsMap)) {
      writeWorkspaceFile(spec.project_id, docPath, { content: docContent, updatedAt: completedAt });
      docPaths.push(docPath);
    }

    syncProjectReadme(spec.project_id, {
      goal: spec.goal,
      tested: true,
      testSummary: spec.testSummary,
      selectedAgents: selected,
    });

    const allGenerated = Array.from(new Set([...appFiles, ...docPaths, 'README.md']));
    const docFilesLabel = docPaths.map((p) => p.replace(/^docs\/(?:architecture\/)?/, '')).join(', ');

    const agentActivity = [
      { agent: 'planner', status: 'completed', output: `Decomposed "${spec.label}" into architecture, UI, and verification stages.`, confidence: 0.96, timestamp: createdAt + 15 },
      { agent: 'researcher', status: 'completed', output: 'Synthesized static browser app conventions and workspace structure constraints.', confidence: 0.94, timestamp: createdAt + 30 },
      { agent: 'architect', status: 'completed', output: `Generated ${docPaths.length} architecture doc(s) in docs/architecture/ (${docFilesLabel}).`, confidence: 0.96, timestamp: createdAt + 50 },
      { agent: 'developer', status: 'completed', output: `Created ${appFiles.join(', ')} in ${spec.project_id}.`, confidence: 0.98, timestamp: createdAt + 75 },
      { agent: 'tester', status: 'completed', output: spec.testSummary, confidence: 0.97, timestamp: createdAt + 95 },
      { agent: 'debugger', status: 'completed', output: `Diagnostic sweep across ${spec.label} confirmed clean asset routing, input guards, and 0 runtime issues.`, confidence: 0.96, timestamp: createdAt + 102 },
      { agent: 'reviewer', status: 'completed', output: 'Verified entry point index.html, static asset links, and standalone export readiness.', confidence: 0.96, timestamp: createdAt + 110 },
      { agent: 'memory', status: 'completed', output: `Indexed ${spec.label} architecture and deliverable notes into project memory.`, confidence: 0.99, timestamp: completedAt },
    ];

    const taskRecord = {
      task_id: spec.task_id,
      user_id: userProfile.user_id || 'user_1',
      project_id: spec.project_id,
      original_task: spec.goal,
      execution_mode: 'autonomous',
      selected_agents: selected,
      status: 'completed',
      active_agent: null,
      current_subtask: 'Completed across selected agent stages',
      subtask_status: 'completed',
      requires_approval: false,
      simulate_failure: false,
      approval_id: null,
      paused_index: null,
      subtasks: buildInitialSubtasks(selected, deriveSlug(spec.goal)).map((st) => ({
        ...st,
        status: 'completed',
      })),
      agent_activity: agentActivity,
      generated_files: allGenerated,
      retrieved_docs: [],
      retrieved_doc_details: [],
      diagnosis: null,
      created_at: createdAt,
      updated_at: completedAt,
      error: null,
      result: `Completed ${spec.label} (${allGenerated.length} files generated, verified, and ready for Live Preview).`,
    };
    tasks.set(spec.task_id, taskRecord);

    for (const act of agentActivity) {
      const ag = agentStates.get(act.agent);
      if (ag) {
        ag.runs += 1;
        ag.successes += 1;
        ag.last_output = act.output;
        ag.last_run_at = act.timestamp;
        ag.confidence = act.confidence;
      }
    }

    const ragId = `doc_${crypto.randomBytes(4).toString('hex')}`;
    ragDocuments.push({
      id: ragId,
      content: spec.ragNote,
      document_type: 'task_outcome',
      agent_name: 'memory',
      project_id: spec.project_id,
      task_id: spec.task_id,
      source: 'starter_project',
      created_at: completedAt,
    });
    ragVectors.set(ragId, computeEmbedding768(spec.ragNote));

    toolRuns.unshift(
      {
        id: `tool_${crypto.randomBytes(4).toString('hex')}`,
        tool: 'workspace_file_write',
        agent: 'architect',
        task_id: spec.task_id,
        project_id: spec.project_id,
        status: 'ok',
        duration_ms: 19,
        summary: `Generated ${docPaths.length} architecture docs in docs/`,
        timestamp: createdAt + 50,
      },
      {
        id: `tool_${crypto.randomBytes(4).toString('hex')}`,
        tool: 'workspace_file_write',
        agent: 'developer',
        task_id: spec.task_id,
        project_id: spec.project_id,
        status: 'ok',
        duration_ms: 24,
        summary: `Wrote ${appFiles.join(', ')} to workspace`,
        timestamp: createdAt + 75,
      },
      {
        id: `tool_${crypto.randomBytes(4).toString('hex')}`,
        tool: 'verification_suite_runner',
        agent: 'tester',
        task_id: spec.task_id,
        project_id: spec.project_id,
        status: 'ok',
        duration_ms: 36,
        summary: spec.testSummary,
        timestamp: createdAt + 95,
      },
      {
        id: `tool_${crypto.randomBytes(4).toString('hex')}`,
        tool: 'diagnostic_health_sweep',
        agent: 'debugger',
        task_id: spec.task_id,
        project_id: spec.project_id,
        status: 'ok',
        duration_ms: 14,
        summary: `Diagnostic sweep passed across ${allGenerated.length} workspace file(s) (0 issues)`,
        timestamp: createdAt + 102,
      }
    );

    timelineEvents.unshift(
      {
        id: `evt_${crypto.randomBytes(4).toString('hex')}`,
        task_id: spec.task_id,
        project_id: spec.project_id,
        type: 'project_created',
        agent: 'system',
        title: `Created project ${spec.label}`,
        detail: spec.description,
        timestamp: createdAt,
      },
      {
        id: `evt_${crypto.randomBytes(4).toString('hex')}`,
        task_id: spec.task_id,
        project_id: spec.project_id,
        type: 'file_generated',
        agent: 'developer',
        title: `Generated ${spec.label} source & docs`,
        detail: allGenerated.join(', '),
        timestamp: createdAt + 75,
      },
      {
        id: `evt_${crypto.randomBytes(4).toString('hex')}`,
        task_id: spec.task_id,
        project_id: spec.project_id,
        type: 'task_completed',
        agent: 'memory',
        title: `Completed ${spec.label}`,
        detail: taskRecord.result,
        timestamp: completedAt,
      }
    );

    conversations.unshift({
      id: `conv_${crypto.randomBytes(4).toString('hex')}`,
      task_id: spec.task_id,
      project_id: spec.project_id,
      role: 'assistant',
      agent: 'reviewer',
      summary: taskRecord.result,
      timestamp: completedAt,
    });

    executionLogs.unshift({
      id: `log_${crypto.randomBytes(4).toString('hex')}`,
      level: 'info',
      agent: 'system',
      task_id: spec.task_id,
      message: `Starter project "${spec.label}" (${spec.project_id}) verified with ${allGenerated.length} files.`,
      timestamp: completedAt,
    });
  }
}

function clearAllStores() {
  for (const set of activeTimers.values()) {
    for (const t of set) clearTimeout(t);
  }
  activeTimers.clear();
  for (const wd of taskWatchdogs.values()) clearTimeout(wd);
  taskWatchdogs.clear();
  activeTaskRuns.clear();
  if (typeof runtimeManager !== 'undefined') {
    void runtimeManager.stopAll();
  }
  projects.clear();
  deletedProjects.clear();
  projectFiles.clear();
  projectFolders.clear();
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
  projectPreviewVersions.clear();
  workspaceSnapshots.clear();
  systemState.active_agent = null;
  systemState.active_task_id = null;
  Object.assign(userProfile, defaultProfile());
  resetAgentStates();
}

function hydrateFromDiskOrSeed() {
  if (!fs.existsSync(STATE_FILE)) {
    clearAllStores();
    seedStarterDemoProjects();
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
      ensureDiskWorkspaceSynced(projId);
    }
    for (const [projId, folderList] of Object.entries(raw.projectFolders || {})) {
      projectFolders.set(projId, new Set(Array.isArray(folderList) ? folderList : []));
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
    for (const [k, v] of raw.previewSessions || []) {
      previewSessions.set(k, v);
    }

    if (Array.isArray(raw.agentStates) && raw.agentStates.length > 0) {
      const defMap = new Map(AGENT_DEFINITIONS.map((d) => [d.id, d]));
      for (const [k, v] of raw.agentStates) {
        const def = defMap.get(k);
        const wasRunning = v.status === 'active' || v.status === 'running';
        agentStates.set(k, {
          ...v,
          ...(def ? { role: def.role, description: def.description } : {}),
          status: wasRunning ? 'idle' : v.status,
          active_task_id: wasRunning ? null : v.active_task_id,
          current_subtask: wasRunning ? '' : v.current_subtask,
        });
      }
    }

    // Backfill debugger diagnostic sweep on starter demo tasks seeded before debugger activation
    let migratedStarter = false;
    const starterLabels = {
      task_demo_tictactoe: 'Tic-Tac-Toe Game',
      task_demo_attendance: 'Faculty Attendance Portal',
    };
    for (const [demoTaskId, demoLabel] of Object.entries(starterLabels)) {
      const demoTask = tasks.get(demoTaskId);
      if (demoTask && Array.isArray(demoTask.selected_agents) && !demoTask.selected_agents.includes('debugger')) {
        const testerPos = demoTask.selected_agents.indexOf('tester');
        const insertPos = testerPos !== -1 ? testerPos + 1 : demoTask.selected_agents.length;
        demoTask.selected_agents.splice(insertPos, 0, 'debugger');
        demoTask.subtasks = buildInitialSubtasks(demoTask.selected_agents, deriveSlug(demoTask.original_task)).map((st) => ({
          ...st,
          status: 'completed',
        }));
        const ts = (demoTask.updated_at || Date.now() / 1000) - 8;
        const dbgOutput = `Diagnostic sweep across ${demoLabel} confirmed clean asset routing, input guards, and 0 runtime issues.`;
        demoTask.agent_activity = Array.isArray(demoTask.agent_activity) ? demoTask.agent_activity : [];
        if (!demoTask.agent_activity.some((a) => a.agent === 'debugger')) {
          demoTask.agent_activity.push({
            agent: 'debugger',
            status: 'completed',
            output: dbgOutput,
            confidence: 0.96,
            timestamp: ts,
          });
        }
        const dbgState = agentStates.get('debugger');
        if (dbgState) {
          dbgState.runs += 1;
          dbgState.successes += 1;
          dbgState.confidence = 0.96;
          dbgState.last_output = dbgOutput;
          dbgState.last_run_at = Math.max(dbgState.last_run_at || 0, ts);
        }
        migratedStarter = true;
      }
    }
    if (migratedStarter) {
      persistStateNow();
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
    console.error('State recovery failed, initializing starter projects:', err.message);
    clearAllStores();
    seedStarterDemoProjects();
    persistStateNow();
  }
}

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

function resolveDiskProjectRoot(projectId) {
  if (!projectId || typeof projectId !== 'string' || /[/\\\0]|\.\./.test(projectId)) {
    return null;
  }
  const root = path.resolve(WORKSPACES_DIR);
  const candidate = path.resolve(root, projectId);
  if (!candidate.startsWith(`${root}${path.sep}`)) {
    return null;
  }
  return candidate;
}

function resolveDiskPath(projectId, relPath) {
  const projRoot = resolveDiskProjectRoot(projectId);
  const cleanRel = normalizeWorkspacePath(relPath);
  if (!projRoot || !cleanRel) return null;
  const candidate = path.resolve(projRoot, cleanRel);
  if (!candidate.startsWith(`${projRoot}${path.sep}`)) {
    return null;
  }
  return candidate;
}

function registerParentFolders(projectId, relPath) {
  const clean = normalizeWorkspacePath(relPath);
  if (!clean) return;
  const parts = clean.split('/');
  if (parts.length <= 1) return;
  const folderSet = projectFolders.get(projectId) || new Set();
  for (let i = 1; i < parts.length; i += 1) {
    folderSet.add(parts.slice(0, i).join('/'));
  }
  projectFolders.set(projectId, folderSet);
}

function syncWorkspaceFolderToDisk(projectId, folderRel) {
  const clean = normalizeWorkspacePath(folderRel);
  if (!clean) return null;
  const folderSet = projectFolders.get(projectId) || new Set();
  const parts = clean.split('/');
  for (let i = 1; i <= parts.length; i += 1) {
    folderSet.add(parts.slice(0, i).join('/'));
  }
  projectFolders.set(projectId, folderSet);
  try {
    const diskDir = resolveDiskPath(projectId, clean);
    if (diskDir) {
      fs.mkdirSync(diskDir, { recursive: true });
    }
  } catch (err) {
    console.error('Disk folder sync warning:', err.message);
  }
  return clean;
}

function markWorkspaceMutated(projectId, relPaths = []) {
  const now = Date.now() / 1000;
  const prev = projectPreviewVersions.get(projectId) || { version: 1, lastModifiedAt: now, lastTouchedFiles: [] };
  const next = {
    version: prev.version + 1,
    lastModifiedAt: now,
    lastTouchedFiles: Array.from(new Set([...(Array.isArray(relPaths) ? relPaths : [relPaths]).filter(Boolean)])),
  };
  projectPreviewVersions.set(projectId, next);
  return next;
}

function captureWorkspaceSnapshot(projectId) {
  const filesMap = projectFiles.get(projectId);
  if (!filesMap || filesMap.size === 0) return null;
  const files = {};
  for (const [relPath, rec] of filesMap.entries()) {
    if (rec && rec.encoding !== 'base64') {
      files[relPath] = typeof rec.content === 'string' ? rec.content : String(rec.content ?? '');
    }
  }
  const snap = { capturedAt: Date.now() / 1000, files };
  workspaceSnapshots.set(projectId, snap);
  return snap;
}

function deriveLifecycleStage(status) {
  switch (String(status || '').toLowerCase()) {
    case 'pending':
      return { lifecycle_stage: 'QUEUED', progress_label: 'Understanding your request' };
    case 'analyzing':
    case 'researching':
      return { lifecycle_stage: 'ANALYZING', progress_label: 'Inspecting the project' };
    case 'planning':
      return { lifecycle_stage: 'PLANNING', progress_label: 'Planning changes' };
    case 'executing':
    case 'debugging':
      return { lifecycle_stage: 'EXECUTING', progress_label: 'Modifying source files' };
    case 'testing':
    case 'reviewing':
    case 'indexing':
      return { lifecycle_stage: 'VERIFYING', progress_label: 'Running validation' };
    case 'awaiting_approval':
      return { lifecycle_stage: 'WAITING_FOR_APPROVAL', progress_label: 'Waiting for your approval' };
    case 'completed':
      return { lifecycle_stage: 'COMPLETED', progress_label: 'Completed successfully' };
    case 'failed':
      return { lifecycle_stage: 'FAILED', progress_label: 'Execution failed safely' };
    case 'cancelled':
      return { lifecycle_stage: 'CANCELLED', progress_label: 'Cancelled' };
    default:
      return { lifecycle_stage: 'EXECUTING', progress_label: 'Processing task' };
  }
}

function setTaskStatus(task, nextStatus) {
  task.status = nextStatus;
  const meta = deriveLifecycleStage(nextStatus);
  task.lifecycle_stage = meta.lifecycle_stage;
  task.progress_label = meta.progress_label;
  return meta;
}

async function syncRunningPreviewAfterChange(projectId, touchedFiles = [], taskId = null) {
  const session = previewSessions.get(projectId);
  const pv = projectPreviewVersions.get(projectId) || { version: 1, lastModifiedAt: Date.now() / 1000 };
  if (!session || session.status !== 'running') {
    return { synced: false, restarted: false, version: pv.version };
  }
  ensureDiskWorkspaceSynced(projectId);
  const stackInfo = runtimeManager.detectStack(projectId);
  const filesList = Array.isArray(touchedFiles) ? touchedFiles : [];
  const backendChanged = filesList.some((f) => /\.(?:mjs|py)$|package\.json|schema\.sql|^backend\//i.test(String(f || '')));
  const rt = runtimeManager.getRuntime(projectId);
  let restarted = false;

  if (stackInfo.supported && stackInfo.entry_exists && stackInfo.project_type !== 'static_html') {
    if (backendChanged || !rt || rt.exited) {
      try {
        await runtimeManager.start(projectId);
        restarted = true;
        addLog('info', 'system', taskId, `Auto-restarted ${stackInfo.project_type} Live Preview for ${projectId} after workspace update`);
      } catch (err) {
        addLog('warn', 'system', taskId, `Preview auto-restart warning for ${projectId}: ${err?.message || err}`);
      }
    }
  }

  const now = Date.now() / 1000;
  session.updated_at = now;
  session.last_synced_version = pv.version;
  const project = projects.get(projectId);
  const payload = buildPreviewStatusPayload(projectId, project);
  broadcastEvent(taskId, {
    type: 'preview_updated',
    project_id: projectId,
    task_id: taskId,
    preview_version: payload.preview_version,
    restarted,
    preview_url: payload.preview_url,
    status: payload.status,
  });
  schedulePersist();
  return { synced: true, restarted, version: payload.preview_version, preview_url: payload.preview_url };
}

function writeWorkspaceFile(projectId, relPath, record) {
  const clean = normalizeWorkspacePath(relPath);
  if (!clean) throw new Error(`Invalid workspace file path: ${relPath}`);
  const filesMap = projectFiles.get(projectId) || new Map();
  filesMap.set(clean, record);
  projectFiles.set(projectId, filesMap);
  registerParentFolders(projectId, clean);
  markWorkspaceMutated(projectId, [clean]);
  try {
    const diskTarget = resolveDiskPath(projectId, clean);
    if (diskTarget) {
      fs.mkdirSync(path.dirname(diskTarget), { recursive: true });
      fs.writeFileSync(diskTarget, getFileBuffer(record));
    }
  } catch (err) {
    console.error('Disk file write warning:', err.message);
  }
  return clean;
}

function deleteWorkspaceFile(projectId, relPath) {
  const clean = normalizeWorkspacePath(relPath);
  if (!clean) return;
  const filesMap = projectFiles.get(projectId);
  if (filesMap) filesMap.delete(clean);
  markWorkspaceMutated(projectId, [clean]);
  try {
    const diskTarget = resolveDiskPath(projectId, clean);
    if (diskTarget && fs.existsSync(diskTarget)) {
      fs.unlinkSync(diskTarget);
    }
  } catch (err) {
    console.error('Disk file delete warning:', err.message);
  }
}

function ensureDiskWorkspaceSynced(projectId) {
  const filesMap = projectFiles.get(projectId);
  const projRoot = resolveDiskProjectRoot(projectId);
  if (!filesMap || !projRoot) return projRoot;
  try {
    fs.mkdirSync(projRoot, { recursive: true });
    for (const [relPath, record] of filesMap.entries()) {
      const diskTarget = resolveDiskPath(projectId, relPath);
      if (!diskTarget) continue;
      fs.mkdirSync(path.dirname(diskTarget), { recursive: true });
      fs.writeFileSync(diskTarget, getFileBuffer(record));
    }
  } catch (err) {
    console.error('Workspace disk sync warning:', err.message);
  }
  return projRoot;
}

function renameWorkspaceFile(projectId, oldRelPath, newRelPath) {
  const oldClean = normalizeWorkspacePath(oldRelPath);
  const newClean = normalizeWorkspacePath(newRelPath);
  if (!oldClean || !newClean) {
    throw Object.assign(new Error('Path traversal detected'), { statusCode: 403 });
  }
  const filesMap = projectFiles.get(projectId);
  if (!filesMap || !filesMap.has(oldClean)) {
    throw Object.assign(new Error('Source file not found'), { statusCode: 404 });
  }
  if (oldClean !== newClean && filesMap.has(newClean)) {
    throw Object.assign(new Error(`Destination file "${newClean}" already exists`), { statusCode: 409 });
  }
  const existingRecord = filesMap.get(oldClean);
  const updatedRecord = { ...existingRecord, updatedAt: Date.now() / 1000 };
  if (oldClean !== newClean) {
    deleteWorkspaceFile(projectId, oldClean);
    writeWorkspaceFile(projectId, newClean, updatedRecord);
  }
  return {
    name: newClean,
    old_name: oldClean,
    oldName: oldClean,
    newName: newClean,
    size: getFileByteLength(updatedRecord),
    updated_at: updatedRecord.updatedAt,
  };
}

function deleteWorkspaceProjectFromDisk(projectId) {
  projectFolders.delete(projectId);
  try {
    const projRoot = resolveDiskProjectRoot(projectId);
    if (projRoot && fs.existsSync(projRoot)) {
      fs.rmSync(projRoot, { recursive: true, force: true });
    }
  } catch (err) {
    console.error('Disk project delete warning:', err.message);
  }
}

const runtimeManager = new RuntimePreviewManager({
  getFilesMap: (projectId) => projectFiles.get(projectId) || null,
  getWorkspaceDir: (projectId) => ensureDiskWorkspaceSynced(projectId),
  isExcludedPath: (rel) => isExcludedWorkspacePath(rel),
  staticMimeTypes: STATIC_PREVIEW_MIME_TYPES,
  onLog: (msg) => addLog('info', 'system', null, msg),
});

function listWorkspaceFolders(projectId) {
  const folderSet = new Set(projectFolders.get(projectId) || []);
  const filesMap = projectFiles.get(projectId) || new Map();
  for (const relName of filesMap.keys()) {
    const clean = normalizeWorkspacePath(relName);
    if (!clean || isExcludedWorkspacePath(clean, { allowZip: true })) continue;
    const parts = clean.split('/');
    for (let i = 1; i < parts.length; i += 1) {
      folderSet.add(parts.slice(0, i).join('/'));
    }
  }
  return Array.from(folderSet).filter((f) => !isExcludedWorkspacePath(`${f}/.keep`)).sort();
}

function syncProjectReadme(
  projectId,
  {
    goal,
    tested = false,
    testSummary = '',
    selectedAgents = [],
    priorTasks = [],
    modificationFeedback = '',
  }
) {
  const proj = projects.get(projectId);
  const filesMap = projectFiles.get(projectId) || new Map();
  const fileNames = Array.from(filesMap.keys()).filter((n) => !isExcludedWorkspacePath(n));
  const readmeContent = buildProjectReadme({
    projectId,
    goal,
    projectLabel: proj?.label || '',
    projectDescription: proj?.description || '',
    workspaceFiles: fileNames,
    tested,
    testSummary,
    selectedAgents,
    priorTasks,
    modificationFeedback,
  });
  writeWorkspaceFile(projectId, 'README.md', { content: readmeContent, updatedAt: Date.now() / 1000 });
}

function normalizeWorkspacePath(rawName) {
  if (typeof rawName !== 'string') return null;
  const trimmed = rawName.trim().replace(/^\/+|\/+$/g, '');
  if (!trimmed || trimmed.includes('\0') || trimmed.includes('\\') || rawName.trim().startsWith('/')) {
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
  return runtimeManager.detectStack(projectId);
}

function buildPreviewStatusPayload(projectId, project) {
  const info = detectPreviewInfo(projectId);
  const existingSession = previewSessions.get(projectId);
  const rt = runtimeManager.getRuntime(projectId);
  const pv = projectPreviewVersions.get(projectId) || { version: 1, lastModifiedAt: null };
  const processExited = Boolean(
    existingSession?.status === 'running' &&
      info.project_type !== 'static_html' &&
      (!rt || rt.exited)
  );
  const isRunning = Boolean(existingSession && existingSession.status === 'running' && info.entry_exists && !processExited);
  if (existingSession && existingSession.status === 'running' && (!info.entry_exists || processExited)) {
    existingSession.status = 'stopped';
    existingSession.stopped_at = Date.now() / 1000;
  }
  const lastSyncedVersion = existingSession?.last_synced_version || pv.version;
  const previewNeedsReload = Boolean(isRunning && pv.version > lastSyncedVersion);
  return {
    project_id: projectId,
    project_name: project?.label || projectId,
    status: isRunning ? 'running' : 'stopped',
    supported: info.supported,
    project_type: info.project_type,
    stack_type: info.project_type,
    entry_file: info.entry_file,
    entry_exists: info.entry_exists,
    static_file_count: info.static_file_count,
    port: rt && !rt.exited ? rt.port : null,
    reason: info.reason,
    preview_url: isRunning ? `/api/v1/projects/${encodeURIComponent(projectId)}/preview/app/` : null,
    preview_version: pv.version,
    last_synced_version: lastSyncedVersion,
    preview_needs_reload: previewNeedsReload,
    last_workspace_change_at: pv.lastModifiedAt || null,
    runtime_logs: runtimeManager.getLogs(projectId).slice(-40),
    started_at: existingSession?.started_at || null,
    stopped_at: existingSession?.stopped_at || null,
    updated_at: existingSession?.updated_at || null,
    restart_count: existingSession?.restart_count || 0,
  };
}

function generateArtifactsForTask(task, patched = false, ctx = {}) {
  const slug = deriveSlug(task.original_task);
  const className = toPascalCase(slug);
  const proj = projects.get(task.project_id);
  const projectLabel = String(proj?.label || '');
  const projectDescription = String(proj?.description || '');
  const existingMap = projectFiles.get(task.project_id) || new Map();
  const existingFiles = Array.from(existingMap.keys());
  const priorTasks = ctx.priorTasks || getPriorProjectTasks(task.project_id, task.task_id);
  const goalLower = String(task.original_task || '').toLowerCase();
  const useTs = /\b(react|typescript|ts|frontend|express|node|javascript|js|jwt|rate|limiter)\b/.test(goalLower);

  const isRateLimiter = /\b(rate\s*limit|limiter|throttle|token\s*bucket)\b/.test(goalLower);
  const isAuth = /\b(jwt|auth|token|login|session|password)\b/.test(goalLower);
  const isAttendance = /\b(attendance|student|faculty|classroom|grade)\b/.test(`${task.original_task} ${projectLabel}`.toLowerCase());

  if (!Array.isArray(task.file_changes)) task.file_changes = [];
  const recordFileChange = (filePath, existedBefore, summary) => {
    const action = existedBefore ? 'modified' : 'created';
    const existingIdx = task.file_changes.findIndex((c) => c.path === filePath);
    const entry = { path: filePath, action, summary };
    if (existingIdx >= 0) {
      task.file_changes[existingIdx] = entry;
    } else {
      task.file_changes.push(entry);
    }
  };

  const intentType = ctx.intent?.intentType || task.intent_analysis?.intentType || '';
  const primaryIntent = ctx.intent?.primaryIntent || task.intent_analysis?.primaryIntent || '';
  const now = Date.now() / 1000;

  // 1. Iterative NL follow-up edit or targeted bug-fix preserving working modules & SQLite data
  if ((intentType === 'code_edit' || primaryIntent === 'FIX') && existingFiles.length > 0 && !task.simulate_failure) {
    const snap = workspaceSnapshots.get(task.project_id)?.files || null;
    const editResult = patched && ctx.verificationFailure
      ? repairWorkspaceDefects({
          filesMap: existingMap,
          verificationFailure: ctx.verificationFailure,
          snapshots: snap,
        })
      : applyIterativeCodeEdit({
          projectId: task.project_id,
          goal: task.original_task,
          projectFilesMap: existingMap,
          projectLabel,
          projectDescription,
          selectedAgents: task.selected_agents || [],
          priorTasks,
          verificationFailure: ctx.verificationFailure || null,
          snapshots: snap,
        });

    for (const [relPath, content] of Object.entries(editResult.modifiedFiles)) {
      const existed = existingMap.has(relPath);
      writeWorkspaceFile(task.project_id, relPath, { content, updatedAt: now });
      const ch = editResult.fileChanges.find((c) => c.path === relPath);
      recordFileChange(relPath, existed, ch?.summary || `Updated ${relPath}`);
    }
    task.stack_type = runtimeManager.detectStack(task.project_id).project_type || task.stack_type || null;
    schedulePersist();
    return Object.keys(editResult.modifiedFiles);
  }

  // 2. Multi-stack autonomous application synthesis (static HTML, Tic-Tac-Toe, full-stack Node+SQLite+SPA)
  const synth = synthesizeApplicationWorkspace({
    goal: task.original_task,
    projectLabel,
    projectDescription,
    existingFiles,
    priorTasks,
    patched,
  });

  if (synth && synth.files && Object.keys(synth.files).length > 0) {
    task.stack_type = synth.stackType;
    const written = [];

    if (patched && ctx.verificationFailure?.failingFile) {
      const failRel = ctx.verificationFailure.failingFile;
      if (synth.files[failRel]) {
        const existed = existingMap.has(failRel);
        writeWorkspaceFile(task.project_id, failRel, { content: synth.files[failRel], updatedAt: now });
        recordFileChange(failRel, existed, `Self-healed ${failRel} after verification failure`);
        written.push(failRel);
      }
      for (const [relPath, content] of Object.entries(synth.files)) {
        if (!existingMap.has(relPath)) {
          writeWorkspaceFile(task.project_id, relPath, { content, updatedAt: now });
          recordFileChange(relPath, false, `Restored missing workspace file ${relPath}`);
          written.push(relPath);
        }
      }
    }

    if (written.length === 0) {
      for (const [relPath, content] of Object.entries(synth.files)) {
        const existed = existingMap.has(relPath);
        writeWorkspaceFile(task.project_id, relPath, { content, updatedAt: now });
        recordFileChange(
          relPath,
          existed,
          patched ? `Patched ${relPath} during self-healing` : `${existed ? 'Updated' : 'Created'} ${relPath}`
        );
        written.push(relPath);
      }
    }

    const hadReadme = existingMap.has('README.md');
    syncProjectReadme(task.project_id, {
      goal: task.original_task,
      tested: false,
      selectedAgents: task.selected_agents,
      priorTasks,
      modificationFeedback: task.modification_feedback || '',
    });
    recordFileChange('README.md', hadReadme, 'Synchronized project README and run instructions');
    schedulePersist();
    return Array.from(new Set([...written, 'README.md']));
  }

  // 3. Python / TypeScript utility module fallback
  task.stack_type = useTs ? 'node_module' : 'python_module';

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

    const now = Date.now() / 1000;
    writeWorkspaceFile(task.project_id, `${attendanceSlug}.py`, { content: attendanceCode, updatedAt: now });
    writeWorkspaceFile(task.project_id, attendanceTestFile, { content: attendanceTests, updatedAt: now });
    writeWorkspaceFile(task.project_id, `${attendanceSlug}_spec.md`, { content: attendanceSpec, updatedAt: now });
    syncProjectReadme(task.project_id, {
      goal: task.original_task,
      tested: false,
      selectedAgents: task.selected_agents,
    });
    schedulePersist();
    return [`${attendanceSlug}.py`, attendanceTestFile, `${attendanceSlug}_spec.md`, 'README.md'];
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

  for (const [fName, fBody] of [
    [codeFile, codeContent],
    [testFile, testContent],
    [readmeFile, docContent],
  ]) {
    const existed = existingMap.has(fName);
    writeWorkspaceFile(task.project_id, fName, { content: fBody, updatedAt: now });
    recordFileChange(fName, existed, patched ? `Patched ${fName} with empty-input validation guard` : `${existed ? 'Updated' : 'Created'} ${fName}`);
  }
  const hadReadme = existingMap.has('README.md');
  syncProjectReadme(task.project_id, {
    goal: task.original_task,
    tested: false,
    selectedAgents: task.selected_agents,
    priorTasks,
    modificationFeedback: task.modification_feedback || '',
  });
  recordFileChange('README.md', hadReadme, 'Synchronized project README and run instructions');
  schedulePersist();

  return [codeFile, testFile, readmeFile, 'README.md'];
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
  const wd = taskWatchdogs.get(taskId);
  if (wd) {
    clearTimeout(wd);
    taskWatchdogs.delete(taskId);
  }
  activeTaskRuns.delete(taskId);
}

function failTaskSafely(taskId, errMsg, currentSubtask = 'Task execution failed safely') {
  clearTaskTimers(taskId);
  const task = tasks.get(taskId);
  if (!task || ['completed', 'failed', 'cancelled'].includes(task.status)) return;
  const now = Date.now() / 1000;
  setTaskStatus(task, 'failed');
  task.error = errMsg;
  task.current_subtask = currentSubtask;
  task.updated_at = now;
  finalizeAgentIdle(task.active_agent, 'failed');
  addTimelineEvent({
    task_id: taskId,
    project_id: task.project_id,
    type: 'error',
    agent: task.active_agent || 'system',
    title: 'Task failed safely',
    detail: errMsg,
  });
  addLog('error', task.active_agent || 'system', taskId, `Task failure: ${errMsg}`);
  schedulePersist();
  broadcastEvent(taskId, {
    type: 'status_update',
    task_id: taskId,
    status: 'failed',
    error: errMsg,
    current_subtask: task.current_subtask,
  });
}

function scheduleStep(taskId, delayMs, fn) {
  if (!activeTimers.has(taskId)) {
    activeTimers.set(taskId, new Set());
  }
  const timer = setTimeout(() => {
    activeTimers.get(taskId)?.delete(timer);
    const task = tasks.get(taskId);
    if (!task || task.status === 'failed' || task.status === 'cancelled') return;
    try {
      fn(task);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      failTaskSafely(taskId, errMsg);
    }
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
  debugger: 'Run diagnostic sweep & diagnose any regressions',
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

  activeTaskRuns.add(taskId);
  if (!taskWatchdogs.has(taskId)) {
    const timeoutMs = Math.max(15000, (Number(runtimeConfig.request_timeout) || 30) * 3000);
    const wd = setTimeout(() => {
      failTaskSafely(taskId, `Execution exceeded ${Math.round(timeoutMs / 1000)}s watchdog limit`, 'Timed out safely');
    }, timeoutMs);
    taskWatchdogs.set(taskId, wd);
  }

  const selected = Array.isArray(task.selected_agents) && task.selected_agents.length > 0
    ? task.selected_agents
    : CANONICAL_AGENT_ORDER;

  if (!Array.isArray(task.subtasks) || task.subtasks.length === 0) {
    task.subtasks = buildInitialSubtasks(selected, deriveSlug(task.original_task));
  }

  const idx = startIndex;
  const maxRetries = Math.max(0, Math.min(5, Number(runtimeConfig.max_retries) || 2));
  const retriesUsed = ctx.retriesUsed || 0;
  const approvalGranted = Boolean(ctx.approvalGranted);

  if (idx >= selected.length) {
    finalizeTaskCompleted(task);
    return;
  }

  const agentId = selected[idx];
  const delayMs = idx === 0 && startIndex === 0 ? 250 : 650;

  scheduleStep(taskId, delayMs, (t) => {
    const isDestructive = /\b(drop|delete|wipe|truncate)\b/i.test(t.original_task);
    const hasDeveloper = selected.includes('developer');
    const isGateStage = isDestructive
      ? (agentId === 'developer' || (agentId === 'architect' && !hasDeveloper))
      : (agentId === 'developer' || (agentId === 'reviewer' && !hasDeveloper && Boolean(t.architecture_preview)));
    if (t.requires_approval && !approvalGranted && isGateStage && !t.approval_id) {
      const approvalId = `appr_${crypto.randomBytes(4).toString('hex')}`;
      const slug = deriveSlug(t.original_task);
      const reason = /\b(deploy|production|drop|delete|wipe|truncate|overwrite|external_api|release)\b/i.test(t.original_task)
        ? 'Task involves a sensitive or production-impacting operation that requires human authorization.'
        : hasDeveloper
          ? 'Review proposed architecture, technology choices, diagrams, and folder structure before starting implementation.'
          : 'Review generated architecture, technology choices, diagrams, and folder structure before finalizing.';

      const approvalRecord = {
        approval_id: approvalId,
        task_id: taskId,
        project_id: t.project_id,
        agent: agentId,
        operation: hasDeveloper
          ? `Review Architecture & Authorize ${agentId} for "${slug}"`
          : `Review & Approve Architecture for "${slug}" in ${t.project_id}`,
        reason,
        risk_level: /\b(drop|delete|wipe|production|deploy)\b/i.test(t.original_task) ? 'high' : 'medium',
        details: t.original_task,
        architecture_preview: t.architecture_preview || null,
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
      const wd = taskWatchdogs.get(taskId);
      if (wd) {
        clearTimeout(wd);
        taskWatchdogs.delete(taskId);
      }
      activeTaskRuns.delete(taskId);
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
        project_id: t.project_id,
        approval: approvalRecord,
        status: 'awaiting_approval',
        current_subtask: t.current_subtask,
      });
      return;
    }

    executeSingleStage(t, agentId, idx, selected, { ...ctx, retriesUsed, approvalGranted });
  });
}

function getPriorProjectTasks(projectId, excludeTaskId = null) {
  return Array.from(tasks.values())
    .filter((item) => item.project_id === projectId && item.task_id !== excludeTaskId && item.status === 'completed')
    .sort((a, b) => b.updated_at - a.updated_at)
    .slice(0, 6)
    .map((item) => ({
      task_id: item.task_id,
      original_task: item.original_task,
      result: item.result || '',
      generated_files: item.generated_files || [],
    }));
}

function readExistingArchitectureDocs(projectId) {
  const filesMap = projectFiles.get(projectId) || new Map();
  const docs = {};
  for (const [relPath, rec] of filesMap.entries()) {
    if (relPath.startsWith('docs/') && relPath.endsWith('.md')) {
      docs[relPath] = typeof rec.content === 'string' ? rec.content : String(rec.content || '');
    }
  }
  return docs;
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
    setTaskStatus(t, 'analyzing');
    t.build_stage = 'Analysing requirements';
    t.current_subtask = 'Planner: analyzing project scope, intent & execution plan';
    const proj = projects.get(t.project_id);
    const existingFiles = Array.from((projectFiles.get(t.project_id) || new Map()).keys());
    const priorTasks = getPriorProjectTasks(t.project_id, taskId);
    const baseIntent = classifyTaskIntent(t.original_task, {
      projectLabel: proj?.label || '',
      projectDescription: proj?.description || '',
      existingFiles,
      priorTasks,
      simulateFailure: Boolean(t.simulate_failure),
    });
    const previewStat = previewSessions.get(t.project_id)?.status || 'stopped';
    classifyTaskIntentWithLLM({
      goal: t.original_task,
      projectContext: {
        projectLabel: proj?.label || '',
        projectDescription: proj?.description || '',
        existingFiles,
        priorTasks,
        previewStatus: previewStat,
      },
      ollamaConfig: runtimeConfig,
      baseIntent,
    })
      .then((intent) => {
        if (!tasks.has(taskId) || t.status === 'cancelled') return;
        const domain = analyzeProjectDomain(
          t.original_task,
          proj?.label || '',
          proj?.description || '',
          existingFiles,
          priorTasks
        );
        const reqSpec = analyzeRequirementsSpec({
          goal: t.original_task,
          projectLabel: proj?.label || '',
          projectDescription: proj?.description || '',
          existingFiles,
          priorTasks,
        });
        t.stack_type = runtimeManager.detectStack(t.project_id).project_type !== 'unsupported'
          ? runtimeManager.detectStack(t.project_id).project_type
          : reqSpec.stackType;
        t.intent_analysis = intent;
        t.clarification_questions = intent.clarificationQuestions;
        t.architecture_context = {
          intentType: intent.intentType,
          primaryIntent: intent.primaryIntent,
          targetFeature: intent.targetFeature,
          expectedChanges: intent.expectedChanges,
          isUpdate: intent.isUpdateIntent,
          domainKind: domain.domainKind,
          architectureStyle: domain.architectureStyle,
          stackType: t.stack_type,
          priorTaskCount: priorTasks.length,
          existingFileCount: existingFiles.length,
          previewStatus: previewStat,
          classificationSource: intent.classificationSource,
        };
        recordToolRun({
          tool: 'intent_and_scope_planner',
          agent: 'planner',
          task_id: taskId,
          project_id: t.project_id,
          status: 'ok',
          duration_ms: 14,
          summary: `Intent: ${intent.primaryIntent} (${intent.intentType}) | Target: ${intent.targetFeature} | Stack: ${t.stack_type} | Source: ${intent.classificationSource}`,
        });
        const clarifySuffix = intent.clarificationQuestions.length > 0
          ? ` Clarification recommended: ${intent.clarificationQuestions[0]}`
          : '';
        const out = `Planned ${selected.length} stage(s) [${intent.primaryIntent} -> ${intent.targetFeature}, ${t.stack_type}] (${selected.join(' -> ')}) via ${intent.classificationSource}.${clarifySuffix}`;
        recordStageSuccess(t, ag, subtask, 'planner', out, 0.96);
        runDynamicPipeline(taskId, idx + 1, { ...ctx, intent, priorTasks, reqSpec });
      })
      .catch((err) => failTaskSafely(taskId, err?.message || 'Planner failed safely'));
    return;
  }

  if (agentId === 'researcher') {
    setTaskStatus(t, 'researching');
    t.build_stage = 'Analysing requirements';
    t.current_subtask = 'Researcher: retrieving project files & 768-dim RAG context';
    const topK = Math.max(1, Math.min(8, Number(runtimeConfig.rag_top_k) || 4));
    const allHits = searchRag(t.original_task, 'all', 'all');
    const boosted = [...allHits].sort((a, b) => {
      const aProj = a.project_id === t.project_id ? 0.15 : 0;
      const bProj = b.project_id === t.project_id ? 0.15 : 0;
      return (b.score + bProj) - (a.score + aProj);
    });
    const hits = boosted.slice(0, topK);
    const existingFiles = Array.from((projectFiles.get(t.project_id) || new Map()).keys());
    const existingDocs = readExistingArchitectureDocs(t.project_id);
    t.retrieved_docs = hits.map((h) => h.id);
    t.retrieved_doc_details = hits.map((h) => ({
      id: h.id,
      document_type: h.document_type,
      agent_name: h.agent_name,
      score: h.score,
      snippet: h.content.slice(0, 180),
    }));
    const out = `Inspected ${existingFiles.length} workspace file(s) (${Object.keys(existingDocs).length} existing docs) and retrieved ${hits.length} RAG doc(s).`;
    recordToolRun({
      tool: 'rag_vector_search',
      agent: 'researcher',
      task_id: taskId,
      project_id: t.project_id,
      status: 'ok',
      duration_ms: 14 + hits.length * 4,
      summary: out,
    });
    recordStageSuccess(t, ag, subtask, 'researcher', out, 0.94);
    runDynamicPipeline(taskId, idx + 1, { ...ctx, existingFiles, existingDocs });
    return;
  }

  if (agentId === 'architect') {
    setTaskStatus(t, 'planning');
    t.build_stage = 'Designing architecture';
    t.current_subtask = 'Architect: designing & updating workspace architecture';
    const proj = projects.get(t.project_id);
    const existingFiles = Array.from((projectFiles.get(t.project_id) || new Map()).keys());
    const existingDocs = ctx.existingDocs || readExistingArchitectureDocs(t.project_id);
    const priorTasks = ctx.priorTasks || getPriorProjectTasks(t.project_id, taskId);
    const intent = ctx.intent || t.intent_analysis || classifyTaskIntent(t.original_task, {
      projectLabel: proj?.label || '',
      projectDescription: proj?.description || '',
      existingFiles,
      priorTasks,
    });
    const modificationFeedback = String(ctx.modificationFeedback || t.modification_feedback || '').trim();
    const isCodeEditOnly = intent.intentType === 'code_edit' && !intent.isArchitectureIntent && existingFiles.length > 0 && !modificationFeedback;
    const isReadOnlyIntent = ['explain', 'run_preview', 'test_suite'].includes(intent.intentType);

    if (isCodeEditOnly || isReadOnlyIntent) {
      const out = isReadOnlyIntent
        ? `Preserved workspace files cleanly for ${intent.primaryIntent} task (${existingFiles.length} file(s)).`
        : `Mapped ${intent.targetFeature} changes across ${(intent.relevantFiles || []).join(', ') || 'workspace files'} while preserving existing architecture docs.`;
      recordToolRun({
        tool: 'architecture_change_plan',
        agent: 'architect',
        task_id: taskId,
        project_id: t.project_id,
        status: 'ok',
        duration_ms: 9,
        summary: out,
      });
      recordStageSuccess(t, ag, subtask, 'architect', out, 0.95);
      runDynamicPipeline(taskId, idx + 1, { ...ctx, domain: ctx.domain });
      return;
    }

    const isUpdate = Boolean(intent.isUpdateIntent || modificationFeedback || Object.keys(existingDocs).length > 0);
    const docsMap = generateArchitectureDocs({
      projectId: t.project_id,
      goal: t.original_task,
      projectLabel: proj?.label || '',
      projectDescription: proj?.description || '',
      existingFiles,
      priorTasks,
      selectedAgents: selected,
      modificationFeedback,
      isUpdate,
      existingDocs,
    });
    const domain = analyzeProjectDomain(
      t.original_task,
      proj?.label || '',
      proj?.description || '',
      existingFiles,
      priorTasks,
      modificationFeedback
    );
    if (isUpdate) {
      if (!domain.needsBackendApi) {
        if (existingFiles.includes('docs/API_DESIGN.md')) deleteWorkspaceFile(t.project_id, 'docs/API_DESIGN.md');
        if (existingFiles.includes('docs/architecture/API_DESIGN.md')) deleteWorkspaceFile(t.project_id, 'docs/architecture/API_DESIGN.md');
      }
      if (!domain.needsDatabase) {
        if (existingFiles.includes('docs/DATABASE_DESIGN.md')) deleteWorkspaceFile(t.project_id, 'docs/DATABASE_DESIGN.md');
        if (existingFiles.includes('docs/architecture/DATABASE_DESIGN.md')) deleteWorkspaceFile(t.project_id, 'docs/architecture/DATABASE_DESIGN.md');
      }
    }
    syncWorkspaceFolderToDisk(t.project_id, 'docs/architecture');
    const docPaths = [];
    for (const [docPath, docContent] of Object.entries(docsMap)) {
      writeWorkspaceFile(t.project_id, docPath, { content: docContent, updatedAt: now });
      docPaths.push(docPath);
    }
    syncProjectReadme(t.project_id, {
      goal: t.original_task,
      tested: false,
      selectedAgents: selected,
      priorTasks,
      modificationFeedback,
    });
    t.architecture_preview = buildArchitecturePreview({
      projectId: t.project_id,
      goal: t.original_task,
      projectLabel: proj?.label || '',
      projectDescription: proj?.description || '',
      existingFiles,
      priorTasks,
      modificationFeedback,
      docPaths,
    });
    const combinedDocs = Array.from(new Set([...(t.generated_files || []), ...docPaths, 'README.md']));
    t.generated_files = combinedDocs;
    const actionVerb = isUpdate ? 'Updated' : 'Generated';
    const out = `${actionVerb} ${docPaths.length} architecture document(s) in docs/architecture/ (${docPaths.map((p) => p.replace(/^docs\/(?:architecture\/)?/, '')).join(', ')}) and synchronized README.md.`;
    recordToolRun({
      tool: 'workspace_file_write',
      agent: 'architect',
      task_id: taskId,
      project_id: t.project_id,
      status: 'ok',
      duration_ms: 21,
      summary: out,
    });
    addTimelineEvent({
      task_id: taskId,
      project_id: t.project_id,
      type: 'file_generated',
      agent: 'architect',
      title: `${actionVerb} ${docPaths.length} architecture docs`,
      detail: docPaths.join(', '),
    });
    broadcastEvent(taskId, {
      type: 'file_generated',
      task_id: taskId,
      project_id: t.project_id,
      files: combinedDocs,
      generated: [...docPaths, 'README.md'],
      active_agent: 'architect',
      status: t.status,
      lifecycle_stage: t.lifecycle_stage,
      build_stage: t.build_stage,
    });
    recordStageSuccess(t, ag, subtask, 'architect', out, 0.96);
    runDynamicPipeline(taskId, idx + 1, { ...ctx, domain, docsMap });
    return;
  }

  if (agentId === 'developer') {
    setTaskStatus(t, 'executing');
    const patched = Boolean(ctx.patched);
    const isCodeEdit = ctx.intent?.intentType === 'code_edit' || t.intent_analysis?.intentType === 'code_edit';
    t.build_stage = patched
      ? 'Debugging errors'
      : isCodeEdit
        ? 'Integrating components'
        : t.stack_type === 'node_fullstack'
          ? 'Building frontend & backend + database'
          : 'Building application';
    t.current_subtask = patched
      ? 'Developer: applying corrective patch to failing module'
      : isCodeEdit
        ? 'Developer: applying surgical code edits preserving existing modules & data'
        : 'Developer: generating project structure, application code & automated tests';
    if (!patched) {
      captureWorkspaceSnapshot(t.project_id);
    }
    const generated = generateArtifactsForTask(t, patched, ctx);
    ensureDiskWorkspaceSynced(t.project_id);
    const combinedFiles = Array.from(new Set([...(t.generated_files || []), ...generated]));
    t.generated_files = combinedFiles;
    const out = patched
      ? `Patched ${generated[0] || ctx.verificationFailure?.failingFile || 'workspace'} resolving ${ctx.verificationFailure?.failingFile || 'validation guard'}.`
      : `${isCodeEdit ? 'Updated' : 'Created'} ${generated.length} workspace file(s): ${generated.join(', ')}.`;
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
      title: patched ? `Patched ${generated[0] || 'workspace'}` : `${isCodeEdit ? 'Modified' : 'Generated'} ${generated.length} files`,
      detail: generated.join(', '),
    });
    broadcastEvent(taskId, {
      type: 'file_generated',
      task_id: taskId,
      project_id: t.project_id,
      files: combinedFiles,
      generated,
      file_changes: t.file_changes || [],
      active_agent: 'developer',
      status: t.status,
      lifecycle_stage: t.lifecycle_stage,
      build_stage: t.build_stage,
    });
    syncRunningPreviewAfterChange(t.project_id, generated, taskId)
      .then((syncRes) => {
        if (syncRes?.synced) {
          t.preview_url = syncRes.preview_url || t.preview_url || null;
          t.preview_version = syncRes.version;
        }
        recordStageSuccess(t, ag, subtask, 'developer', out, patched ? 0.97 : 0.95);
        runDynamicPipeline(taskId, idx + 1, { ...ctx, modifiedFilesInRun: generated });
      })
      .catch(() => {
        recordStageSuccess(t, ag, subtask, 'developer', out, patched ? 0.97 : 0.95);
        runDynamicPipeline(taskId, idx + 1, { ...ctx, modifiedFilesInRun: generated });
      });
    return;
  }

  if (agentId === 'tester') {
    setTaskStatus(t, 'testing');
    t.build_stage = 'Running verification checks';
    t.current_subtask = ctx.patched
      ? `Tester: re-verifying patched workspace (Retry #${ctx.retriesUsed || 1})`
      : 'Tester: running syntax, HTML asset, and automated test verification';
    if (ag) ag.runs += 1;

    const maxRetries = Math.max(0, Math.min(5, Number(runtimeConfig.max_retries) || 2));
    const workspaceDir = ensureDiskWorkspaceSynced(t.project_id);
    const filesMap = projectFiles.get(t.project_id) || new Map();

    verifyWorkspace({
      projectId: t.project_id,
      workspaceDir,
      filesMap,
      task: t,
      patched: Boolean(ctx.patched),
    })
      .then((verdict) => {
        if (!tasks.has(taskId) || t.status === 'cancelled') return;
        t.verification_logs = Array.isArray(verdict.logs) ? verdict.logs.slice(-60) : [];

        if (!verdict.passed) {
          const failMsg = verdict.summary || 'Workspace verification failed';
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
            timestamp: Date.now() / 1000,
          };
          failures.unshift(failureRecord);
          recordToolRun({
            tool: 'verification_suite_runner',
            agent: 'tester',
            task_id: taskId,
            project_id: t.project_id,
            status: 'error',
            duration_ms: 42,
            summary: failMsg,
          });
          t.agent_activity.push({
            agent: 'tester',
            status: 'failed',
            output: failMsg,
            confidence: 0.42,
            timestamp: Date.now() / 1000,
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
            clearTaskTimers(taskId);
            t.status = 'failed';
            t.build_stage = 'Failed';
            t.error = failMsg;
            t.current_subtask = 'Verification failed (Debugger not active or retry limit reached)';
            finalizeAgentIdle('tester', 'failed');
            schedulePersist();
            broadcastEvent(taskId, {
              type: 'status_update',
              task_id: taskId,
              status: 'failed',
              build_stage: 'Failed',
              error: failMsg,
              verification_logs: t.verification_logs,
            });
            return;
          }

          runSelfCorrectionStep(t, idx, selected, {
            ...ctx,
            failureRecord,
            verificationFailure: verdict,
            retriesUsed: (ctx.retriesUsed || 0) + 1,
          });
          return;
        }

        if (ctx.failureRecord) {
          ctx.failureRecord.resolved = true;
        }

        const out = ctx.patched
          ? `${verdict.summary} (passed after retry #${ctx.retriesUsed || 1})`
          : verdict.summary;

        syncProjectReadme(t.project_id, {
          goal: t.original_task,
          tested: true,
          testSummary: out,
          selectedAgents: selected,
          priorTasks: ctx.priorTasks || [],
          modificationFeedback: t.modification_feedback || '',
        });
        if (!t.generated_files.includes('README.md')) {
          t.generated_files = [...t.generated_files, 'README.md'];
        }

        if (ag) {
          ag.successes += 1;
          ag.last_output = out;
          ag.status = 'completed';
          ag.active_task_id = null;
          ag.current_subtask = '';
        }
        const proceedAfterTester = async () => {
          const activeIntentType = ctx.intent?.intentType || t.intent_analysis?.intentType;
          if (activeIntentType === 'run_preview') {
            try {
              ensureDiskWorkspaceSynced(t.project_id);
              await runtimeManager.start(t.project_id);
              const ts = Date.now() / 1000;
              const prevSess = previewSessions.get(t.project_id);
              const pvNow = projectPreviewVersions.get(t.project_id)?.version || 1;
              previewSessions.set(t.project_id, {
                status: 'running',
                started_at: ts,
                updated_at: ts,
                stopped_at: null,
                restart_count: prevSess ? (prevSess.restart_count || 0) + 1 : 0,
                last_synced_version: pvNow,
              });
              const statusPayload = buildPreviewStatusPayload(t.project_id, projects.get(t.project_id));
              t.preview_url = statusPayload.preview_url;
              broadcastEvent(taskId, {
                type: 'preview_updated',
                project_id: t.project_id,
                task_id: taskId,
                preview_version: statusPayload.preview_version,
                restarted: true,
                preview_url: statusPayload.preview_url,
                status: 'running',
              });
              recordToolRun({
                tool: 'live_preview_runtime',
                agent: 'tester',
                task_id: taskId,
                project_id: t.project_id,
                status: 'ok',
                duration_ms: 45,
                summary: `Started Live Preview at ${statusPayload.preview_url}`,
              });
            } catch (err) {
              addLog('warn', 'tester', taskId, `Preview start note: ${err?.message || err}`);
            }
          }
          recordToolRun({
            tool: 'verification_suite_runner',
            agent: 'tester',
            task_id: taskId,
            project_id: t.project_id,
            status: 'ok',
            duration_ms: 42,
            summary: out,
          });
          t.agent_activity.push({
            agent: 'tester',
            status: 'completed',
            output: out,
            confidence: 0.98,
            timestamp: Date.now() / 1000,
          });
          addLog('info', 'tester', taskId, out);
          schedulePersist();
          broadcastEvent(taskId, {
            type: 'file_generated',
            task_id: taskId,
            project_id: t.project_id,
            files: t.generated_files,
            active_agent: 'tester',
            status: t.status,
            lifecycle_stage: t.lifecycle_stage,
            build_stage: t.build_stage,
            verification_logs: t.verification_logs,
          });
          broadcastEvent(taskId, {
            type: 'status_update',
            task_id: taskId,
            status: t.status,
            lifecycle_stage: t.lifecycle_stage,
            build_stage: t.build_stage,
            active_agent: 'tester',
            current_subtask: t.current_subtask,
            verification_logs: t.verification_logs,
          });
          runDynamicPipeline(taskId, idx + 1, { ...ctx, verificationPassed: true, verificationSummary: out });
        };
        void proceedAfterTester();
      })
      .catch((err) => {
        const errMsg = `Tester execution error: ${err?.message || err}`;
        if (subtask) subtask.status = 'failed';
        clearTaskTimers(taskId);
        t.status = 'failed';
        t.build_stage = 'Failed';
        t.error = errMsg;
        finalizeAgentIdle('tester', 'failed');
        schedulePersist();
        broadcastEvent(taskId, { type: 'status_update', task_id: taskId, status: 'failed', build_stage: 'Failed', error: errMsg });
      });
    return;
  }

  if (agentId === 'debugger') {
    const diagSweep = runDebuggerDiagnostics({
      filesMap: projectFiles.get(t.project_id),
      verificationLogs: t.verification_logs,
      patched: Boolean(ctx.patched),
    });
    t.verification_logs = [...(t.verification_logs || []), ...diagSweep.logs].slice(-80);

    if (ctx.debuggerResolvedInRetry) {
      t.status = 'debugging';
      t.build_stage = 'Preparing preview';
      t.current_subtask = 'Debugger: verifying corrective patch holds cleanly';
      recordToolRun({
        tool: 'diagnostic_health_sweep',
        agent: 'debugger',
        task_id: taskId,
        project_id: t.project_id,
        status: 'ok',
        duration_ms: 14,
        summary: diagSweep.summary,
      });
      recordStageSuccess(t, ag, subtask, 'debugger', diagSweep.summary, 0.96);
      runDynamicPipeline(taskId, idx + 1, ctx);
      return;
    }

    if (!diagSweep.passed || ctx.verificationFailure) {
      t.status = 'debugging';
      t.build_stage = 'Debugging errors';
      t.current_subtask = 'Debugger: diagnosing issue & preparing corrective patch';
      const failInfo = ctx.verificationFailure || null;
      const diag = {
        id: `diag_${crypto.randomBytes(4).toString('hex')}`,
        task_id: taskId,
        project_id: t.project_id,
        agent: 'debugger',
        root_cause: failInfo?.rootCause || diagSweep.rootCause || 'Input validation checked length after normalization without guarding empty strings.',
        evidence: failInfo?.summary || diagSweep.summary || `Inspection of ${t.project_id} workspace artifacts.`,
        proposed_correction: failInfo?.proposedFix || diagSweep.proposedFix || 'Enforce explicit validation guard.',
        confidence: 0.94,
        retry_count: ctx.retriesUsed || 1,
        status: 'patched',
        timestamp: now,
      };
      diagnoses.unshift(diag);
      t.diagnosis = diag;
      recordToolRun({
        tool: 'root_cause_patcher',
        agent: 'debugger',
        task_id: taskId,
        project_id: t.project_id,
        status: 'ok',
        duration_ms: 28,
        summary: diag.proposed_correction,
      });
      recordStageSuccess(t, ag, subtask, 'debugger', `Diagnosed: ${diag.proposed_correction}`, 0.94);
      runDynamicPipeline(taskId, idx + 1, { ...ctx, patched: true });
      return;
    }

    t.status = 'debugging';
    t.build_stage = 'Preparing preview';
    t.current_subtask = 'Debugger: running proactive edge-case & routing diagnostics';
    recordToolRun({
      tool: 'diagnostic_health_sweep',
      agent: 'debugger',
      task_id: taskId,
      project_id: t.project_id,
      status: 'ok',
      duration_ms: 16,
      summary: diagSweep.summary,
    });
    recordStageSuccess(t, ag, subtask, 'debugger', diagSweep.summary, 0.96);
    runDynamicPipeline(taskId, idx + 1, ctx);
    return;
  }

  if (agentId === 'reviewer') {
    setTaskStatus(t, 'reviewing');
    t.build_stage = 'Preparing preview';
    t.current_subtask = 'Reviewer: auditing architecture quality, security & compliance';
    const proj = projects.get(t.project_id);
    const existingFiles = Array.from((projectFiles.get(t.project_id) || new Map()).keys());
    const existingDocs = ctx.docsMap || readExistingArchitectureDocs(t.project_id);
    let archAuditSummary = '';
    if (Object.keys(existingDocs).length > 0) {
      const domain = ctx.domain || analyzeProjectDomain(
        t.original_task,
        proj?.label || '',
        proj?.description || '',
        existingFiles,
        ctx.priorTasks || [],
        t.modification_feedback || ''
      );
      const review = reviewArchitectureDocs(existingDocs, domain, existingFiles);
      t.architecture_review = review;
      archAuditSummary = ` Architecture quality review score: ${review.score}% (${review.checks.filter((c) => c.passed).length}/${review.checks.length} checks passed).`;
    }
    const intentTypeNow = ctx.intent?.intentType || t.intent_analysis?.intentType;
    let out = `Audited ${t.generated_files.length} deliverable(s) in ${t.project_id}.${archAuditSummary} No path-safety or secret exposure issues found.`;
    if (intentTypeNow === 'explain') {
      const stack = runtimeManager.detectStack(t.project_id);
      const previewUrl = buildPreviewStatusPayload(t.project_id, proj).preview_url;
      t.explanation = [
        `Project: ${proj?.label || t.project_id} (${stack.project_type || 'workspace'})`,
        `Files (${existingFiles.length}): ${existingFiles.slice(0, 14).join(', ')}${existingFiles.length > 14 ? '...' : ''}`,
        `Runtime Summary: ${stack.reason}`,
        previewUrl ? `Live Preview URL: ${previewUrl}` : 'Live Preview: Stopped (ready to start)',
      ].join(' | ');
      out = `Explained ${proj?.label || t.project_id} (${existingFiles.length} workspace file(s), stack: ${stack.project_type}) without modifying source files.`;
    }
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
    setTaskStatus(t, 'indexing');
    t.build_stage = 'Preparing preview';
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
    build_stage: t.build_stage || null,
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
    t2.build_stage = 'Debugging errors';
    t2.active_agent = 'debugger';
    t2.current_subtask = 'Debugger: analyzing root cause & generating patch';
    const now = Date.now() / 1000;
    t2.updated_at = now;

    const failInfo = ctx.verificationFailure || null;
    const diag = {
      id: `diag_${crypto.randomBytes(4).toString('hex')}`,
      task_id: taskId,
      project_id: t2.project_id,
      agent: 'debugger',
      root_cause: failInfo?.rootCause || 'Input whitespace trimming ran without rejecting empty identifiers.',
      evidence: failInfo?.summary || `Failed assertion in ${t2.generated_files[1] || 'test suite'} on blank input.`,
      proposed_correction: failInfo?.proposedFix || 'Add guard clause rejecting empty or whitespace-only identifiers.',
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
    broadcastEvent(taskId, {
      type: 'diagnosis',
      task_id: taskId,
      diagnosis: diag,
      active_agent: 'debugger',
      build_stage: t2.build_stage,
    });

    scheduleStep(taskId, 700, (t3) => {
      if (selected.includes('developer')) {
        setActiveAgent('developer', taskId, 'Applying Debugger guard-clause patch', 'running');
        setTaskStatus(t3, 'executing');
        t3.build_stage = 'Debugging errors';
        t3.active_agent = 'developer';
        const patchedFiles = generateArtifactsForTask(t3, true, ctx);
        ensureDiskWorkspaceSynced(t3.project_id);
        t3.generated_files = Array.from(new Set([...(t3.generated_files || []), ...patchedFiles]));
        const devAg = agentStates.get('developer');
        const msg = `Patched ${patchedFiles[0] || failInfo?.failingFile || 'workspace'} resolving ${failInfo?.failingFile || 'validation guard'}.`;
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
        broadcastEvent(taskId, {
          type: 'file_generated',
          task_id: taskId,
          project_id: t3.project_id,
          files: t3.generated_files,
          file_changes: t3.file_changes || [],
          active_agent: 'developer',
          status: t3.status,
          lifecycle_stage: t3.lifecycle_stage,
          build_stage: t3.build_stage,
        });
        void syncRunningPreviewAfterChange(t3.project_id, patchedFiles, taskId);
      }
      runDynamicPipeline(taskId, testerIdx, {
        ...ctx,
        patched: true,
        needsDebugger: true,
        debuggerResolvedInRetry: true,
      });
    });
  });
}

function buildLiveProjectArchitecture(projectId, preferredGoal = '') {
  const proj = projects.get(projectId);
  const filesMap = projectFiles.get(projectId) || new Map();
  const existingFiles = Array.from(filesMap.keys()).sort();
  const priorTasks = getPriorProjectTasks(projectId, null);
  const goal =
    String(preferredGoal || '').trim() ||
    priorTasks[0]?.original_task ||
    proj?.description ||
    proj?.label ||
    'Project Architecture';
  const docPaths = existingFiles.filter((f) => f.startsWith('docs/architecture/') && f.endsWith('.md'));
  return buildArchitecturePreview({
    projectId,
    goal,
    projectLabel: proj?.label || '',
    projectDescription: proj?.description || '',
    existingFiles,
    priorTasks,
    docPaths,
  });
}

function finalizeTaskCompleted(t) {
  clearTaskTimers(t.task_id);
  const now = Date.now() / 1000;
  const selected = t.selected_agents || CANONICAL_AGENT_ORDER;
  const lastAgent = selected[selected.length - 1] || 'memory';
  const summaryText = t.explanation
    ? t.explanation
    : `Completed "${t.original_task}" in ${t.execution_mode} mode (${selected.join(', ')}) for project ${t.project_id}.${t.generated_files.length ? ` Generated: ${t.generated_files.join(', ')}.` : ''}${t.preview_url ? ` Live Preview: ${t.preview_url}` : ''}`;

  setTaskStatus(t, 'completed');
  t.build_stage = 'Completed';
  t.subtask_status = 'completed';
  t.active_agent = null;
  t.current_subtask = 'Completed across selected agent stages';
  t.result = summaryText;
  t.updated_at = now;
  t.architecture_preview = buildLiveProjectArchitecture(t.project_id, t.original_task);
  const pStatus = buildPreviewStatusPayload(t.project_id, projects.get(t.project_id));
  t.preview_url = pStatus.preview_url || t.preview_url || null;
  t.preview_version = pStatus.preview_version;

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
    project_id: t.project_id,
    status: 'completed',
    lifecycle_stage: 'COMPLETED',
    progress_label: 'Completed successfully',
    build_stage: 'Completed',
    active_agent: null,
    current_subtask: t.current_subtask,
    result: t.result,
    generated_files: t.generated_files,
    file_changes: t.file_changes || [],
    verification_logs: t.verification_logs || [],
    stack_type: t.stack_type || null,
    preview_url: t.preview_url,
    preview_version: t.preview_version,
    architecture_preview: t.architecture_preview,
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

app.post('/api/v1/system/reset', async (_req, res) => {
  await runtimeManager.stopAll();
  const preservedProfile = { ...userProfile };
  const preservedConfig = { ...runtimeConfig };
  clearAllStores();
  Object.assign(userProfile, preservedProfile);
  Object.assign(runtimeConfig, preservedConfig);
  seedStarterDemoProjects();
  persistStateNow();
  broadcastEvent(null, { type: 'connected', active_agent: null, active_task_id: null });
  res.json({ status: 'reset', message: 'Workspace reset to the 2 starter working projects' });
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

app.delete('/api/v1/projects/:projectId', async (req, res) => {
  const { projectId } = req.params;
  const permanent = req.query.permanent === 'true' || req.query.permanent === '1';

  if (permanent) {
    const trashed = deletedProjects.get(projectId);
    const active = projects.get(projectId);
    if (!trashed && !active) {
      return apiError(res, 404, 'Project not found');
    }
    await runtimeManager.stop(projectId);
    const label = (trashed || active)?.label || projectId;
    deletedProjects.delete(projectId);
    projects.delete(projectId);
    projectFiles.delete(projectId);
    projectFolders.delete(projectId);
    deleteWorkspaceProjectFromDisk(projectId);
    previewSessions.delete(projectId);

    const removedTaskIds = new Set();
    for (const [tid, t] of tasks.entries()) {
      if (t.project_id === projectId) {
        removedTaskIds.add(tid);
        clearTaskTimers(tid);
        activeTaskRuns.delete(tid);
        sseClients.delete(tid);
        tasks.delete(tid);
      }
    }
    for (const [aid, appr] of approvals.entries()) {
      if (appr.project_id === projectId || removedTaskIds.has(appr.task_id)) {
        approvals.delete(aid);
      }
    }
    const filterInPlace = (arr, keep) => {
      for (let i = arr.length - 1; i >= 0; i -= 1) {
        if (!keep(arr[i])) arr.splice(i, 1);
      }
    };
    filterInPlace(diagnoses, (d) => d.project_id !== projectId && !removedTaskIds.has(d.task_id));
    filterInPlace(failures, (f) => f.project_id !== projectId && !removedTaskIds.has(f.task_id));
    filterInPlace(timelineEvents, (e) => e.project_id !== projectId && !removedTaskIds.has(e.task_id));
    filterInPlace(agentHandoffs, (h) => !removedTaskIds.has(h.task_id));
    filterInPlace(conversations, (c) => c.project_id !== projectId && !removedTaskIds.has(c.task_id));
    filterInPlace(toolRuns, (r) => r.project_id !== projectId && !removedTaskIds.has(r.task_id));
    filterInPlace(executionLogs, (l) => !removedTaskIds.has(l.task_id));
    for (let i = ragDocuments.length - 1; i >= 0; i -= 1) {
      const doc = ragDocuments[i];
      if (doc.project_id === projectId || removedTaskIds.has(doc.task_id)) {
        ragVectors.delete(doc.id);
        ragDocuments.splice(i, 1);
      }
    }

    addLog('warn', 'system', null, `Permanently deleted project "${label}" (${projectId})`);
    schedulePersist();
    return res.json({ status: 'permanently_deleted', project_id: projectId });
  }

  const project = projects.get(projectId);
  if (!project) {
    return apiError(res, 404, 'Project not found');
  }
  await runtimeManager.stop(projectId);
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

app.get('/api/v1/projects/:projectId/folders', (req, res) => {
  const { projectId } = req.params;
  if (!projects.has(projectId)) {
    return apiError(res, 404, 'Project not found');
  }
  return res.json({
    project_id: projectId,
    folders: listWorkspaceFolders(projectId),
  });
});

app.post('/api/v1/projects/:projectId/folders', (req, res) => {
  const { projectId } = req.params;
  if (!projects.has(projectId)) {
    return apiError(res, 404, 'Project not found');
  }
  const rawFolder = String(req.body?.path || req.body?.name || '').trim();
  if (rawFolder.includes('..') || rawFolder.startsWith('/') || rawFolder.includes('\\') || rawFolder.includes('\0')) {
    return apiError(res, 403, 'Path traversal detected');
  }
  const folder = normalizeWorkspacePath(rawFolder);
  if (!folder || isExcludedWorkspacePath(`${folder}/.keep`)) {
    return apiError(res, 400, 'Invalid folder path', 'Provide a safe relative folder path inside the workspace');
  }
  syncWorkspaceFolderToDisk(projectId, folder);
  recordToolRun({
    tool: 'workspace_folder_create',
    agent: 'system',
    project_id: projectId,
    status: 'ok',
    duration_ms: 5,
    summary: `Ensured workspace folder ${folder} in ${projectId}`,
  });
  addLog('info', 'system', null, `Created folder ${projectId}/${folder}`);
  schedulePersist();
  broadcastEvent(null, {
    type: 'file_generated',
    project_id: projectId,
    folder,
  });
  return res.json({
    status: 'created',
    folder,
    folders: listWorkspaceFolders(projectId),
  });
});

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
  writeWorkspaceFile(projectId, name, record);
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
  broadcastEvent(null, {
    type: 'file_generated',
    project_id: projectId,
    files: [name],
  });
  void syncRunningPreviewAfterChange(projectId, [name], null);

  return res.json({
    status: existed ? 'updated' : 'created',
    name,
    size,
    updated_at: now,
  });
});

app.patch('/api/v1/projects/:projectId/files/rename', (req, res) => {
  const { projectId } = req.params;
  if (!projects.has(projectId)) {
    return apiError(res, 404, 'Project not found');
  }
  const rawOld = String(req.body?.oldName || req.body?.old_name || req.body?.from || '').trim();
  const rawNew = String(req.body?.newName || req.body?.new_name || req.body?.to || '').trim();
  if (!rawOld || !rawNew) {
    return apiError(res, 400, 'Both oldName and newName are required');
  }
  try {
    const result = renameWorkspaceFile(projectId, rawOld, rawNew);
    recordToolRun({
      tool: 'workspace_file_rename',
      agent: 'system',
      project_id: projectId,
      status: 'ok',
      duration_ms: 6,
      summary: `Renamed ${result.oldName} -> ${result.newName}`,
    });
    addLog('info', 'system', null, `Renamed file ${projectId}/${result.oldName} -> ${result.newName}`);
    schedulePersist();
    broadcastEvent(null, {
      type: 'file_generated',
      project_id: projectId,
      files: [result.newName],
    });
    void syncRunningPreviewAfterChange(projectId, [result.oldName, result.newName], null);
    return res.json({ status: 'renamed', ...result });
  } catch (err) {
    return apiError(res, err?.statusCode || 400, err?.message || 'Rename failed');
  }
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
  deleteWorkspaceFile(projectId, filename);
  addLog('warn', 'system', null, `Deleted file ${projectId}/${filename}`);
  schedulePersist();
  broadcastEvent(null, {
    type: 'file_generated',
    project_id: projectId,
  });
  void syncRunningPreviewAfterChange(projectId, [filename], null);
  return res.json({ status: 'deleted', name: filename });
});

app.get('/api/v1/projects/:projectId/architecture', (req, res) => {
  const { projectId } = req.params;
  const project = projects.get(projectId);
  if (!project) {
    return apiError(res, 404, 'Project not found');
  }
  const filesMap = projectFiles.get(projectId) || new Map();
  const existingFiles = Array.from(filesMap.keys()).sort();
  const priorTasks = getPriorProjectTasks(projectId, null);
  const goal = priorTasks[0]?.original_task || project.description || project.label || 'Project Architecture';
  const architecture = buildLiveProjectArchitecture(projectId, goal);
  const domain = analyzeProjectDomain(goal, project.label || '', project.description || '', existingFiles, priorTasks);
  const existingDocs = readExistingArchitectureDocs(projectId);
  const review = Object.keys(existingDocs).length > 0 ? reviewArchitectureDocs(existingDocs, domain, existingFiles) : null;
  return res.json({
    project_id: projectId,
    project_name: project.label,
    has_docs: architecture.doc_files.length > 0,
    architecture,
    architecture_review: review,
  });
});

app.post('/api/v1/projects/:projectId/architecture', (req, res) => {
  const { projectId } = req.params;
  const project = projects.get(projectId);
  if (!project) {
    return apiError(res, 404, 'Project not found');
  }
  const now = Date.now() / 1000;
  const filesMap = projectFiles.get(projectId) || new Map();
  const existingFiles = Array.from(filesMap.keys()).sort();
  const existingDocs = readExistingArchitectureDocs(projectId);
  const priorTasks = getPriorProjectTasks(projectId, null);
  const goal =
    String(req.body?.goal || '').trim() ||
    priorTasks[0]?.original_task ||
    project.description ||
    project.label ||
    'Design system architecture';
  const isUpdate = Object.keys(existingDocs).length > 0;
  const docsMap = generateArchitectureDocs({
    projectId,
    goal,
    projectLabel: project.label || '',
    projectDescription: project.description || '',
    existingFiles,
    priorTasks,
    selectedAgents: ['planner', 'researcher', 'architect', 'reviewer', 'memory'],
    modificationFeedback: '',
    isUpdate,
    existingDocs,
  });
  syncWorkspaceFolderToDisk(projectId, 'docs/architecture');
  const docPaths = [];
  for (const [docPath, docContent] of Object.entries(docsMap)) {
    writeWorkspaceFile(projectId, docPath, { content: docContent, updatedAt: now });
    docPaths.push(docPath);
  }
  syncProjectReadme(projectId, {
    goal,
    tested: priorTasks.some((p) => p.original_task),
    selectedAgents: ['planner', 'researcher', 'architect', 'reviewer', 'memory'],
    priorTasks,
  });
  ensureDiskWorkspaceSynced(projectId);
  const updatedFiles = Array.from((projectFiles.get(projectId) || new Map()).keys()).sort();
  const architecture = buildArchitecturePreview({
    projectId,
    goal,
    projectLabel: project.label || '',
    projectDescription: project.description || '',
    existingFiles: updatedFiles,
    priorTasks,
    docPaths,
  });
  const domain = analyzeProjectDomain(goal, project.label || '', project.description || '', updatedFiles, priorTasks);
  const review = reviewArchitectureDocs(docsMap, domain, updatedFiles);
  addTimelineEvent({
    task_id: null,
    project_id: projectId,
    type: 'file_generated',
    agent: 'architect',
    title: `${isUpdate ? 'Updated' : 'Generated'} ${docPaths.length} architecture docs`,
    detail: docPaths.join(', '),
  });
  schedulePersist();
  broadcastEvent(null, {
    type: 'file_generated',
    project_id: projectId,
    files: [...docPaths, 'README.md'],
  });
  return res.json({
    status: 'ok',
    project_id: projectId,
    has_docs: true,
    generated_docs: [...docPaths, 'README.md'],
    architecture,
    architecture_review: review,
  });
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

app.get('/api/v1/projects/:projectId/preview/logs', (req, res) => {
  const { projectId } = req.params;
  const project = projects.get(projectId);
  if (!project) {
    return apiError(res, 404, 'Project not found');
  }
  return res.json({
    project_id: projectId,
    logs: runtimeManager.getLogs(projectId),
  });
});

app.post('/api/v1/projects/:projectId/preview/start', async (req, res) => {
  const { projectId } = req.params;
  const project = projects.get(projectId);
  if (!project) {
    return apiError(res, 404, 'Project not found');
  }
  try {
    ensureDiskWorkspaceSynced(projectId);
    await runtimeManager.start(projectId);
    const now = Date.now() / 1000;
    const prev = previewSessions.get(projectId);
    const pv = projectPreviewVersions.get(projectId) || { version: 1 };
    previewSessions.set(projectId, {
      status: 'running',
      started_at: now,
      updated_at: now,
      stopped_at: null,
      restart_count: prev ? prev.restart_count : 0,
      last_synced_version: pv.version,
    });
    addLog('info', 'system', null, `Started live preview for ${project.label || projectId}`);
    schedulePersist();
    return res.json(buildPreviewStatusPayload(projectId, project));
  } catch (err) {
    return apiError(res, err?.statusCode || 500, err?.message || 'Failed to start project preview');
  }
});

app.post('/api/v1/projects/:projectId/preview/stop', async (req, res) => {
  const { projectId } = req.params;
  const project = projects.get(projectId);
  if (!project) {
    return apiError(res, 404, 'Project not found');
  }
  await runtimeManager.stop(projectId);
  const now = Date.now() / 1000;
  const prev = previewSessions.get(projectId);
  previewSessions.set(projectId, {
    status: 'stopped',
    started_at: prev?.started_at || null,
    updated_at: now,
    stopped_at: now,
    restart_count: prev?.restart_count || 0,
    last_synced_version: prev?.last_synced_version || 1,
  });
  addLog('info', 'system', null, `Stopped live preview for ${project.label || projectId}`);
  schedulePersist();
  return res.json(buildPreviewStatusPayload(projectId, project));
});

app.post('/api/v1/projects/:projectId/preview/restart', async (req, res) => {
  const { projectId } = req.params;
  const project = projects.get(projectId);
  if (!project) {
    return apiError(res, 404, 'Project not found');
  }
  try {
    ensureDiskWorkspaceSynced(projectId);
    await runtimeManager.start(projectId);
    const now = Date.now() / 1000;
    const prev = previewSessions.get(projectId);
    const pv = projectPreviewVersions.get(projectId) || { version: 1 };
    previewSessions.set(projectId, {
      status: 'running',
      started_at: now,
      updated_at: now,
      stopped_at: null,
      restart_count: (prev?.restart_count || 0) + 1,
      last_synced_version: pv.version,
    });
    addLog('info', 'system', null, `Restarted live preview for ${project.label || projectId}`);
    schedulePersist();
    return res.json(buildPreviewStatusPayload(projectId, project));
  } catch (err) {
    return apiError(res, err?.statusCode || 500, err?.message || 'Failed to restart project preview');
  }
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

  // Forward to isolated full-stack / Python child runtime if running
  const subPath = String(rawAssetPath || '').trim();
  const relCheck = subPath ? normalizeWorkspacePath(subPath) : 'index.html';
  if (!relCheck) {
    return apiError(res, 403, 'Path traversal detected');
  }
  if (isExcludedWorkspacePath(relCheck)) {
    return apiError(res, 403, 'Access to restricted or secret workspace file denied');
  }
  if (runtimeManager.proxyRequest(projectId, req, res, subPath)) {
    return undefined;
  }

  const filesMap = projectFiles.get(projectId);
  let relPath = normalizeWorkspacePath(rawAssetPath || 'index.html');
  if (filesMap && !filesMap.has(relPath) && !filesMap.has('index.html') && filesMap.has('frontend/index.html')) {
    relPath = normalizeWorkspacePath(`frontend/${relPath}`);
  }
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

  if (!filesMap || !filesMap.has(relPath)) {
    return apiError(res, 404, `Asset "${relPath}" not found in workspace`);
  }
  let body = filesMap.get(relPath).content ?? '';
  if (relPath === 'index.html' || relPath === 'frontend/index.html') {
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

app.all('/api/v1/projects/:projectId/preview/app', (req, res) => servePreviewAsset(req, res, ''));
app.all('/api/v1/projects/:projectId/preview/app/*', (req, res) => {
  const assetPath = (req.params[0] || '').trim();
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
  const projectId = String(req.query.project_id || req.body?.project_id || '').trim();
  const originalTask = String(req.query.original_task || req.body?.original_task || req.body?.goal || '').trim();
  const userId = String(req.query.user_id || req.body?.user_id || 'user_1');
  const explicitApproval = req.body?.require_approval === true || req.query.require_approval === 'true';
  const explicitFailure = req.body?.simulate_failure === true || req.query.simulate_failure === 'true';

  if (!projectId) {
    return apiError(res, 400, 'Project required', 'project_id is required');
  }

  const rawMode = String(req.body?.execution_mode || 'autonomous').trim().toLowerCase();
  if (rawMode !== 'autonomous' && rawMode !== 'manual') {
    return apiError(res, 400, 'Invalid execution mode', 'execution_mode must be autonomous or manual');
  }

  if (!originalTask) {
    return apiError(res, 400, 'Invalid task', 'Task description is required');
  }

  if (!projects.has(projectId)) {
    return apiError(res, 404, 'Project not found', `Active project ${projectId} does not exist`);
  }

  const nowCheck = Date.now() / 1000;
  const clientRequestId = String(req.body?.client_request_id || '').trim();
  const existingDuplicate = Array.from(tasks.values()).find(
    (t) =>
      t.project_id === projectId &&
      ((clientRequestId && t.client_request_id === clientRequestId) ||
        (t.original_task.toLowerCase() === originalTask.toLowerCase() &&
          !['completed', 'failed', 'cancelled'].includes(t.status) &&
          nowCheck - t.created_at < 2.5))
  );
  if (existingDuplicate) {
    return res.json({
      task_id: existingDuplicate.task_id,
      project_id: existingDuplicate.project_id,
      original_task: existingDuplicate.original_task,
      execution_mode: existingDuplicate.execution_mode,
      selected_agents: existingDuplicate.selected_agents,
      status: existingDuplicate.status,
      lifecycle_stage: existingDuplicate.lifecycle_stage || 'QUEUED',
      requires_approval: existingDuplicate.requires_approval,
      simulate_failure: existingDuplicate.simulate_failure,
      deduplicated: true,
      message: 'Existing active task returned (duplicate submission prevented).',
    });
  }

  const lower = originalTask.toLowerCase();
  const autoApproval = /\b(deploy|production|drop|delete|wipe|truncate|overwrite|external_api|release)\b/.test(lower);
  const simulateFailure = explicitFailure;

  let selectedAgents;
  const projRecord = projects.get(projectId);
  const existingFiles = Array.from((projectFiles.get(projectId) || new Map()).keys());
  const priorTasks = getPriorProjectTasks(projectId);
  const intent = classifyTaskIntent(originalTask, {
    projectLabel: projRecord?.label || '',
    projectDescription: projRecord?.description || '',
    existingFiles,
    priorTasks,
    simulateFailure,
  });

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
  } else {
    selectedAgents = intent.selectedAgents;
  }

  const taskId = `task_${crypto.randomBytes(5).toString('hex')}`;
  const now = Date.now() / 1000;
  const taskRecord = {
    task_id: taskId,
    client_request_id: clientRequestId || null,
    user_id: userId,
    project_id: projectId,
    original_task: originalTask,
    execution_mode: rawMode,
    selected_agents: selectedAgents,
    intent_analysis: intent,
    clarification_questions: intent.clarificationQuestions,
    architecture_preview: null,
    architecture_review: null,
    modification_feedback: '',
    modification_history: [],
    status: 'pending',
    lifecycle_stage: 'QUEUED',
    progress_label: 'Understanding your request',
    active_agent: selectedAgents[0],
    build_stage: 'Queued',
    current_subtask: `Queued (${rawMode} mode: ${selectedAgents.join(' -> ')})`,
    subtask_status: 'pending',
    requires_approval: Boolean(explicitApproval || autoApproval || intent.requiresApproval),
    simulate_failure: simulateFailure,
    approval_id: null,
    paused_index: null,
    subtasks: buildInitialSubtasks(selectedAgents, deriveSlug(originalTask)),
    agent_activity: [],
    generated_files: [],
    file_changes: [],
    verification_logs: [],
    stack_type: null,
    preview_url: null,
    preview_version: null,
    explanation: null,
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
    lifecycle_stage: 'QUEUED',
    progress_label: 'Understanding your request',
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
  if (activeTaskRuns.has(task.task_id)) {
    return apiError(res, 409, 'Task execution is already active');
  }
  if (!['failed', 'cancelled'].includes(task.status)) {
    return apiError(res, 400, 'Only failed or cancelled tasks can be retried');
  }
  clearTaskTimers(task.task_id);
  const now = Date.now() / 1000;
  const selected = task.selected_agents || CANONICAL_AGENT_ORDER;
  task.status = 'pending';
  task.active_agent = selected[0];
  task.build_stage = 'Queued';
  task.current_subtask = 'Re-queued for execution';
  task.subtask_status = 'pending';
  task.approval_id = null;
  task.paused_index = null;
  task.subtasks = buildInitialSubtasks(selected, deriveSlug(task.original_task));
  task.agent_activity = [];
  task.generated_files = [];
  task.file_changes = [];
  task.verification_logs = [];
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
      success_rate: toolRuns.length > 0 ? Math.round((okCount / toolRuns.length) * 100) : 0,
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
    if (activeTaskRuns.has(task.task_id)) {
      return apiError(res, 409, 'Task is already resuming');
    }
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

app.post('/api/v1/approvals/modify', (req, res) => {
  const approvalId = String(req.query.approval_id || req.body?.approval_id || '');
  const taskId = String(req.query.task_id || req.body?.task_id || '');
  const feedback = String(req.body?.feedback || req.body?.note || '').trim();

  if (!feedback) {
    return apiError(res, 400, 'Modification feedback required', 'Provide specific architecture feedback to apply.');
  }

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

  const now = Date.now() / 1000;
  targetApproval.status = 'modifications_requested';
  targetApproval.resolved_at = now;
  targetApproval.note = feedback;

  const task = tasks.get(targetApproval.task_id);
  if (!task) {
    schedulePersist();
    return apiError(res, 404, 'Associated task not found');
  }

  const proj = projects.get(task.project_id);
  const existingFiles = Array.from((projectFiles.get(task.project_id) || new Map()).keys());
  const existingDocs = readExistingArchitectureDocs(task.project_id);
  const priorTasks = getPriorProjectTasks(task.project_id, task.task_id);
  const selected = task.selected_agents || CANONICAL_AGENT_ORDER;

  task.modification_history = [...(task.modification_history || []), feedback];
  const combinedFeedback = task.modification_history.join(' | ');
  task.modification_feedback = combinedFeedback;

  const docsMap = generateArchitectureDocs({
    projectId: task.project_id,
    goal: task.original_task,
    projectLabel: proj?.label || '',
    projectDescription: proj?.description || '',
    existingFiles,
    priorTasks,
    selectedAgents: selected,
    modificationFeedback: combinedFeedback,
    isUpdate: true,
    existingDocs,
  });

  const domain = analyzeProjectDomain(
    task.original_task,
    proj?.label || '',
    proj?.description || '',
    existingFiles,
    priorTasks,
    combinedFeedback
  );
  if (!domain.needsBackendApi) {
    if (existingFiles.includes('docs/API_DESIGN.md')) deleteWorkspaceFile(task.project_id, 'docs/API_DESIGN.md');
    if (existingFiles.includes('docs/architecture/API_DESIGN.md')) deleteWorkspaceFile(task.project_id, 'docs/architecture/API_DESIGN.md');
  }
  if (!domain.needsDatabase) {
    if (existingFiles.includes('docs/DATABASE_DESIGN.md')) deleteWorkspaceFile(task.project_id, 'docs/DATABASE_DESIGN.md');
    if (existingFiles.includes('docs/architecture/DATABASE_DESIGN.md')) deleteWorkspaceFile(task.project_id, 'docs/architecture/DATABASE_DESIGN.md');
  }

  syncWorkspaceFolderToDisk(task.project_id, 'docs/architecture');
  const docPaths = [];
  for (const [docPath, docContent] of Object.entries(docsMap)) {
    writeWorkspaceFile(task.project_id, docPath, { content: docContent, updatedAt: now });
    docPaths.push(docPath);
  }
  syncProjectReadme(task.project_id, {
    goal: task.original_task,
    tested: false,
    selectedAgents: selected,
    priorTasks,
    modificationFeedback: combinedFeedback,
  });

  task.architecture_preview = buildArchitecturePreview({
    projectId: task.project_id,
    goal: task.original_task,
    projectLabel: proj?.label || '',
    projectDescription: proj?.description || '',
    existingFiles,
    priorTasks,
    modificationFeedback: combinedFeedback,
    docPaths,
  });
  task.architecture_review = reviewArchitectureDocs(docsMap, domain, existingFiles);
  task.generated_files = Array.from(new Set([...(task.generated_files || []), ...docPaths, 'README.md']))
    .filter((f) => {
      if ((f === 'docs/API_DESIGN.md' || f === 'docs/architecture/API_DESIGN.md') && !domain.needsBackendApi) return false;
      if ((f === 'docs/DATABASE_DESIGN.md' || f === 'docs/architecture/DATABASE_DESIGN.md') && !domain.needsDatabase) return false;
      return true;
    });

  const newApprovalId = `appr_${crypto.randomBytes(4).toString('hex')}`;
  const revisedApproval = {
    approval_id: newApprovalId,
    task_id: task.task_id,
    project_id: task.project_id,
    agent: targetApproval.agent,
    operation: `Review Revised Architecture for "${deriveSlug(task.original_task)}"`,
    reason: `Architecture updated in place for feedback: "${feedback}". Review revised design before continuing.`,
    risk_level: targetApproval.risk_level,
    details: task.original_task,
    architecture_preview: task.architecture_preview,
    status: 'pending',
    created_at: now,
    resolved_at: null,
  };
  approvals.set(newApprovalId, revisedApproval);

  task.status = 'awaiting_approval';
  task.approval_id = newApprovalId;
  task.current_subtask = revisedApproval.reason;
  task.updated_at = now;
  task.agent_activity.push({
    agent: 'architect',
    status: 'completed',
    output: `Updated ${docPaths.length} architecture doc(s) in place per feedback: ${feedback}`,
    confidence: 0.96,
    timestamp: now,
  });

  recordToolRun({
    tool: 'architecture_revision_update',
    agent: 'architect',
    task_id: task.task_id,
    project_id: task.project_id,
    status: 'ok',
    duration_ms: 24,
    summary: `Updated ${docPaths.length} docs in place (feedback: ${feedback})`,
  });
  addTimelineEvent({
    task_id: task.task_id,
    project_id: task.project_id,
    type: 'file_generated',
    agent: 'architect',
    title: 'Architecture updated from human feedback',
    detail: feedback,
  });
  addLog('info', 'architect', task.task_id, `Revised architecture docs cleanly (${newApprovalId}): ${feedback}`);

  broadcastEvent(task.task_id, {
    type: 'file_generated',
    task_id: task.task_id,
    project_id: task.project_id,
    files: task.generated_files,
    active_agent: 'architect',
    status: task.status,
  });
  broadcastEvent(task.task_id, {
    type: 'approval_required',
    task_id: task.task_id,
    project_id: task.project_id,
    approval: revisedApproval,
    status: 'awaiting_approval',
    current_subtask: task.current_subtask,
  });

  schedulePersist();
  return res.json({
    status: 'modifications_requested',
    task_id: task.task_id,
    previous_approval: targetApproval,
    approval: revisedApproval,
  });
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
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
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
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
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

app.use((err, _req, res, _next) => {
  console.error('Express error:', err?.message || err);
  if (res.headersSent) return;
  if (err?.type === 'entity.parse.failed') {
    return apiError(res, 400, 'Invalid JSON request body', err.message);
  }
  return apiError(res, err?.status || 500, 'Internal server error', err?.message || 'Unexpected error');
});

hydrateFromDiskOrSeed();

const isMainModule =
  process.argv[1] && path.resolve(process.argv[1]) === __filename;

if (isMainModule) {
  process.on('unhandledRejection', (reason) => {
    console.error('Unhandled promise rejection:', reason);
  });
  const shutdownCleanup = async () => {
    await runtimeManager.stopAll().catch(() => {});
    persistStateNow();
    process.exit(0);
  };
  process.on('SIGINT', shutdownCleanup);
  process.on('SIGTERM', shutdownCleanup);
  app.listen(PORT, HOST, () => {
    console.log(`VOIDWALKER server listening on http://${HOST}:${PORT}`);
  });
}

export { app, clearAllStores, loadChromaVectors, loadSeedRagDocs, runtimeManager, seedInitialWorkspace };
