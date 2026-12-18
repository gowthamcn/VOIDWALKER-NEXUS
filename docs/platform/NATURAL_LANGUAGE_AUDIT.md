# VOIDWALKER Natural Language Understanding Audit

## Scope
Audited `/server-architecture.mjs`, `/server.js` (`POST /api/v1/tasks`, `executeSingleStage`), `/server-builder.mjs` (`analyzeRequirementsSpec`), `/server-editor.mjs` (`applyIterativeCodeEdit`), and `/src/voidwalker/architecture_generator.py`.

## Root Causes Found

1. **Over-broad CREATE Fallback for Informal Follow-up Edits**
   - `CODE_EDIT_RE` in `server-architecture.mjs` (line 13) only matches a narrow technical list (`change|add|modify|update|enable|support|switch|convert|refactor|extend|integrate|include|filter|search|theme|dark mode|light mode|report|schema|column|field|department|csv|export|difficulty|timer|pagination|dashboard|authentication|login`).
   - Short human UI/design prompts such as `"Make the UI colorful and attractive"`, `"Make the sidebar collapsible"`, `"Improve the cards"`, `"Add a button"`, or `"Make it responsive"` do **not** match `CODE_EDIT_RE`.
   - As a result, `wantsCodeEdit` evaluates to `false` even when `hasSourceFiles === true`, causing `classifyTaskIntent` to classify follow-up modification requests as `implementation` (CREATE from scratch) and overwrite existing files.

2. **Missing Core Intent Categories (`EXPLAIN`, `RUN`, `TEST`, `CONFIGURE`, `DELETE`, `IMPROVE`, `FIX`)**
   - `classifyTaskIntent` previously returned only `implementation`, `code_edit`, `architecture_design`, `architecture_update`, `architecture_and_build`, and `audit_review`.
   - Prompts like `"Explain how this app works"` or `"What files exist?"` (`EXPLAIN`) were routed to `implementation` and unnecessarily mutated code files.
   - Prompts like `"Run the application"` / `"Start live preview"` (`RUN`) triggered Developer artifact regeneration instead of starting/restarting `RuntimePreviewManager`.
   - Prompts like `"Run the tests"` / `"Verify the app"` (`TEST`) ran Developer regeneration instead of running `verifyWorkspace` + `runDebuggerDiagnostics` + `Reviewer` without rewriting application code.

3. **Artificial Failure Injection on `"fix"` / `"debug"` / `"bug"` Prompts (`server.js` line 3865)**
   - `server.js` computed `const autoDebug = /\b(debug|fix|bug|broken|failure|retry)\b/.test(lower); const simulateFailure = explicitFailure || autoDebug;`.
   - Because of `autoDebug`, submitting `"Fix the error in the application."` forced `verifyWorkspace` into a synthetic `"Input whitespace trimming"` failure instead of diagnosing real syntax, JSON, broken HTML asset, or runtime errors present in the project's workspace.

4. **Missing Structured Intent Metadata & Optional Ollama LLM Classification**
   - `classifyTaskIntent` did not extract `primaryIntent`, `targetFeature`, `relevantFiles`, `expectedChanges`, `requiredTools`, `confidence`, or `requiresApproval`.
   - Neither `server.js` nor `src/voidwalker/` used Ollama (`runtimeConfig.ollama_base_url` / `OllamaLLMProvider`) for contextual NL intent classification when a local LLM is reachable, relying strictly on static regexes.

5. **Limited Target Edit Capabilities in `server-editor.mjs`**
   - `applyIterativeCodeEdit` handled only light/dark theme CSS tokens, department migration, `/api/analytics/overview`, Tic-Tac-Toe history, and an HTML search bar gated by `!html.includes('search')` (which silently no-op'd whenever generated HTML already contained `"search"` or `"Search"` anywhere in text/placeholders).
   - No handlers existed for colorful/attractive UI upgrades, card visual polish, collapsible sidebars, responsive grids, interactive charts/metrics, or autonomous repair of real syntax/runtime defects.
