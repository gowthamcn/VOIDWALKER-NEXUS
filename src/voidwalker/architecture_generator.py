"""Intelligent natural-language intent detection and domain-aware architecture generator."""

from __future__ import annotations

import re
from typing import Any

ARCH_VERB_RE = re.compile(
    r"\b(create|design|plan|prepare|generate|draft|outline|architect|document|define|specify|structure|analyse|analyze|update|revise|refine|refresh|sync|modify|rework|improve|expand)\b",
    re.IGNORECASE,
)
ARCH_NOUN_RE = re.compile(
    r"\b(architecture|architectural|system\s+design|technical\s+design|project\s+structure|folder\s+structure|blueprint|requirements|tech\s*stack|specification|spec|document(?:ation)?|diagram|er\s+diagram|data\s+flow|module\s+design|readme)\b",
    re.IGNORECASE,
)
ARCH_UPDATE_RE = re.compile(
    r"\b(update|revise|refresh|sync|modify|rework|latest\s+requirements|existing\s+architecture|amend|evolve)\b",
    re.IGNORECASE,
)
CODE_BUILD_RE = re.compile(
    r"\b(build|develop|implement|code|program|write\s+(?:the\s+|a\s+|an\s+)?(?:code|app|application|game|module|script|backend|frontend|api|test|tests)|create\s+(?:the\s+|a\s+|an\s+)?(?:index\.html|app\.js|styles\.css|code|app|application|game|module|script|component|endpoint|portal|system|website|site|dashboard)|generate\s+(?:the\s+|a\s+|an\s+)?(?:code|app|application|game|html|js|python|module|script)|index\.html|playable|deploy|drop|wipe|truncate)\b",
    re.IGNORECASE,
)
CODE_EDIT_RE = re.compile(
    r"\b(change|add|modify|update|enable|support|switch|convert|refactor|extend|integrate|include|improve|enhance|polish|clean\s*up|style|restyle|redesign|upgrade|customize|tweak|adjust|make\s+(?:it|the)|filter|search|theme|dark\s*mode|light\s*mode|dark\s*theme|light\s*theme|background|color|colors|colorful|attractive|vibrant|gradient|sidebar|collapsible|collapse|navbar|nav|header|footer|card|cards|button|buttons|badge|badges|modal|table|form|chart|charts|graph|font|fonts|spacing|layout|responsive|mobile|profile|sort|sorting|report|schema|column|field|department|csv|export|difficulty|timer|pagination|dashboard|authentication|login|remove)\b",
    re.IGNORECASE,
)
FIX_INTENT_RE = re.compile(
    r"\b(fix|repair|resolve|debug|bug|broken|error|errors|failing|failure|crash|crashing|issue|patch|not\s+working)\b",
    re.IGNORECASE,
)
EXPLAIN_INTENT_RE = re.compile(
    r"^\s*(?:please\s+|can\s+you\s+)?(explain|describe|summarize|summarise|walk\s+me\s+through|walkthrough|what\s+does|how\s+does|why\s+does|show\s+me\s+how)\b",
    re.IGNORECASE,
)
RUN_PREVIEW_RE = re.compile(
    r"\b(run\s+(?:the\s+|this\s+)?(?:app|application|project|server|preview)|start\s+(?:the\s+|live\s+)?(?:app|application|preview|server)|launch\s+(?:the\s+|live\s+)?(?:app|application|preview)|open\s+(?:the\s+)?live\s+preview|restart\s+(?:the\s+)?(?:app|application|preview|server)|serve\s+(?:the\s+)?(?:app|application))\b",
    re.IGNORECASE,
)
TEST_ONLY_RE = re.compile(
    r"\b(run\s+(?:the\s+|all\s+)?tests?|test\s+(?:the\s+|this\s+)?(?:app|application|project)|verify\s+(?:the\s+|this\s+)?(?:app|application|project|build)|check\s+for\s+errors|run\s+verification)\b",
    re.IGNORECASE,
)
AUDIT_ONLY_RE = re.compile(r"\b(audit|review|security\s+check|inspect|verify\s+existing)\b", re.IGNORECASE)
GENERIC_PROJECT_NAMES = {
    "",
    "untitled",
    "untitled project",
    "new project",
    "my project",
    "project",
    "test",
    "test project",
    "sample",
    "demo",
    "app",
}


