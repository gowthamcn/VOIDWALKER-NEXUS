# VOIDWALKER Task Execution & Orchestration Audit

## Scope
Audited `/server.js` (task submission, `runDynamicPipeline`, `executeSingleStage`, `runSelfCorrectionStep`, `finalizeTaskCompleted`, SSE broadcasting), `/server-verifier.mjs`, `/src/voidwalker/orchestrator.py`, `/src/voidwalker/api.py`, and `/frontend/src/pages/TasksPage.tsx`.

## Root Causes Found

1. **Missing Canonical Lifecycle Stage & Progress Clarity**
   - Tasks track low-level internal states (`pending`, `analyzing`, `researching`, `planning`, `executing`, `testing`, `debugging`, `reviewing`, `indexing`, `awaiting_approval`, `completed`, `failed`, `cancelled`) and `build_stage`, but lack a unified canonical `lifecycle_stage` (`QUEUED`, `ANALYZING`, `PLANNING`, `EXECUTING`, `VERIFYING`, `COMPLETED`, `FAILED`, `CANCELLED`, `WAITING_FOR_APPROVAL`) plus plain-English step labels for UI tracking.

2. **No Duplicate-Submission Protection**
   - `POST /api/v1/tasks` accepts repeated identical requests within milliseconds without checking `client_request_id` or an active-duplicate window, allowing accidental double-clicks to spawn competing pipelines on the same workspace.

3. **No Pre-Edit Workspace Snapshots / Recoverable Rollback**
   - Iterative code edits (`applyIterativeCodeEdit`) and bug fixes overwrite files directly in `projectFiles` and `workspaces/` without capturing a lightweight pre-edit snapshot for safe diffing or rollback if a verification step rejects a change.

4. **Non-Mutating Intents (`EXPLAIN`, `RUN`, `TEST`) Incorrectly Routed Through Code-Writing Pipeline**
   - Planner/Developer lacked specialized fast paths for `EXPLAIN` (read & summarize workspace context safely with zero mutations), `RUN` (sync & start/restart isolated preview runtime), and `TEST` (execute real syntax + unit + static asset checks without modifying files).

5. **Frontend Refresh Recovery & Default Manual Agent Sync (`TasksPage.tsx`)**
   - `TasksPage.tsx` initialized `selectedTaskId` only from URL query param `?task=...` (lost on plain `/tasks` reload when URL param is absent unless `tasks[0]` happens to match) and `manualAgents` default omitted `'debugger'`, with autonomous copy claiming `"invoking Debugger only if a failure occurs"` despite Debugger running active diagnostics on every verification pass.
   - `TasksPage` did not display an inline Live Preview launch/refresh status control after task execution or post-run updates.
