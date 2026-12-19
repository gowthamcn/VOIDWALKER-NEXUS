# VOIDWALKER Natural Language Understanding Engine

## Overview
VOIDWALKER's intent engine (`/server-architecture.mjs` and `/src/voidwalker/architecture_generator.py`) translates ordinary human-written instructions submitted through the Tasks API into structured execution plans grounded in the target project's actual files and runtime state.

## Core Intent Categories (`primaryIntent`)
- `CREATE`: Build a new application, architecture specification, module, or feature from scratch.
- `MODIFY`: Adjust existing application behavior, layouts, components, APIs, schemas, or architecture docs.
- `FIX`: Diagnose and repair real syntax errors, runtime exceptions, routing mistakes, or failing checks.
- `IMPROVE`: Apply informal UI, aesthetic, responsiveness, or usability polish (e.g., `"Make the UI colorful and attractive"`, `"Improve the cards"`).
- `EXPLAIN`: Inspect workspace files and runtime configuration to explain how the project works without mutating files.
- `RUN`: Synchronize workspace files and start or restart Live Preview via `RuntimePreviewManager`.
- `TEST`: Execute real workspace verification (`node --check`, JSON/HTML asset validation, `tests/*.test.mjs`, and Debugger diagnostics) without overwriting source code.
- `DELETE`: Scoped file or feature removal (production/database-wide deletions are gated).
- `CONFIGURE`: Environment, runtime, or option configuration adjustments.
- `FOLLOW-UP`: Incremental conversational changes (`"Also add..."`, `"Now switch..."`).

## Hybrid Classification Flow
1. **Deterministic Contextual Analyzer (`classifyTaskIntent`)**:
   - Reads `projectLabel`, `projectDescription`, `existingFiles`, `priorTasks`, and `simulateFailure`.
   - Distinguishes initial build prompts from follow-up UI/code modifications using `hasSourceFiles`, informal UI keywords (`CODE_EDIT_RE`: `colorful`, `attractive`, `sidebar`, `collapsible`, `light theme`, `cards`, `search`, `background`, `responsive`), `FIX_INTENT_RE`, `EXPLAIN_INTENT_RE`, `RUN_PREVIEW_RE`, and `TEST_ONLY_RE`.
   - Populates `intentType`, `primaryIntent`, `targetFeature`, `relevantFiles`, `expectedChanges`, `requiredTools`, `requiresApproval`, `confidence`, and `reasoning`.
2. **Optional Ollama LLM Classification (`classifyTaskIntentWithLLM`)**:
   - Probes `runtimeConfig.ollama_base_url` (`/api/tags` with a 900ms timeout) and requests strict JSON classification when Ollama is online.
   - Automatically falls back to `classifyTaskIntent` with zero failure when Ollama is unreachable (`classificationSource: 'heuristic'`).
3. **Autonomous Agent Selection (`selectAutonomousAgents`)**:
   - `EXPLAIN` -> `['planner', 'researcher', 'reviewer', 'memory']`
   - `RUN` -> `['planner', 'tester', 'reviewer', 'memory']`
   - `TEST` -> `['planner', 'tester', 'debugger', 'reviewer', 'memory']`
   - Architecture-only -> `['planner', 'researcher', 'architect', 'reviewer', 'memory']`
   - Full builds, iterative edits, and fixes -> `['planner', 'researcher', 'architect', 'developer', 'tester', 'debugger', 'reviewer', 'memory']`
