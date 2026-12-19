# VOIDWALKER Task Execution & Orchestration Architecture

## Canonical Task Lifecycle
Every task created via `POST /api/v1/tasks` maintains both fine-grained agent states (`status`) and a canonical `lifecycle_stage` + plain-English `progress_label` updated via `setTaskStatus` (`server.js`):

- `QUEUED` (`pending`): `"Understanding your request"`
- `ANALYZING` (`analyzing`, `researching`): `"Inspecting the project"`
- `PLANNING` (`planning`): `"Planning changes"`
- `EXECUTING` (`executing`, `debugging`): `"Modifying source files"`
- `VERIFYING` (`testing`, `reviewing`, `indexing`): `"Running validation"`
- `WAITING_FOR_APPROVAL` (`awaiting_approval`): `"Waiting for your approval"`
- `COMPLETED` (`completed`): `"Completed successfully"`
- `FAILED` (`failed`): `"Execution failed safely"`
- `CANCELLED` (`cancelled`): `"Cancelled"`

## Reliability & Safety Mechanisms (`server.js`)
1. **Non-Blocking Async Execution + SSE Streaming**:
   - `POST /api/v1/tasks` immediately persists and queues the task, returning HTTP `200` with `task_id`, `lifecycle_stage`, and `progress_label` while `runDynamicPipeline` executes asynchronously without holding open HTTP requests.
   - Real-time updates (`status_update`, `agent_handoff`, `file_generated`, `preview_updated`, `approval_required`) broadcast over `/api/v1/sse/:taskId` and `/api/v1/sse` with `X-Accel-Buffering: no` and `Cache-Control: no-cache, no-transform`.
2. **Duplicate Submission Guard**:
   - Requests carrying an identical `client_request_id` or repeating an identical active goal within 2.5 seconds return the existing active task record with `deduplicated: true`.
3. **Pre-Edit Snapshot Capture**:
   - Before any `developer` mutation runs, `captureWorkspaceSnapshot(projectId)` snapshots all text files in `workspaceSnapshots` to support deterministic rollback and defect recovery without altering SQLite databases.
4. **Refresh & Reload Resilience (`TasksPage.tsx`)**:
   - Selected task IDs persist in `window.localStorage` (`vw_selected_task_id`) in addition to `?task=` query params, allowing seamless recovery across page reloads while a pipeline runs.
   - On completion, Tasks UI exposes an `Open Live Preview` action navigating to `/projects?project=<id>&preview=1`.
5. **Approval Policy Separation**:
   - Routine UI/code modifications and bug fixes run autonomously without approval prompts.
   - Destructive/production keywords (`deploy`, `production`, `drop`, `wipe`, `truncate`, `secret`, `api_key`, etc.) or explicit `require_approval: true` pause safely at `WAITING_FOR_APPROVAL`.