def classify_task_intent(
    goal: str,
    *,
    project_label: str = "",
    project_description: str = "",
    existing_files: list[str] | None = None,
    prior_tasks: list[dict[str, Any]] | None = None,
    simulate_failure: bool = False,
) -> dict[str, Any]:
    clean_goal = (goal or "").strip()
    lower = clean_goal.lower()
    files = existing_files or []
    has_existing_docs = any(
        f in ("docs/ARCHITECTURE.md", "docs/architecture/ARCHITECTURE.md") or f.startswith("docs/")
        for f in files
    )
    has_source_files = any(
        f.endswith((".html", ".css", ".js", ".jsx", ".mjs", ".ts", ".tsx", ".py", ".go", ".rs", ".java", ".sql"))
        and not f.startswith("docs/")
        for f in files
    )

    is_explain = bool(EXPLAIN_INTENT_RE.search(lower) and not re.search(r"\b(build|create|fix|change|add|modify|delete|edit)\b", lower))
    is_run = bool(RUN_PREVIEW_RE.search(lower) and not re.search(r"\b(build|create\s+(?:a|an|new)|redesign|change|add)\b", lower))
    is_test = bool(TEST_ONLY_RE.search(lower) and not re.search(r"\b(build|create\s+(?:a|an|new)|add\s+feature|change|restyle)\b", lower))

    explicit_arch_phrase = bool(
        re.search(
            r"\b(create|design|plan|prepare|generate|draft|analyse|analyze|update|revise|refresh|write)\s+(?:the\s+|a\s+|an\s+|my\s+|complete\s+|technical\s+|system\s+|updated\s+|existing\s+)*(?:architecture|system\s+design|technical\s+design|project\s+structure|folder\s+structure|blueprint|requirements|diagrams?|readme)\b",
            lower,
        )
        or re.search(
            r"\b(analyse|analyze)\s+(?:my\s+|the\s+|this\s+)?project\b.*\b(design|architecture|plan|structure|requirements)\b",
            lower,
        )
    )
    is_architecture_intent = bool(
        not is_explain
        and not is_run
        and not is_test
        and (explicit_arch_phrase or (ARCH_VERB_RE.search(lower) and ARCH_NOUN_RE.search(lower)) or re.search(r"\barchitecture\b", lower))
    )
    is_update_intent = bool(
        is_architecture_intent
        and (ARCH_UPDATE_RE.search(lower) or (has_existing_docs and re.search(r"\b(latest|new|change|add|remove|based\s+on)\b", lower)))
    )
    wants_code_build = bool(
        not is_explain
        and not is_run
        and not is_test
        and CODE_BUILD_RE.search(lower)
        and not (
            re.search(r"\b(create|design|plan|prepare|generate|update|revise)\b", lower)
            and re.search(r"\b(architecture|project\s+structure|system\s+design|readme|requirements|documentation|blueprint)\b", lower)
            and not re.search(r"\b(also\s+(?:build|implement|write\s+code)|and\s+(?:build|implement|code|develop)|index\.html|playable|deploy|drop|fix|debug|bug)\b", lower)
        )
    )
    is_fix = bool(FIX_INTENT_RE.search(lower) and not is_explain and not is_test)
    is_improve = bool(re.search(r"\b(colorful|attractive|vibrant|prettier|beautiful|improve|enhance|polish|clean\s*up|modernize)\b", lower))
    wants_from_scratch = bool(re.search(r"\b(from\s+scratch|rebuild\s+entire|rewrite\s+from\s+scratch|brand\s+new\s+app)\b", lower))
    explicit_full_rewrite = bool(
        re.search(r"\b(build|create)\s+(?:a|an|the)\s+(?:new\s+|simple\s+|modern\s+)?[a-z\s]{2,35}(?:app|application|portal|system|game|website|tracker)\b", lower)
        and not CODE_EDIT_RE.search(lower)
    )
    wants_code_edit = bool(
        has_source_files
        and not is_architecture_intent
        and not is_explain
        and not is_run
        and not is_test
        and not wants_from_scratch
        and not explicit_full_rewrite
        and (CODE_EDIT_RE.search(lower) or is_fix or is_improve or re.search(r"^\s*(also|now|then|please|can\s+you|make|put|set|give|remove)\b", lower))
    )
    is_audit_only = bool(AUDIT_ONLY_RE.search(lower)) and not wants_code_build and not wants_code_edit and not is_architecture_intent and not is_explain and not is_run and not is_test

    primary_intent = "CREATE"
    if is_explain:
        intent_type = "explain"
        primary_intent = "EXPLAIN"
    elif is_run:
        intent_type = "run_preview"
        primary_intent = "RUN"
    elif is_test:
        intent_type = "test_suite"
        primary_intent = "TEST"
    elif is_architecture_intent and (wants_code_build or wants_code_edit):
        intent_type = "architecture_and_build"
    elif wants_code_edit:
        intent_type = "code_edit"
        primary_intent = "FIX" if is_fix else ("IMPROVE" if is_improve else "MODIFY")
    elif is_update_intent:
        intent_type = "architecture_update"
        primary_intent = "MODIFY"
    elif is_architecture_intent:
        intent_type = "architecture_design"
    elif is_audit_only:
        intent_type = "audit_review"
        primary_intent = "EXPLAIN"
    elif is_fix:
        intent_type = "code_edit" if has_source_files else "implementation"
        primary_intent = "FIX"
    else:
        intent_type = "implementation"

    if intent_type == "explain" or (is_audit_only and not simulate_failure):
        selected_agents = ["planner", "researcher", "reviewer", "memory"]
    elif intent_type == "run_preview":
        selected_agents = ["planner", "tester", "reviewer", "memory"]
    elif intent_type == "test_suite":
        selected_agents = ["planner", "tester", "debugger", "reviewer", "memory"]
    elif is_architecture_intent and not wants_code_build and not simulate_failure:
        selected_agents = ["planner", "researcher", "architect", "reviewer", "memory"]
    else:
        selected_agents = ["planner", "researcher", "architect", "developer", "tester", "debugger", "reviewer", "memory"]

    prior_text = " ".join(str(t.get("original_task", "") if isinstance(t, dict) else t) for t in (prior_tasks or []))
    combined = f"{clean_goal} {project_label} {project_description} {prior_text}".strip()
    has_domain_clues = bool(
        re.search(
            r"\b(tic[\s-]*tac[\s-]*toe|tictactoe|attendance|faculty|student|classroom|task|kanban|todo|inventory|crm|erp|ecommerce|shop|store|blog|chat|forum|booking|hospital|clinic|library|payroll|billing|invoice|analytics|dashboard|portfolio|calculator|quiz|weather|notes|calendar|auth|portal|api|database|sql|react|python|fastapi|express|node|html|css|javascript|mobile|game|cli|bot|workflow|saas)\b",
            combined,
            re.IGNORECASE,
        )
        or len((project_description or "").strip()) >= 18
        or has_source_files
        or has_existing_docs
        or ((project_label or "").strip().lower() not in GENERIC_PROJECT_NAMES and len((project_label or "").strip()) >= 4)
    )

    clarification_questions: list[str] = []
    if is_architecture_intent and not has_domain_clues:
        clarification_questions = [
            "What primary problem does this project solve and who are its target users/roles?",
            "Which core workflows must be supported in v1 (e.g., frontend-only UI vs backend API + persistent database)?",
            "Are there specific technology or deployment constraints we should optimize for?",
        ]

    return {
        "intent_type": intent_type,
        "primary_intent": primary_intent,
        "is_architecture_intent": is_architecture_intent,
        "is_update_intent": is_update_intent,
        "wants_code_build": wants_code_build,
        "wants_code_edit": wants_code_edit,
        "is_audit_only": is_audit_only,
        "has_existing_docs": has_existing_docs,
        "has_source_files": has_source_files,
        "needs_clarification": bool(clarification_questions),
        "clarification_questions": clarification_questions,
        "selected_agents": selected_agents,
    }


