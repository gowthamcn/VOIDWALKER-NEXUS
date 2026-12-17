# VOIDWALKER — Complete Demonstration Report & Sample Test Data

## 1. Executive Summary

**VOIDWALKER** is an autonomous multi-agent AI orchestration platform that turns a high-level user objective into planned subtasks, architectural decisions, working source code, automated tests, quality reviews, and persistent project knowledge inside isolated project workspaces.

Rather than functioning as a single-prompt chatbot, VOIDWALKER coordinates **eight specialized agents** across an interconnected workflow:

```text
USER OBJECTIVE
  -> Planner (objective decomposition & task plan)
  -> Researcher (requirements & existing project knowledge retrieval)
  -> Architect (component & storage design)
  -> Developer (source code & artifact generation)
  -> Tester (verification & test suite execution)
  -> [Debugger — triggered automatically only if a test/check fails]
  -> Reviewer (quality, validation & standards review)
  -> Memory (long-term project knowledge storage & recall)
  -> FINAL DELIVERABLE
```

---

## 2. System Architecture & Runtime Modes

| Layer | Technology / Details |
| :--- | :--- |
| **Frontend UI** | React + TypeScript + Vite + Tailwind CSS (`frontend/`) with 9 interconnected pages |
| **Orchestration Engine (Python)** | FastAPI + LangGraph `StateGraph` (11 nodes) + 8 Agents (`src/voidwalker/`) |
| **Local LLM & Embeddings** | Ollama `qwen3:4b` (reasoning/generation) + `nomic-embed-text` (768-dim vector memory) |
| **Persistence** | SQLite (WAL mode in `data/voidwalker.db`) + JSON vector store (`chroma/`) + atomic JSON state (`data/voidwalker-state.json`) in Express preview (`server.js`) |
| **Workspace Isolation** | Project-scoped directories under `workspaces/<project_id>/` with strict path-traversal protection and ZIP export |
| **User Profile & Preferences** | Persistent `/api/v1/profile` & `/api/v1/config` endpoints across both Express (`:3000`) and FastAPI (`:8002`) |

> **Note for Live Demo:** In the hosted web preview (`server.js` on port `3000`), all workspace, task, approval, timeline, memory, and profile workflows run live with full persistence. When running locally with Ollama (`qwen3:4b` + `nomic-embed-text`) and FastAPI (`uvicorn voidwalker.api:app --port 8002`), VOIDWALKER executes the full LangGraph + Ollama backend pipeline.

---

## 3. Interconnected Pages & Navigation Map

Every page in the application links directly to related context using deep-link URL parameters:

| Page | Route | Key Features & Cross-Page Connections |
| :--- | :--- | :--- |
| **Overview** | `/` | Workspace, Task, and Saved Note summary cards link to `/projects`, `/tasks`, `/memory`; pending approval banner links to `/approvals`; agent cards link to `/agents?agent=<id>`; quick actions link to `/tasks` and `/projects` |
| **Projects** | `/projects` | Create, inspect, edit, download, ZIP-export, soft-delete, or restore projects; each project card & file browser links directly to `/tasks?project=<id>`, `/timeline?project=<id>`, and `/memory?project=<id>` |
| **Tasks** | `/tasks` | Submit tasks in **Autonomous** or **Manual** agent-subset mode with optional Approval Gate; live `Agent Workflow` bar links to `/agents?agent=<id>`; Project links to `/projects?project=<id>`; Activity Log links to `/timeline?project=<id>&task=<id>`; Referenced Knowledge links to `/memory?project=<id>`; Issues link to `/debugging`; Approval Gate links to `/approvals`; Generated files open directly in `/projects?project=<id>&file=<name>` |
| **Agents** | `/agents` | Inspect all 8 agents (`?agent=<id>`); switch between Autonomous and Manual launch (`Run in Task Runner`); `Run Task with <Agent>` pre-selects that agent in `/tasks?mode=manual&agents=<id>`; `Agent Timeline` & handoffs link to `/timeline` and `/tasks` |
| **Timeline** | `/timeline` | Filter chronological execution events by Project, Task, Agent, Event Type, and Order (`?project=&task=&agent=&type=&order=`); every event links to `/agents?agent=`, `/projects?project=`, and `/tasks?task=` |
| **Approvals** | `/approvals` | Authorize or reject gated tasks with optional reviewer notes; links directly to `/agents?agent=`, `/projects?project=`, `/tasks?task=`, and `/timeline?task=` |
| **Memory** | `/memory` | Semantic search across saved notes filtered by Agent, Category, and Project (`?project=<id>`); add/delete project knowledge notes; view task memory summaries linking to `/projects`, `/agents`, and `/tasks` |
| **Issue Recovery** | `/debugging` | Review detected errors, root causes, evidence, and applied fixes with links to `/agents`, `/projects`, `/tasks`, and `/timeline` |
| **Settings** | `/settings` | **Profile Details** (`#profile`: Name, Email, Role, Organization, Bio synced with the top header account link), **Deleted Workspaces Trash** (`#trash`: restore or permanently delete projects), **Reset Workspace Data**, and **Advanced Preferences** (Temperature, Max Auto-Retries, Context Notes Count) |

