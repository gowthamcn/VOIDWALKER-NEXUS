# VOIDWALKER

**Think. Plan. Collaborate. Execute. Evolve.**

VOIDWALKER is an autonomous multi-agent AI software engineering and application-building platform. From natural-language prompts submitted per project, VOIDWALKER interprets intent, selects and coordinates specialized agents, synthesizes full-stack or frontend applications, generates interactive system architecture documentation, runs isolated live previews, and iteratively modifies or repairs existing workspaces in place.

---

## Core Capabilities

- **Autonomous Multi-Agent Orchestration**: Coordinates `planner`, `researcher`, `architect`, `developer`, `tester`, `debugger`, `reviewer`, and `memory` agents in autonomous or manually selected execution modes with optional human approval gates (`awaiting_approval` with approve, reject, and in-place architecture modification).
- **Natural-Language Intent & Requirement Engine**: Understands creation, modification, UI refinement, bug-fixing, architecture planning, explanation (`EXPLAIN`), test (`TEST`), and runtime launch (`RUN`) prompts using a hybrid Ollama LLM + deterministic heuristic classifier (`CREATE`, `MODIFY`, `FIX`, `IMPROVE`, `EXPLAIN`, `RUN`, `TEST`, `DELETE`, `CONFIGURE`, `FOLLOW-UP`).
- **Full-Stack & Static App Synthesis**: Builds standalone HTML/CSS/JS applications as well as Node.js + SQLite full-stack web apps (`backend/`, `database/schema.sql`, `frontend/`, `tests/`) with real verification and automated self-repair on syntax or routing defects.
- **Automatic Project Architecture Generation & Viewer**:
  - Automatically populates live project architecture on task completion (`Tasks` page) and provides an interactive `Architecture` panel on the `Projects` page.
  - Displays layered system flow, tech stack metadata, module responsibilities, API contracts, copyable Mermaid diagrams (`System Topology`, `Components`, `Sequence Flow`, `ER Diagram`, `Deployment`), and workspace file links.
  - Generates and syncs `docs/architecture/*.md` and project `README.md` files on demand via `POST /api/v1/projects/:projectId/architecture`.
- **Isolated Live Preview & Hot Sync**: Launches static and full-stack apps inside isolated sandboxed previews with reverse-proxied API/asset serving, runtime log streaming, automatic reload (`preview_version` & `preview_updated` SSE), and persistent SQLite data across iterative edits.
- **Workspace File Management & Export**: Supports nested folder creation, file creation/editing/renaming with path-traversal protection, binary asset handling, and verified `.zip` archive export.
- **Real-Time Observability & Memory**: Streams live task and global SSE events (`status_update`, `agent_handoff`, `file_generated`, `preview_updated`), maintains timeline history, and indexes project knowledge for RAG retrieval.

---

## Technology Stack

- **Web Control Plane & API Gateway**: Node.js (`>=20`), Express, Server-Sent Events (SSE)
- **Frontend UI**: React 18, TypeScript, Vite, Tailwind CSS, TanStack React Query, React Router
- **Python Agent & Orchestration Runtime**: Python `>=3.11`, FastAPI, Uvicorn, Pydantic / `pydantic-settings`, LangGraph, `langchain-core`, `langchain-ollama`
- **Local / Optional LLM Inference**: Ollama (default `qwen3:4b`, embeddings `nomic-embed-text`) with deterministic local fallbacks when an inference server is absent
- **Generated App Runtimes & Persistence**: Node.js (`http` + `node:sqlite`), Vanilla HTML/CSS/JS, JSON & SQLite workspace persistence
- **Testing & Tooling**: Node Test Runner (`node --test`), Python `unittest` / `pytest`, TypeScript (`tsc`), `oxlint`, Ruff

---

## Repository Structure

```text
.
├── server.js                    # Main Express server, task lifecycle, SSE streams & preview proxy
├── server-architecture.mjs      # NL intent classification, architecture modeling & Mermaid/doc synthesis
├── server-builder.mjs           # Full-stack & static workspace generator
├── server-editor.mjs            # Surgical marker-based workspace editor & defect self-repair
├── server-runtime.mjs           # Isolated Live Preview process & proxy manager
├── server-verifier.mjs          # Workspace verification & test runner
├── frontend/                    # React + TypeScript + Tailwind SPA (Dashboard, Projects, Tasks, Timeline, Agents, Approvals, Memory)
│   └── src/
│       ├── components/          # ArchitecturePanel, AgentPipelineBar, SharedUi, Icons
│       ├── pages/               # DashboardPage, ProjectsPage, TasksPage, AgentsPage, TimelinePage, ApprovalsPage, MemoryPage
│       └── services/api.ts      # Typed REST & SSE API client
├── src/voidwalker/              # Python FastAPI + LangGraph orchestration & architecture engine
├── docs/platform/               # Platform audit, architecture, and implementation documentation
├── tests/
│   ├── server.test.mjs          # Node.js API & end-to-end orchestration integration tests
│   └── test_voidwalker.py       # Python unit tests
├── package.json                 # Node scripts & workspace configuration
├── pyproject.toml               # Python package & test configuration
└── .env.example                 # Environment variable template (no secrets)
```

---

## Getting Started

### Prerequisites

- **Node.js** 20+ and **npm**
- **Python** 3.11+ (for the Python orchestration module and test suite)
- *(Optional)* **Ollama** running locally on `http://127.0.0.1:11434` with `qwen3:4b`

### Setup & Run

```bash
# 1. Install Node dependencies (root + frontend workspace)
npm install

# 2. Configure environment variables (optional overrides)
cp .env.example .env

# 3. Build the React frontend
npm run build

# 4. Start VOIDWALKER on port 3000
npm start
```

Open `http://127.0.0.1:3000` in your browser.

---

## Verification & Testing

```bash
# Syntax & lint checks
npm run lint
npm --workspace=frontend exec tsc -- --noEmit

# Node.js end-to-end integration test suite
node --test tests/server.test.mjs

# Python unit tests
python3 -m unittest tests/test_voidwalker.py
```

---

## Key Platform API Endpoints

- `GET /api/v1/health` — Platform runtime and environment health status
- `GET /api/v1/projects`, `POST /api/v1/projects`, `DELETE /api/v1/projects/:projectId` — Project lifecycle and trash/restore management
- `GET /api/v1/projects/:projectId/files`, `POST /api/v1/projects/:projectId/files`, `PATCH /api/v1/projects/:projectId/files/rename`, `GET /api/v1/projects/:projectId/export` — Workspace file browser and ZIP export
- `GET /api/v1/projects/:projectId/architecture`, `POST /api/v1/projects/:projectId/architecture` — Live project architecture inspection & Markdown documentation sync
- `POST /api/v1/projects/:projectId/preview/start|stop|restart`, `GET /api/v1/projects/:projectId/preview/status|logs`, `ALL /api/v1/projects/:projectId/preview/app/*` — Isolated Live Preview runtime & proxy
- `GET /api/v1/tasks`, `POST /api/v1/tasks`, `GET /api/v1/tasks/:taskId`, `GET /api/v1/tasks/:taskId/events` — Autonomous/manual task execution and SSE progress streaming
- `POST /api/v1/approvals/approve|reject|modify` — Human-in-the-loop approval and architecture revision endpoints

---

## Security & Workspace Safety

- No secrets or API keys are hardcoded; `.env` is ignored and `.env.example` provides safe defaults.
- All file, folder, rename, and export endpoints enforce strict project-workspace path confinement against directory traversal.
- Subprocesses run with `shell: false` and explicit argument arrays.