def analyze_project_domain(
    goal: str,
    project_label: str = "",
    project_description: str = "",
    existing_files: list[str] | None = None,
    prior_tasks: list[dict[str, Any]] | None = None,
    modification_feedback: str = "",
) -> dict[str, Any]:
    prior_text = " ".join(str(t.get("original_task", "") if isinstance(t, dict) else t) for t in (prior_tasks or []))
    combined = f"{goal} {project_label} {project_description} {prior_text} {modification_feedback}".strip()
    lower = combined.lower()
    files = existing_files or []

    explicit_frontend_only = bool(
        re.search(
            r"\b(frontend[\s-]*only|no\s+backend|without\s+(?:a\s+)?backend|client[\s-]*side\s+only|static\s+(?:web|site|page|app)|pure\s+html)\b",
            lower,
        )
    )
    explicit_backend = bool(
        not explicit_frontend_only
        and re.search(
            r"\b(fastapi|flask|django|express|backend|rest\s*api|graphql|microservice|server-side|server\s+api)\b",
            lower,
        )
    )

    is_tic_tac_toe = bool(re.search(r"\b(tic[\s-]*tac[\s-]*toe|tictactoe|noughts\s*and\s*crosses)\b", lower))
    is_browser_game = is_tic_tac_toe or bool(
        re.search(r"\b(browser\s*game|chess|snake|puzzle|minesweeper|sudoku|wordle|memory\s*game)\b", lower)
    )
    has_static_html = "index.html" in files and not any(
        f.endswith((".py", "server.ts", "server.js")) for f in files
    )
    is_static_frontend_only = bool(
        not explicit_backend
        and (
            explicit_frontend_only
            or is_browser_game
            or re.search(r"\b(html|css|static\s*web|landing\s*page|client-side|browser\s*app|localstorage|portfolio)\b", lower)
            or has_static_html
        )
    )

    is_attendance = bool(re.search(r"\b(attendance|faculty|student|classroom|roster|lecture|roll\s*call)\b", lower))
    is_task_mgr = bool(re.search(r"\b(task|todo|kanban|issue|project\s*management)\b", lower))
    is_mgmt = bool(re.search(r"\b(management\s*system|portal|crm|erp|inventory|hospital|clinic|library|booking|payroll|saas)\b", lower))
    explicit_db = bool(
        re.search(
            r"\b(database|sql|sqlite|postgres|postgresql|mysql|mongodb|prisma|drizzle|orm|schema|table|records|attendance|inventory|crm|erp|tracker)\b",
            lower,
        )
    )

    needs_database = bool(
        not explicit_frontend_only
        and not is_browser_game
        and not ("localstorage" in lower and not explicit_backend)
        and (explicit_db or is_mgmt or is_attendance)
    )
    if not explicit_frontend_only and (
        any(f.endswith((".db", ".sql")) for f in files) or "student_attendance.py" in files
    ):
        needs_database = True

    is_python_cli = bool(re.search(r"\b(python\s*cli|sqlite\s*script|local\s*module|cli\s*tool)\b", lower))
    needs_backend_api = bool(
        not explicit_frontend_only
        and not is_browser_game
        and (
            explicit_backend
            or (needs_database and not is_python_cli)
            or (re.search(r"\b(api|auth|login|portal|saas|management\s*system|attendance)\b", lower) and not is_static_frontend_only)
        )
    )

    effective_frontend_only = is_static_frontend_only and not needs_backend_api and not needs_database

    if is_tic_tac_toe:
        domain_kind = "tic_tac_toe"
        title = project_label or "Tic-Tac-Toe Web Game"
        arch_style = "Client-Side Standalone Web Application (Event-Driven Game Loop)"
        stack = {
            "frontend": "HTML5, CSS3 (Responsive 3x3 CSS Grid), Vanilla ES6+ JavaScript",
            "backend": "None (standalone client-side browser application)",
            "database": "None (in-memory round & scoreboard state)",
            "testing": "DOM interaction, win/draw matrix, and static preview checks",
            "deployment": "Static HTTP / VOIDWALKER Live Preview",
        }
    elif effective_frontend_only:
        domain_kind = "frontend_only"
        title = project_label or "Frontend Web Application"
        arch_style = "Client-Side Static / Single-Page Frontend Architecture"
        stack = {
            "frontend": (
                "React 18 + TypeScript + Tailwind CSS"
                if any(f.endswith((".tsx", ".ts")) for f in files) or bool(re.search(r"\breact|vite\b", lower))
                else "HTML5, CSS3, Vanilla ES6+ JavaScript"
            ),
            "backend": "None (frontend-only client architecture)",
            "database": "Browser LocalStorage (client-side persistence)" if "localstorage" in lower else "None (in-memory UI state)",
            "testing": "Component/DOM validation and static asset checks",
            "deployment": "Static CDN / VOIDWALKER Live Preview",
        }
    elif is_attendance and not explicit_backend and is_python_cli:
        domain_kind = "attendance_cli"
        title = project_label or "Student Attendance Management System"
        arch_style = "Modular Python Service + Embedded Relational Store"
        stack = {
            "frontend": "CLI / Service API module interface",
            "backend": "Python 3.12 modular service (`AttendanceManager`)",
            "database": "SQLite 3 with foreign keys and SHA-256 salted credentials",
            "testing": "Automated unit & lifecycle assertions (`test_student_attendance.py`)",
            "deployment": "Local Python runtime",
        }
    elif is_attendance:
        domain_kind = "faculty_attendance"
        title = project_label or "Faculty Attendance Management System"
        arch_style = "Layered Full-Stack Web Architecture (SPA + REST API + Relational Database)"
        stack = {
            "frontend": "React 18 + TypeScript + Vite + Tailwind CSS",
            "backend": "Python FastAPI (Pydantic validation + RBAC auth)",
            "database": "PostgreSQL / SQLite Relational Schema",
            "testing": "Pytest API contracts, DB integrity & role-access checks",
            "deployment": "Reverse proxy + FastAPI ASGI + Relational DB",
        }
    else:
        domain_kind = "task_management" if is_task_mgr else ("fullstack_system" if needs_backend_api or needs_database else "modular_app")
        title = project_label or "Application Architecture"
        arch_style = (
            "Layered API-First Web Architecture"
            if needs_backend_api and needs_database
            else "Modular Application Architecture"
        )
        stack = {
            "frontend": "React 18 + TypeScript + Tailwind CSS" if not re.search(r"\b(cli|python\s+module)\b", lower) else "CLI / Python Interface",
            "backend": "Python FastAPI / Node Express REST service" if needs_backend_api else "Modular application runtime",
            "database": "PostgreSQL / SQLite Relational Schema" if needs_database else "Workspace JSON / Local state",
            "testing": "Unit tests, boundary validation assertions, and API contract checks",
            "deployment": "HTTP service behind reverse proxy" if needs_backend_api else "Local runtime / Workspace preview",
        }

    return {
        "domain_kind": domain_kind,
        "title": title.strip() or "Project Workspace",
        "goal": goal.strip(),
        "description": project_description.strip(),
        "modification_feedback": modification_feedback.strip(),
        "needs_backend_api": needs_backend_api,
        "needs_database": needs_database,
        "is_static_frontend_only": effective_frontend_only,
        "is_tic_tac_toe": is_tic_tac_toe,
        "is_attendance": is_attendance,
        "is_task_mgr": is_task_mgr,
        "architecture_style": arch_style,
        "stack": stack,
    }