---

## 4. Step-by-Step Faculty Demonstration Script (8–10 Minutes)

### Minute 0–1: Overview & Profile Setup
1. Open **Overview** (`/`) and point out the clean summary metrics (`Workspaces`, `Tasks`, `Saved Notes`) and the 8-agent capability lineup.
2. Click the user profile pill (`Dhruva Devaiah`) in the top-right header to jump straight to **Settings -> Profile Details** (`/settings#profile`).
3. Update Role/Organization (or verify pre-filled email `dhruvadevaiahpm@gmail.com`) and click **Save Profile** — show that the header updates immediately and persists across page refreshes.

### Minute 1–3: Create a Workspace & Seed Project Memory
1. Go to **Projects** (`/projects`), click **New Project**, and enter Sample Project #1 (`Campus Attendance Tracker`).
2. Click **Memory** on the new project card (routes to `/memory?project=<id>`).
3. Add Sample Knowledge Note #1 (`Use SHA-256 salted password hashing and parameterized SQLite queries for all attendance endpoints.`).
4. Explain how VOIDWALKER's `Researcher` and `Architect` agents will retrieve this convention automatically during task execution.

### Minute 3–5: Autonomous Multi-Agent Execution & Generated Files
1. Click **Projects** -> **Run Task** (routes to `/tasks?project=<id>`).
2. Paste Sample Task #1 (*Build a Student Attendance Management System...*) with **Autonomous** mode selected and click **Start Execution**.
3. Show the live **Agent Workflow** bar switching through `Planner -> Researcher -> Architect -> Developer -> Tester -> Reviewer -> Memory` (`Debugger` skipped cleanly because tests pass).
4. Point out **Referenced Knowledge** (showing the saved note retrieved!), **Activity Log**, and **Generated files**.
5. Click `student_attendance.py` to jump straight into **Projects -> Workspace File Browser**, inspect the generated SQLite + CLI/app Python code, and click **Export ZIP** to download the full deliverable bundle.

