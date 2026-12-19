# VOIDWALKER Live Preview Lifecycle & Real-Time Consistency

## Architecture (`server.js`, `server-runtime.mjs`, `ProjectsPage.tsx`)
VOIDWALKER executes each project's generated application inside an isolated per-project runtime:
- `static_html`: Served directly from the project's workspace root (`index.html`, CSS, JS) through `servePreviewAsset` with `Cache-Control: no-store`.
- `node_fullstack` / `python_http`: Spawned by `RuntimePreviewManager` on a dynamically allocated ephemeral loopback port (`127.0.0.1:0` with `shell: false`), proxied cleanly through `/api/v1/projects/:projectId/preview/app/*`.

## Post-Run Modification & Auto-Sync Flow
1. **Mutation Tracking (`markWorkspaceMutated`)**:
   - Every `writeWorkspaceFile` and `deleteWorkspaceFile` increments `projectPreviewVersions` (`version`, `lastModifiedAt`, `lastTouchedFiles`).
2. **Synchronization Hook (`syncRunningPreviewAfterChange`)**:
   - Invoked automatically after `developer` completion, `runSelfCorrectionStep` repair, and manual Workspace File API edits (`POST /files`, `PATCH /files/rename`, `DELETE /files/*`).
   - Synchronizes files to `/data/workspaces/<projectId>` while preserving `data/app.db`.
   - If the active project is a running backend/full-stack runtime and any `.mjs`, `.py`, `package.json`, `schema.sql`, or `backend/*` file changed (or if the child process exited), `RuntimePreviewManager.start(projectId)` gracefully restarts the isolated server process.
   - Updates `previewSessions` (`last_synced_version`, `updated_at`) and broadcasts `{ type: 'preview_updated', project_id, preview_version, restarted, preview_url, status }` over global and task SSE streams.
3. **HTML Base Href & Cache Control**:
   - Both `servePreviewAsset` and `RuntimePreviewManager.proxyRequest` inject `<base href="/api/v1/projects/<id>/preview/app/" />` on HTML entry responses regardless of trailing `/` vs `index.html`, and serve all preview assets with `Cache-Control: no-store, no-cache, must-revalidate`.
4. **Frontend Auto-Reload (`ProjectsPage.tsx`)**:
   - Subscribes to `preview_updated` via `streamGlobalEvents` and polls `preview/status` every `1500ms` while a preview is running.
   - Whenever `preview_version` advances or `preview_updated` arrives for the selected project, `previewFrameNonce` increments automatically, refreshing the embedded preview `<iframe>` with `?v=<nonce>` without losing database state.
