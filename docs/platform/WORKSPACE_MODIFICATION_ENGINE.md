# VOIDWALKER Workspace Modification & App Building Engine

## Full-Stack Application Synthesis (`server-builder.mjs`)
- Builds complete multi-file workspaces tailored to detected project domains (`node_fullstack` with Node HTTP REST API + SQLite + vanilla HTML/CSS/JS SPA + `tests/*.test.mjs`, `static_html` games/apps, and Python SQLite modules).
- `buildGenericFullStackDomainBundle` scaffolds responsive `.app-layout` markup featuring `<aside id="app-sidebar" class="app-sidebar">`, `.kpi.card` metrics, live row status updates (`PATCH api/records/:code`), filtering, and automated REST/DB unit tests.
- Preserves strict workspace confinement under `/data/workspaces/<projectId>` with symlink/path-traversal guards (`normalizeWorkspacePath`, `resolveDiskPath`).

## Surgical Natural-Language Workspace Editor (`server-editor.mjs`)
When modifying an existing workspace (`intentType === 'code_edit'` or `primaryIntent === 'FIX'`), `applyIterativeCodeEdit` updates only relevant files while leaving unrelated custom files, docs, and `data/app.db` untouched:

- **Idempotent Marker Blocks (`ensureCssBlock`, `ensureJsBlock`)**: Wraps injected CSS/JS enhancements in bounded comment markers (`/* VW-... START */ ... /* VW-... END */`) so consecutive prompts compose cleanly without clobbering prior edits.
- **Theme & Card Visual Polish (`applyThemeEdit`)**: Updates `data-theme`, root light/dark CSS variables (including `#f8fafc` surfaces for light theme), and `.card` / `.kpi` hover elevation & shadows.
- **Colorful UI Styling (`applyColorfulUiEdit`)**: Applies gradient headers, multi-color KPI top accents, primary button gradients, and `data-ui-style="colorful"`.
- **Search Bar Injection (`applySearchFilterEdit`)**: Injects `#vw-search-bar` / `#vw-search-input` / `#vw-search-clear` and wires live DOM row/list filtering alongside existing query controls.
- **Collapsible Sidebar (`applySidebarEdit`)**: Ensures `.app-layout` / `<aside id="app-sidebar">` structure, injects `#sidebar-toggle-btn`, adds `.sidebar-collapsed` grid transitions, and persists collapse state in `localStorage`.
- **Analytics, Departments & Static App Extensions**: `applyDepartmentSupportEdit`, `applyAnalyticsSummaryEdit`, `applyTicTacToeHistoryEdit`, and `applyResponsiveAndPolishEdit` extend backend endpoints, chart visualizations, game history logs, and mobile breakpoints incrementally.
- **Architecture Preservation**: During targeted `code_edit`, `explain`, `run_preview`, and `test_suite` tasks, `server.js` skips regenerating `docs/` markdown so user source edits remain minimal and focused.