### Minute 5–7: Human-in-the-Loop Approval Gate
1. Submit Sample Task #2 (*Deploy student attendance database migration to production*) on **Tasks** (`/tasks`), or toggle **Require approval before applying changes**.
2. Observe execution pause at `awaiting_approval`. Click **Open Approvals** (`/approvals`).
3. Review the risk reason (`production / deploy` gate), add an operator note (`Approved after schema check`), and click **Approve** (or test **Reject** on Sample Task #3 to demonstrate safe blocking).
4. Watch the task resume through `Developer -> Tester -> Reviewer -> Memory` and reach `completed`.

### Minute 7–8.5: Manual Agent Selection & Timeline Audit
1. Open **Agents** (`/agents`), click **Architect** to inspect its latest output, then click **Run Task with Architect** (or switch to **Manual** mode and select `Planner` + `Architect` + `Reviewer`).
2. Run Sample Task #4 (*Design REST API contract and database ER schema for Campus Library*).
3. Open **Timeline** (`/timeline`) to show the complete chronological audit trail filtered by project, task, or agent.

### Minute 8.5–10: Trash Recovery & Final Wrap-Up
1. In **Projects**, move a temporary test project to Trash, navigate to **Settings -> Deleted Workspaces** (`/settings#trash`), and click **Restore** to prove non-destructive safety.
2. Summarize the test suite results and architectural highlights.

---

## 5. Sample Test Data Pack (Copy-Paste Ready)

### A. Sample Profile Details (`/settings#profile`)
- **Full Name:** `Dhruva Devaiah`
- **Email:** `dhruvadevaiahpm@gmail.com`
- **Role:** `Project Lead`
- **Organization:** `VOIDWALKER Studio`
- **Bio:** `Final-year engineering demonstration of autonomous multi-agent task orchestration, RAG knowledge reuse, and human-in-the-loop safety gates.`

### B. Sample Projects (`/projects`)
1. **Name:** `Campus Attendance Tracker`
   - **Description:** `SQLite-backed student registration, teacher login, daily attendance marking, and attendance rate reporting.`
2. **Name:** `Smart Library Kiosk`
   - **Description:** `Book catalog, member check-in/check-out tracking, overdue fee calculation, and unit tests.`
3. **Name:** `Course Feedback Portal`
   - **Description:** `Departmental course evaluation API with anonymized rating summaries and CSV export.`

### C. Sample Knowledge Notes (`/memory`)
1. **Category:** `Conventions` | **Target Agent:** `Architect`
   > `All student and teacher credentials must use salted SHA-256 hashing; never store plaintext passwords in SQLite.`
2. **Category:** `Architecture` | **Target Agent:** `Developer`
   > `Keep SQLite access parameterized and enable WAL mode for concurrent reads across attendance reports.`
3. **Category:** `Conventions` | **Target Agent:** `Planner`
   > `Every backend feature deliverable must include an automated unittest or pytest verification file.`
4. **Category:** `Memory` | **Target Agent:** `Researcher`
   > `Attendance percentage reports should round to 2 decimal places and handle zero-session students without division-by-zero errors.`

### D. Sample Task Prompts (`/tasks`)
1. **Autonomous Full-Stack Build (Core Demo):**
   - Mode: `Autonomous` | Require Approval: `Off`
   - Objective:
     > `Build a Student Attendance Management System with teacher login, student registration, daily attendance marking, SQLite storage, and unit tests`
   - Expected Outcome: Generates `student_attendance.py` + `test_student_attendance.py`, retrieves saved attendance notes, passes verification, skips Debugger.
2. **Approval Gate — Approve Flow:**
   - Mode: `Autonomous` | Require Approval: `Off` (automatically gated by keyword `production` / `deploy`)
   - Objective:
     > `Deploy student attendance database schema and summary service to production`
   - Expected Outcome: Pauses at `awaiting_approval` -> appears on `/approvals` -> resumes & completes after clicking **Approve**.
3. **Approval Gate — Reject Flow:**
   - Mode: `Autonomous`
   - Objective:
     > `Drop legacy attendance archive table before migration`
   - Expected Outcome: Pauses at `awaiting_approval` -> clicking **Reject** halts execution cleanly and records the rejection decision in Approval History & Timeline.
4. **Manual Subset Mode (Fast Targeted Review):**
   - Mode: `Manual` | Selected Agents: `Planner`, `Architect`, `Reviewer`
   - Objective:
     > `Design REST API endpoints, SQLite schema, and validation rules for the Smart Library Kiosk`
   - Expected Outcome: Executes *only* `planner -> architect -> reviewer`, bypassing code generation & testing.
5. **Cross-Project Knowledge Reuse:**
   - Project: `Course Feedback Portal` | Mode: `Autonomous`
   - Objective:
     > `Implement an anonymous course evaluation collector with parameterized SQLite queries and automated tests`
   - Expected Outcome: Displays saved `Conventions` notes in **Referenced Knowledge** and applies parameterized SQLite patterns.

### E. Sample Starter File (`/projects` -> New File)
- **Filename:** `requirements_spec.md`
- **Content:**
  ```markdown
  # Campus Attendance Tracker Requirements
  - Teacher authentication with salted password hashes
  - Unique student_id validation (non-blank)
  - Attendance statuses restricted to: present, absent, late
  - Exportable daily and per-student percentage summary
  ```

---

## 6. Direct API Verification Commands (`curl`)

### Preview Server (`http://127.0.0.1:3000`) or FastAPI (`http://127.0.0.1:8002`)

```bash
# 1. Health & runtime status
curl -s http://127.0.0.1:3000/api/v1/health

# 2. Read & update Profile Details
curl -s http://127.0.0.1:3000/api/v1/profile
curl -s -X PATCH http://127.0.0.1:3000/api/v1/profile \
  -H "Content-Type: application/json" \
  -d '{"name":"Dhruva Devaiah","role":"Project Lead","organization":"VOIDWALKER Studio"}'

# 3. Create a workspace project
curl -s -X POST http://127.0.0.1:3000/api/v1/projects \
  -H "Content-Type: application/json" \
  -d '{"name":"Campus Attendance Tracker","description":"Faculty demonstration project"}'

# 4. Index a knowledge note and search filtered by project
curl -s -X POST http://127.0.0.1:3000/api/v1/memory/index \
  -H "Content-Type: application/json" \
  -d '{"content":"Always validate non-empty student IDs before SQLite insert.","document_type":"conventions","agent_name":"architect","project_id":"Student_Attendance_System"}'

curl -s "http://127.0.0.1:3000/api/v1/memory/search?q=student+IDs&project_id=Student_Attendance_System"
```

---

## 7. Faculty Q&A Quick Reference

- **Q: How is this different from calling a single LLM?**
  *A:* Each stage has a distinct responsibility, prompt/tool scope, handoff record, and validation gate. Plans are decomposed before coding, knowledge notes are retrieved into context before architecture/coding, generated artifacts are tested, failures trigger bounded root-cause diagnosis, and risky actions pause for human authorization.
- **Q: How are generated files kept safe from overwriting system files?**
  *A:* Every workspace is isolated under `workspaces/<project_id>/` and every file read/write/delete path is canonicalized and verified to stay inside that workspace root (path traversal attempts return HTTP `403`/`400`).
- **Q: How does memory persist across restarts?**
  *A:* Tasks, subtasks, approvals, timeline events, failures, diagnoses, config, and user profiles persist in SQLite (`data/voidwalker.db`, WAL mode) in the Python backend and atomic JSON (`data/voidwalker-state.json`) in the Express preview server, while vector embeddings persist on disk in `chroma/`.