def _mermaid_diagram(domain: dict[str, Any]) -> str:
    if domain["is_static_frontend_only"]:
        return "\n".join(
            [
                "```mermaid",
                "flowchart LR",
                "  User[Browser User] -->|Clicks / Input| UI[Presentation Layer: HTML / UI]",
                "  UI -->|DOM Events| Controller[Client Controller & Validators]",
                "  Controller -->|State Update| Engine[Domain Rules & State Machine]",
                "  Engine -->|Render Output| UI",
                "```",
            ]
        )
    if domain["needs_backend_api"] and domain["needs_database"]:
        return "\n".join(
            [
                "```mermaid",
                "flowchart LR",
                "  Client[Client UI] -->|HTTP JSON| API[API Router & Validation]",
                "  API -->|Business Logic| Service[Domain Service Layer]",
                "  Service -->|Parameterized SQL| DB[(Persistent Database)]",
                "  DB -->|Rows / Records| Service",
                "  Service -->|Structured Response| Client",
                "```",
            ]
        )
    return "\n".join(
        [
            "```mermaid",
            "flowchart LR",
            "  Caller[Caller / Interface] -->|Input Payload| Core[Core Application Module]",
            "  Core -->|Validate| Guard[Input Validation & Error Handler]",
            "  Guard -->|Execute| Store[(Local Storage / Workspace)]",
            "  Store -->|Result| Caller",
            "```",
        ]
    )


def _sequence_diagram(domain: dict[str, Any]) -> str:
    if domain["is_static_frontend_only"]:
        return "\n".join(
            [
                "```mermaid",
                "sequenceDiagram",
                "  actor User",
                "  participant UI as Browser View",
                "  participant Controller as Client Controller",
                "  User->>UI: Interact / Submit action",
                "  UI->>Controller: Handle event & validate input",
                "  Controller-->>UI: Update state & re-render DOM",
                "```",
            ]
        )
    if domain["needs_backend_api"] and domain["needs_database"]:
        return "\n".join(
            [
                "```mermaid",
                "sequenceDiagram",
                "  actor User",
                "  participant UI as Frontend SPA",
                "  participant API as REST API + Auth",
                "  participant DB as Relational DB",
                "  User->>UI: Submit action",
                "  UI->>API: HTTP JSON request",
                "  API->>DB: Execute parameterized SQL",
                "  DB-->>API: Rows / status",
                "  API-->>UI: 200 OK structured JSON",
                "```",
            ]
        )
    return "\n".join(
        [
            "```mermaid",
            "sequenceDiagram",
            "  actor User",
            "  participant Entry as Module Entrypoint",
            "  participant Logic as Domain Logic",
            "  User->>Entry: Invoke workflow",
            "  Entry->>Logic: Validate & process",
            "  Logic-->>Entry: Return structured response",
            "```",
        ]
    )


