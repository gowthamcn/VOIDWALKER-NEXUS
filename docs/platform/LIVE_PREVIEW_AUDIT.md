# VOIDWALKER Live Preview Lifecycle & Consistency Audit

## Scope
Audited `/server.js` (`buildPreviewStatusPayload`, `preview/start`, `preview/stop`, `preview/restart`, `servePreviewAsset`, `writeWorkspaceFile`, `generateArtifactsForTask`), `/server-runtime.mjs` (`RuntimePreviewManager`), and `/frontend/src/pages/ProjectsPage.tsx`.

## Root Causes Found

1. **No Post-Modification Sync / Auto-Restart for Already-Running Previews**
   - When a project is already running in Live Preview (`previewSessions.get(projectId)?.status === 'running'`) and the user submits a follow-up task (or edits a file via the Workspace Files API), `writeWorkspaceFile` / `developer` updates `projectFiles` and disk files, **but never notifies `previewSessions` or `RuntimePreviewManager`**.
   - For `node_fullstack` and `python_http` projects, the spawned child server (`backend/server.mjs` or `app.py`) keeps running the previous process in memory, and `preview_updated` is never emitted over SSE.
   - Frontend clients (`ProjectsPage.tsx`) have no `preview_version` or `preview_needs_reload` signal, so an open Live Preview iframe keeps displaying stale cached DOM/CSS/JS until the user manually clicks Restart or Refresh.

2. **Missing Preview Versioning & Stale-State Detection**
   - `buildPreviewStatusPayload` omits `preview_version`, `last_workspace_change_at`, `preview_needs_reload`, and `last_preview_sync_at`, making it impossible for the frontend or automated tests to assert whether the running preview reflects the latest disk mutation.

3. **Static `<base href>` Edge Case on `/preview/app/` (`server.js` line 3807)**
   - In `servePreviewAsset`, `<base href>` injection checked `!req.path.endsWith('/') && !req.path.endsWith('index.html')`. That skipped `<base href>` when fetching `/api/v1/projects/:projectId/preview/app/` directly, unlike `runtimeManager.proxyRequest` which injects `<base href>` unconditionally on `text/html`.

4. **Frontend Preview Auto-Reload Missing (`ProjectsPage.tsx`)**
   - `ProjectsPage.tsx` only bumps `previewFrameNonce` on manual button clicks (`handleStartPreview`, `handleRestartPreview`, `Refresh` button), not when `previewStatusQuery.data.preview_version` advances or when global SSE emits `preview_updated` / `file_generated`.
