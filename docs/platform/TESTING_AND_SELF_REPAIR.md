# VOIDWALKER Verification, Diagnostics & Self-Repair Engine

## Multi-Stage Workspace Verification (`server-verifier.mjs`)
Every code build, iterative edit, `FIX` request, and `TEST` task runs `verifyWorkspace(projectId, diskDir, filesMap)` executing real checks (no synthetic mocks unless `simulate_failure: true` is explicitly passed in a test):
1. **JavaScript / ESM Syntax Check**: Runs `node --check` on every `.js` and `.mjs` workspace file (`shell: false`).
2. **JSON Validation**: Parses every `.json` file (`package.json`, config files) for structural validity.
3. **HTML & Relative Asset Verification**: Checks referenced stylesheets/scripts inside `index.html` / `frontend/index.html` exist in the workspace and warns against root-anchored `/api/` fetches incompatible with reverse-proxy preview subpaths.
4. **Python Syntax Compilation**: Runs `python3 -m py_compile` for `.py` workspaces.
5. **Automated Test Suite Execution**: Runs `node --test` on `tests/*.test.mjs` and `python3 -m unittest` on Python tests.
6. **Live Full-Stack Runtime Health Check**: For `node_fullstack` workspaces, verifies `/api/health` and server boot behavior cleanly.

## Debugger Diagnostic Sweep & Real Defect Repair (`server-editor.mjs`, `server.js`)
- `runDebuggerDiagnostics` runs proactively inside the `debugger` pipeline stage on every build/edit (`status: 'completed'`, `diagnoses: []` when healthy).
- `POST /api/v1/tasks` no longer enables synthetic `simulateFailure` on keywords like `"fix"`, `"debug"`, or `"bug"` (`const simulateFailure = explicitFailure;`), ensuring natural-language fix prompts diagnose genuine workspace defects.
- When a defect is detected (or requested via `FIX`), `repairWorkspaceDefects` performs real targeted repairs:
  - Removes trailing JSON commas or restores valid JSON snapshots.
  - Repairs JS/ESM syntax errors using `node --check` line numbers, stripping injected invalid tokens (`SYNTAX_ERROR`, `BROKEN_CODE`, `INVALID_TOKEN`) and balancing unmatched parentheses/braces.
  - Rewrites preview-unsafe `/api/` or hardcoded `localhost` fetches to relative `api/` paths.
  - Injects missing `/api/health` route handlers in `backend/server.mjs`.
  - Falls back to pre-edit `workspaceSnapshots` only when targeted AST/token repair cannot recover a broken file.
- After patching, `syncRunningPreviewAfterChange` updates any running Live Preview process automatically and re-runs `tester` verification checks.