def _er_diagram(domain: dict[str, Any]) -> str:
    if not domain["needs_database"]:
        return ""
    if domain["is_attendance"]:
        return "\n".join(
            [
                "```mermaid",
                "erDiagram",
                "  FACULTY ||--o{ COURSES : teaches",
                "  COURSES ||--o{ ENROLLMENTS : contains",
                "  STUDENTS ||--o{ ENROLLMENTS : enrolls_in",
                "  COURSES ||--o{ ATTENDANCE_SESSIONS : schedules",
                "  ATTENDANCE_SESSIONS ||--o{ ATTENDANCE_RECORDS : records",
                "  STUDENTS ||--o{ ATTENDANCE_RECORDS : has",
                "```",
            ]
        )
    return "\n".join(
        [
            "```mermaid",
            "erDiagram",
            "  USERS ||--o{ RECORDS : owns",
            "  RECORDS ||--o{ AUDIT_LOGS : generates",
            "```",
        ]
    )


def review_architecture_docs(
    docs: dict[str, str],
    domain: dict[str, Any],
    existing_files: list[str] | None = None,
) -> dict[str, Any]:
    findings: list[str] = []
    checks: list[dict[str, Any]] = []
    required_base = [
        "docs/architecture/ARCHITECTURE.md",
        "docs/architecture/REQUIREMENTS.md",
        "docs/architecture/TECH_STACK.md",
        "docs/architecture/MODULE_DESIGN.md",
        "docs/architecture/PROJECT_STRUCTURE.md",
        "docs/architecture/DATA_FLOW.md",
        "docs/architecture/SYSTEM_DIAGRAM.md",
        "docs/architecture/TESTING_PLAN.md",
        "docs/architecture/IMPLEMENTATION_PLAN.md",
    ]
    missing = [p for p in required_base if not (docs.get(p) or "").strip()]
    checks.append(
        {
            "name": "Core Documentation Completeness",
            "passed": not missing,
            "detail": "All core architecture artifacts generated." if not missing else f"Missing: {', '.join(missing)}",
        }
    )
    if missing:
        findings.append(f"Missing docs: {', '.join(missing)}")

    bad_api = not domain["needs_backend_api"] and "docs/architecture/API_DESIGN.md" in docs
    bad_db = not domain["needs_database"] and "docs/architecture/DATABASE_DESIGN.md" in docs
    if bad_api:
        docs.pop("docs/architecture/API_DESIGN.md", None)
    if bad_db:
        docs.pop("docs/architecture/DATABASE_DESIGN.md", None)
    checks.append(
        {
            "name": "Stack Suitability",
            "passed": not bad_api and not bad_db,
            "detail": f"API={domain['needs_backend_api']}, DB={domain['needs_database']}",
        }
    )

    diagram_ok = "```mermaid" in (docs.get("docs/architecture/ARCHITECTURE.md") or "") and "```mermaid" in (docs.get("docs/architecture/DATA_FLOW.md") or "")
    checks.append(
        {
            "name": "Diagram Consistency",
            "passed": diagram_ok,
            "detail": "Mermaid topology and sequence diagrams included." if diagram_ok else "Mermaid diagrams missing.",
        }
    )

    passed_count = sum(1 for c in checks if c["passed"])
    return {
        "passed": all(c["passed"] for c in checks),
        "score": round((passed_count / len(checks)) * 100),
        "checks": checks,
        "findings": findings,
        "inspected_files": len(existing_files or []),
    }


def generate_architecture_docs(
    *,
    project_id: str,
    goal: str,
    project_label: str = "",
    project_description: str = "",
    existing_files: list[str] | None = None,
    prior_tasks: list[dict[str, Any]] | None = None,
    llm_notes: str = "",
    selected_agents: list[str] | None = None,
    modification_feedback: str = "",
    is_update: bool = False,
) -> dict[str, str]:
    domain = analyze_project_domain(
        goal,
        project_label,
        project_description,
        existing_files,
        prior_tasks,
        modification_feedback,
    )
    title = domain["title"]
    stack = domain["stack"]
    needs_api = domain["needs_backend_api"]
    needs_db = domain["needs_database"]

    if domain["is_static_frontend_only"]:
        planned_code = ["index.html", "styles.css", "app.js"]
    elif domain["is_attendance"] and not needs_api:
        planned_code = ["student_attendance.py", "test_student_attendance.py"]
    elif domain["is_attendance"]:
        planned_code = [
            "frontend/src/pages/FacultyDashboard.tsx",
            "frontend/src/pages/MarkAttendancePage.tsx",
            "backend/app/main.py",
            "backend/app/routes/attendance.py",
            "backend/app/db/schema.sql",
        ]
    else:
        planned_code = ["src/app module(s)", "tests/verification suite"]

    doc_names = [
        "docs/architecture/ARCHITECTURE.md",
        "docs/architecture/REQUIREMENTS.md",
        "docs/architecture/TECH_STACK.md",
        "docs/architecture/MODULE_DESIGN.md",
        "docs/architecture/PROJECT_STRUCTURE.md",
        "docs/architecture/DATA_FLOW.md",
        "docs/architecture/SYSTEM_DIAGRAM.md",
        "docs/architecture/TESTING_PLAN.md",
        "docs/architecture/IMPLEMENTATION_PLAN.md",
    ]
    if needs_api:
        doc_names.append("docs/architecture/API_DESIGN.md")
    if needs_db:
        doc_names.append("docs/architecture/DATABASE_DESIGN.md")

    docs: dict[str, str] = {}

    revision_notes: list[str] = []
    if is_update or modification_feedback:
        revision_notes = [
            "",
            "## Revision Notes",
            "",
            f"- **Update Trigger**: {modification_feedback or goal}",
            "- Updated existing architecture files cleanly in place without creating duplicates.",
        ]

    docs["docs/architecture/ARCHITECTURE.md"] = "\n".join(
        [
            f"# System Architecture — {title}",
            "",
            f"- **Project ID**: `{project_id}`",
            f"- **Objective**: {goal}",
            f"- **Architecture Style**: {domain['architecture_style']}",
            "",
            "## Overview & System Context",
            "",
            domain["description"] or f"Architecture blueprint designed to fulfill: {goal}.",
            "",
            "## Topology Diagram",
            "",
            _mermaid_diagram(domain),
            "",
            "## Key Architectural Decisions",
            "",
            f"1. **Frontend / Presentation**: {stack['frontend']}",
            f"2. **Core Logic / Backend**: {stack['backend']}",
            f"3. **Persistence**: {stack['database']}",
            f"4. **Deployment**: {stack['deployment']}",
            "5. **Workspace Isolation**: All source files, assets, and documentation remain confined strictly within the target workspace.",
            "",
            "## Documentation Scope",
            "",
            *[f"- `{name}`" for name in doc_names],
            *revision_notes,
            *(["", "## Architect Analysis Notes", "", llm_notes.strip()] if llm_notes.strip() else []),
            "",
        ]
    )

    roles_block = (
        "| Role | Access |\n|---|---|\n| Administrator | Manage courses, faculty, students, audit reports |\n| Faculty | Mark & update class attendance, view course summaries |"
        if domain["is_attendance"]
        else "| Role | Access |\n|---|---|\n| User / Player | Interact with primary workflows and validated controls |"
    )
    docs["docs/architecture/REQUIREMENTS.md"] = "\n".join(
        [
            f"# Requirements Specification — {title}",
            "",
            f"Derived from task objective: _{goal}_",
            "",
            "## User Roles",
            "",
            roles_block,
            "",
            "## Functional Requirements",
            "",
            "- **FR-1 Core Workflow**: Implement the primary user capability described in the project objective with deterministic validation.",
            "- **FR-2 Input Validation**: Reject blank, malformed, or out-of-range inputs with explicit actionable errors.",
            "- **FR-3 State Consistency**: Keep UI views / stored records synchronized across user actions.",
            *(["- **FR-4 Record Persistence**: Persist domain entities cleanly with lookup, update, and reporting operations."] if needs_db else ["- **FR-4 Interactive Controls**: Provide responsive reset, status feedback, and clear user controls."]),
            *(["- **FR-5 API Contracts**: Expose typed HTTP endpoints returning structured JSON success and error payloads."] if needs_api else []),
            *(["- **FR-Update**: Apply requested revision: " + modification_feedback] if modification_feedback else []),
            "",
            "## Non-Functional Requirements",
            "",
            "- **NFR-1 Security & Confinement**: Prevent path traversal, SQL injection, secret exposure, and unsafe script injection.",
            "- **NFR-2 Reliability**: Handle missing resources and runtime failures gracefully without crashing.",
            "- **NFR-3 Maintainability**: Separate presentation, domain rules, and storage into modular files.",
            "- **NFR-4 Testability**: Every core rule must be verifiable via repeatable unit or integration assertions.",
            "",
        ]
    )

    docs["docs/architecture/TECH_STACK.md"] = "\n".join(
        [
            f"# Technology Stack — {title}",
            "",
            "| Layer | Selection | Rationale |",
            "|---|---|---|",
            f"| Presentation / UI | {stack['frontend']} | Clean, responsive interface aligned with project scope |",
            f"| Application Logic | {stack['backend']} | Modular separation of concerns and predictable error handling |",
            f"| Data Persistence | {stack['database']} | {'Zero unnecessary backend overhead' if not needs_db else 'Structured persistence with integrity checks'} |",
            f"| Verification | {stack['testing']} | Repeatable regression and edge-case checks |",
            f"| Deployment | {stack['deployment']} | Smooth runtime startup |",
            "",
            "## Omitted Layers",
            "",
            f"- Backend API server omitted: {'Yes (standalone client app)' if not needs_api else 'No (API layer required)'}",
            f"- External database omitted: {'Yes (not required for this workload)' if not needs_db else 'No (persistent database required)'}",
            "",
        ]
    )

    module_rows = (
        [
            "| `index.html` | Semantic markup and entry document | Browser entry | None |",
            "| `styles.css` | Layout, theme tokens, responsive states | Visual layer | None |",
            "| `app.js` | State machine, event listeners, validation | UI events | DOM APIs |",
        ]
        if domain["is_static_frontend_only"]
        else [
            "| Core Domain Module | Input validation, business rules, persistence | Workspace root / `src/` | Persistence |",
            "| Interface / Router | Request parsing, status codes, serialization | API / entry module | Core Domain |",
            "| Test Suite | Positive flows + boundary failure checks | `tests/` or `test_*.py` | Core Domain |",
        ]
    )
    docs["docs/architecture/MODULE_DESIGN.md"] = "\n".join(
        [
            f"# Module Design — {title}",
            "",
            "| Module | Responsibility | Location | Dependencies |",
            "|---|---|---|---|",
            *module_rows,
            "| `docs/architecture/*.md` | Architecture, requirements, flow, testing plans | `docs/architecture/` | None |",
            "| `README.md` | Up-to-date workspace guide & implementation status | Root | None |",
            "",
        ]
    )

    tree_lines = [
        f"{project_id}/",
        "├── docs/architecture/",
        *[f"│   ├── {name.split('/')[-1]}" for name in doc_names],
        *[f"├── {item}" for item in planned_code],
        "└── README.md",
    ]
    docs["docs/architecture/PROJECT_STRUCTURE.md"] = "\n".join(
        [
            f"# Project Structure — {title}",
            "",
            "```text",
            *tree_lines,
            "```",
            "",
        ]
    )

    docs["docs/architecture/DATA_FLOW.md"] = "\n".join(
        [
            f"# Data Flow — {title}",
            "",
            "## Primary Execution Sequence",
            "",
            "1. User or caller initiates an action with validated parameters.",
            "2. Domain controller checks invariants and rejects empty or invalid inputs early.",
            f"3. {'Client state updates in memory and re-renders the DOM.' if domain['is_static_frontend_only'] else 'Domain service processes state transitions and persists changes.'}",
            "4. Structured status feedback is returned to the caller/interface.",
            "",
            _sequence_diagram(domain),
            "",
            _mermaid_diagram(domain),
            "",
        ]
    )

    docs["docs/architecture/SYSTEM_DIAGRAM.md"] = "\n".join(
        [
            f"# System Diagrams — {title}",
            "",
            "## System Topology",
            "",
            _mermaid_diagram(domain),
            "",
            "## Sequence Flow",
            "",
            _sequence_diagram(domain),
            "",
            *(["## Database ER Diagram", "", _er_diagram(domain), ""] if needs_db else []),
        ]
    )

    docs["docs/architecture/TESTING_PLAN.md"] = "\n".join(
        [
            f"# Testing Plan — {title}",
            "",
            "## Verification Scope",
            "",
            "1. **Happy Path Verification**: Confirm primary user workflows succeed with expected outputs.",
            "2. **Boundary & Blank Input Guards**: Verify empty, whitespace, and malformed payloads fail safely.",
            "3. **Security & Isolation Checks**: Confirm no path traversal or unintended secret exposure exists.",
            *(["4. **Live Preview Check**: Verify `index.html` loads linked CSS/JS cleanly with zero missing assets."] if domain["is_static_frontend_only"] else ["4. **Persistence & API Check**: Verify state reads/writes remain consistent across operations."]),
            "",
        ]
    )

    pipeline_text = " -> ".join(selected_agents or ["planner", "researcher", "architect", "reviewer", "memory"])
    docs["docs/architecture/IMPLEMENTATION_PLAN.md"] = "\n".join(
        [
            f"# Implementation Plan — {title}",
            "",
            f"- **Orchestration Pipeline**: `{pipeline_text}`",
            "",
            "## Phased Roadmap",
            "",
            "1. **Phase 1 — Architecture & Human Approval Gate**: Generate `docs/architecture/*.md` and pause for review when gated.",
            "2. **Phase 2 — Module Implementation**: Implement code/assets in isolated workspace paths.",
            "3. **Phase 3 — Automated Validation**: Run verification assertions and repair any detected defects.",
            "4. **Phase 4 — Review & Documentation**: Audit security boundaries and sync `README.md` with actual files.",
            "",
        ]
    )

    if needs_api:
        docs["docs/architecture/API_DESIGN.md"] = "\n".join(
            [
                f"# API Design — {title}",
                "",
                "| Endpoint | Method | Purpose | Error Handling |",
                "|---|---|---|---|",
                "| `/health` | `GET` | Liveness and service readiness check | Returns `503` if dependencies down |",
                "| `/items` | `GET` | List domain records with optional filters | Returns `400` on invalid query params |",
                "| `/items` | `POST` | Validate payload and create record | Returns `400` on validation errors |",
                "| `/items/{id}` | `PATCH` / `DELETE` | Update or remove existing record | Returns `404` when ID not found |",
                "",
            ]
        )

    if needs_db:
        docs["docs/architecture/DATABASE_DESIGN.md"] = "\n".join(
            [
                f"# Database Design — {title}",
                "",
                "## Entity-Relationship Diagram",
                "",
                _er_diagram(domain),
                "",
                "## Core Schema Principles",
                "",
                "- Use parameterized queries exclusively (no string interpolation).",
                "- Enforce primary keys, NOT NULL constraints, and foreign-key relationships.",
                "- Index lookup identifiers for predictable query latency.",
                "",
                "## Logical Entities",
                "",
                "1. **Primary Records Table**: Stores unique identifier, display label, status, and timestamps.",
                "2. **Activity / Audit Log Table**: Tracks state changes linked by foreign key to primary records.",
                "",
            ]
        )

    review_architecture_docs(docs, domain, existing_files)
    return docs


def build_project_readme(
    *,
    project_id: str,
    goal: str,
    project_label: str = "",
    project_description: str = "",
    workspace_files: list[str] | None = None,
    tested: bool = False,
    test_summary: str = "",
    selected_agents: list[str] | None = None,
    prior_tasks: list[dict[str, Any]] | None = None,
    modification_feedback: str = "",
) -> str:
    files = sorted(set(workspace_files or []))
    if "README.md" not in files:
        files = sorted(set([*files, "README.md"]))
    domain = analyze_project_domain(
        goal,
        project_label,
        project_description,
        files,
        prior_tasks,
        modification_feedback,
    )
    title = domain["title"]
    stack = domain["stack"]

    code_files = [f for f in files if not f.startswith("docs/") and f != "README.md" and not f.startswith("test") and not f.startswith("tests/")]
    test_files = [f for f in files if f.startswith("test") or ".test." in f or "/tests/" in f or f.startswith("tests/")]
    doc_files = [f for f in files if f.startswith("docs/")]
    has_index_html = "index.html" in files or "frontend/index.html" in files

    implemented_items: list[str] = []
    if doc_files:
        implemented_items.append(f"Architecture documentation in `docs/architecture/` ({len(doc_files)} file(s))")
    if code_files:
        implemented_items.append(f"Application modules: {', '.join(f'`{c}`' for c in code_files)}")
    if not doc_files and not code_files:
        implemented_items.append("Workspace initialized with `README.md`")

    tested_items: list[str] = []
    if tested and test_summary:
        tested_items.append(test_summary)
    elif tested:
        tested_items.append("Workspace deliverables verified during task execution")
    else:
        tested_items.append("Automated tests have not been executed yet for this workspace revision.")

    planned_items: list[str] = []
    if not code_files:
        planned_items.append("Implement core application source modules defined in `docs/architecture/MODULE_DESIGN.md`.")
    if not test_files and not tested:
        planned_items.append("Implement and execute automated verification tests per `docs/architecture/TESTING_PLAN.md`.")
    if not planned_items:
        planned_items.append("No pending core milestones; extend features incrementally as requirements evolve.")

    tree_lines = [f"{project_id}/", *[f"├── {f}" for f in files]]

    sections = [
        f"# {title}",
        "",
        "## Overview",
        "",
        project_description or f"Workspace `{project_id}` created and managed within VOIDWALKER for: {goal}.",
        "",
        "## Objectives",
        "",
        f"- Deliver a maintainable, verifiable solution for: **{goal}**.",
        "- Maintain clean workspace structure, honest status reporting, and isolated file boundaries.",
        "",
        "## Problem Statement",
        "",
        f"Provide a structured implementation and documentation foundation for **{title}** without missing files, undocumented assumptions, or cross-workspace coupling.",
        "",
        "## Functional Requirements",
        "",
        "- Explicit validation guards, core domain workflows, clear state feedback." + (" Detailed in `docs/architecture/REQUIREMENTS.md`." if "docs/architecture/REQUIREMENTS.md" in files else ""),
        "",
        "## Non-Functional Requirements",
        "",
        "- Workspace path confinement, no hardcoded secrets, parameterized storage (if applicable), modular layout.",
        "",
        "## Tech Stack",
        "",
        f"- **Frontend / UI**: {stack['frontend']}",
        f"- **Backend / Logic**: {stack['backend']}",
        f"- **Database / Storage**: {stack['database']}",
        f"- **Testing**: {stack['testing']}",
        f"- **Deployment**: {stack['deployment']}",
        "",
        "## System Architecture",
        "",
        f"Architecture Style: **{domain['architecture_style']}**",
        "",
        "## Architecture Diagrams",
        "",
        _mermaid_diagram(domain),
        "",
        _sequence_diagram(domain),
        "",
        "## Folder Structure",
        "",
        "```text",
        *tree_lines,
        "```",
        "",
        "## Module Descriptions",
        "",
        *[f"- `{f}` — Workspace deliverable" for f in files],
        "",
        "## Data Flow",
        "",
        "Inputs enter through the presentation or module entry interface, pass validation guards, update state or storage, and return structured status output.",
        "",
    ]

    if domain["needs_backend_api"] and ("docs/architecture/API_DESIGN.md" in files or "docs/API_DESIGN.md" in files):
        sections.extend([
            "## API Design",
            "",
            "See `docs/architecture/API_DESIGN.md` for endpoint contracts, validation codes, and error structures.",
            "",
        ])

    if domain["needs_database"] and ("docs/architecture/DATABASE_DESIGN.md" in files or "docs/DATABASE_DESIGN.md" in files):
        sections.extend([
            "## Database Design",
            "",
            _er_diagram(domain),
            "",
            "See `docs/architecture/DATABASE_DESIGN.md` for schema constraints, primary keys, and parameterized query rules.",
            "",
        ])

    sections.extend([
        "## Execution Workflow",
        "",
        f"- Orchestration agents used: `{', '.join(selected_agents or ['planner', 'researcher', 'architect'])}`",
        "",
        "### Implemented",
        *[f"- {item}" for item in implemented_items],
        "",
        "### Tested",
        *[f"- {item}" for item in tested_items],
        "",
        "### Planned",
        *[f"- {item}" for item in planned_items],
        "",
        "## Testing Strategy",
        "",
        f"- Test files present: {', '.join(f'`{t}`' for t in test_files) if test_files else 'None generated in workspace yet'}",
        f"- Current verification status: {'Verified' if tested else 'Not yet tested'}",
        "",
        "## Installation",
        "",
        "Install workspace dependencies declared in `package.json` or `requirements.txt` if present.",
        "",
        "## Running Instructions",
        "",
    ])

    if has_index_html:
        sections.extend([
            "### Live Preview (Inside VOIDWALKER)",
            "1. Open **Projects** and select this workspace.",
            "2. Click **Run Project** to launch `index.html` inside the embedded Live Preview frame.",
            "",
            "### Local HTTP Server",
            "```bash",
            "python3 -m http.server 8080",
            "# Open http://localhost:8080",
            "```",
            "",
        ])
    elif any(f.endswith(".py") for f in files):
        py_tests = [f for f in test_files if f.endswith(".py")]
        sections.extend([
            "```bash",
            f"python3 -m pytest {' '.join(py_tests) if py_tests else ''}".strip(),
            "```",
            "",
        ])
    else:
        sections.extend([
            "Inspect the architecture docs under `docs/` and run a build task when ready to implement source modules.",
            "",
        ])

    sections.extend([
        "## Limitations",
        "",
        "- Scope reflects only files currently verified inside this workspace.",
        "",
        "## Future Enhancements",
        "",
        "- Future iterations can expand automated test coverage and additional feature modules incrementally.",
        "",
        "## Conclusion",
        "",
        f"`{title}` maintains synchronized workspace documentation and files inside `{project_id}`.",
        "",
    ])

    return "\n".join(sections)
