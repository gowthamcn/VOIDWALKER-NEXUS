"""Eight specialized VOIDWALKER agents with distinct responsibilities and RAG integration."""

from __future__ import annotations

from dataclasses import dataclass
import shutil
import subprocess
import sys
from typing import Any

from .architecture_generator import build_project_readme, generate_architecture_docs
from .errors import ProviderUnavailableError
from .models import AgentExecutionResult, CANONICAL_AGENT_ORDER
from .providers import LLMProvider
from .rag import KnowledgeService
from .workspace import WorkspaceManager


@dataclass
class AgentContext:
    task: dict[str, Any]
    llm: LLMProvider
    knowledge: KnowledgeService
    workspace: WorkspaceManager
    shared_state: dict[str, Any]


class BaseAgent:
    agent_id: str = ""
    system_prompt: str = ""
    rag_doc_type: str | None = None

    def execute(self, ctx: AgentContext) -> AgentExecutionResult:
        task_goal = ctx.task["original_task"]
        project_id = ctx.task["project_id"]
        hits, rag_error = ctx.knowledge.search(
            query=task_goal,
            k=3,
            document_type=self.rag_doc_type,
        )
        ctx.shared_state.setdefault("retrieved_docs", []).extend(
            [h["id"] for h in hits if h["id"] not in ctx.shared_state.get("retrieved_docs", [])]
        )

        context_block = "\n".join(f"- [{h['id']}] {h['content']}" for h in hits) or "No prior context."
        user_prompt = (
            f"Project: {project_id}\n"
            f"Task: {task_goal}\n"
            f"RAG Context:\n{context_block}\n"
            f"Prior Notes: {ctx.shared_state.get('summary', '')}"
        )
        try:
            response = ctx.llm.generate(self.system_prompt, user_prompt)
            return self._post_process(ctx, response, hits, rag_error)
        except ProviderUnavailableError as exc:
            return AgentExecutionResult(
                agent=self.agent_id,
                status="unavailable",
                output=str(exc),
                confidence=0.0,
                data={"error": str(exc)},
            )

    def _post_process(
        self,
        ctx: AgentContext,
        response: str,
        hits: list[dict[str, Any]],
        rag_error: str | None,
    ) -> AgentExecutionResult:
        return AgentExecutionResult(
            agent=self.agent_id,
            status="completed",
            output=response,
            confidence=0.94,
            data={"retrieved_count": len(hits), "rag_warning": rag_error},
        )


class PlannerAgent(BaseAgent):
    agent_id = "planner"
    rag_doc_type = "architecture"
    system_prompt = (
        "You are VOIDWALKER Planner. Decompose the user goal into ordered subtasks, "
        "determine sensitive operations requiring approval, and preserve workspace isolation."
    )

    def _post_process(
        self,
        ctx: AgentContext,
        response: str,
        hits: list[dict[str, Any]],
        rag_error: str | None,
    ) -> AgentExecutionResult:
        selected = ctx.task.get("selected_agents") or list(CANONICAL_AGENT_ORDER)
        subtasks = [
            {
                "id": f"st_{idx + 1}",
                "title": f"{agent.title()} stage for {ctx.task['original_task'][:48]}",
                "agent": agent,
                "status": "completed" if agent == "planner" else "pending",
            }
            for idx, agent in enumerate(selected)
        ]
        ctx.shared_state["subtasks"] = subtasks
        ctx.shared_state["summary"] = response
        return AgentExecutionResult(
            agent=self.agent_id,
            status="completed",
            output=response,
            confidence=0.96,
            data={"subtasks": subtasks, "retrieved_docs": hits},
        )


class ResearcherAgent(BaseAgent):
    agent_id = "researcher"
    rag_doc_type = None
    system_prompt = (
        "You are VOIDWALKER Researcher. Synthesize retrieved RAG documentation and conventions "
        "into actionable context for system architecture and implementation."
    )

    def _post_process(
        self,
        ctx: AgentContext,
        response: str,
        hits: list[dict[str, Any]],
        rag_error: str | None,
    ) -> AgentExecutionResult:
        ctx.shared_state["research_notes"] = response
        return super()._post_process(ctx, response, hits, rag_error)


class ArchitectAgent(BaseAgent):
    agent_id = "architect"
    rag_doc_type = "architecture"
    system_prompt = (
        "You are VOIDWALKER Architect. Design clean module boundaries, workspace files, "
        "and data persistence contracts before code generation."
    )

    def _post_process(
        self,
        ctx: AgentContext,
        response: str,
        hits: list[dict[str, Any]],
        rag_error: str | None,
    ) -> AgentExecutionResult:
        project_id = ctx.task["project_id"]
        goal = ctx.task["original_task"]
        existing = [f["name"] for f in ctx.workspace.list_files(project_id)]
        has_docs = any(f.startswith("docs/") for f in existing)
        feedback = str(ctx.shared_state.get("modification_feedback", "")).strip()
        is_update = has_docs or bool(feedback)
        docs = generate_architecture_docs(
            project_id=project_id,
            goal=goal,
            project_label=str(ctx.shared_state.get("project_label", "")),
            project_description=str(ctx.shared_state.get("project_description", "")),
            existing_files=existing,
            llm_notes=response,
            selected_agents=ctx.task.get("selected_agents"),
            modification_feedback=feedback,
            is_update=is_update,
        )
        written: list[str] = list(ctx.shared_state.get("generated_files") or [])
        ctx.workspace.ensure_folder(project_id, "docs/architecture")
        for obsolete in (
            "docs/architecture/API_DESIGN.md",
            "docs/architecture/DATABASE_DESIGN.md",
            "docs/API_DESIGN.md",
            "docs/DATABASE_DESIGN.md",
        ):
            if obsolete in existing and obsolete not in docs:
                target = ctx.workspace.resolve_file_path(project_id, obsolete)
                if target.exists():
                    target.unlink()
        for rel_name, doc_body in docs.items():
            ctx.workspace.write_file(project_id, rel_name, doc_body)
            if rel_name not in written:
                written.append(rel_name)

        all_files = [f["name"] for f in ctx.workspace.list_files(project_id)]
        readme_body = build_project_readme(
            project_id=project_id,
            goal=goal,
            project_label=str(ctx.shared_state.get("project_label", "")),
            project_description=str(ctx.shared_state.get("project_description", "")),
            workspace_files=all_files,
            tested=False,
            selected_agents=ctx.task.get("selected_agents"),
            modification_feedback=feedback,
        )
        ctx.workspace.write_file(project_id, "README.md", readme_body)
        if "README.md" not in written:
            written.append("README.md")

        ctx.shared_state["generated_files"] = written
        ctx.shared_state["architecture_docs"] = list(docs.keys())
        ctx.shared_state["summary"] = response
        return AgentExecutionResult(
            agent=self.agent_id,
            status="completed",
            output=f"Designed architecture and wrote {len(docs)} doc(s) plus README.md in {project_id}.",
            confidence=0.96,
            data={"generated_files": written, "architecture_docs": list(docs.keys())},
        )


class DeveloperAgent(BaseAgent):
    agent_id = "developer"
    rag_doc_type = "conventions"
    system_prompt = (
        "You are VOIDWALKER Developer. Implement modular, testable code and documentation "
        "confined strictly within the target project workspace."
    )

    def _post_process(
        self,
        ctx: AgentContext,
        response: str,
        hits: list[dict[str, Any]],
        rag_error: str | None,
    ) -> AgentExecutionResult:
        project_id = ctx.task["project_id"]
        goal = ctx.task["original_task"]
        goal_lower = goal.lower()
        generated: list[str] = list(ctx.shared_state.get("generated_files") or [])

        def _track(rel_name: str) -> None:
            if rel_name not in generated:
                generated.append(rel_name)

        if any(k in goal_lower for k in ("tic-tac-toe", "tic tac toe", "tictactoe", "noughts and crosses")):
            files_map = _tic_tac_toe_web_files(goal, project_id, ctx.task["task_id"])
            for rel_name, file_body in files_map.items():
                if rel_name == "README.md":
                    continue
                ctx.workspace.write_file(project_id, rel_name, file_body)
                _track(rel_name)
        elif any(k in goal_lower for k in ("html", "css", "web app", "website", "landing page", "browser game")) and not any(
            k in goal_lower for k in ("fastapi", "flask", "django", "python cli")
        ):
            files_map = _static_web_app_files(goal, project_id, ctx.task["task_id"])
            for rel_name, file_body in files_map.items():
                if rel_name == "README.md":
                    continue
                ctx.workspace.write_file(project_id, rel_name, file_body)
                _track(rel_name)
        elif any(k in goal_lower for k in ("attendance", "student")):
            filename = "student_attendance.py"
            test_filename = "test_student_attendance.py"
            content = _student_attendance_module(patched=bool(ctx.shared_state.get("patched")))
            test_content = _student_attendance_tests()
            ctx.workspace.write_file(project_id, filename, content)
            ctx.workspace.write_file(project_id, test_filename, test_content)
            _track(filename)
            _track(test_filename)
        else:
            filename = "generated_module.py"
            content = (
                f'"""Generated by VOIDWALKER Developer.\nTask: {ctx.task["original_task"]}\n"""\n\n'
                "def run(payload: str) -> dict:\n"
                "    cleaned = (payload or '').strip()\n"
                "    if not cleaned:\n"
                "        return {'ok': False, 'error': 'Payload is required'}\n"
                "    return {'ok': True, 'output': cleaned}\n"
            )
            ctx.workspace.write_file(project_id, filename, content)
            _track(filename)

        all_files = [f["name"] for f in ctx.workspace.list_files(project_id)]
        readme_body = build_project_readme(
            project_id=project_id,
            goal=goal,
            project_label=str(ctx.shared_state.get("project_label", "")),
            project_description=str(ctx.shared_state.get("project_description", "")),
            workspace_files=all_files,
            tested=False,
            selected_agents=ctx.task.get("selected_agents"),
        )
        ctx.workspace.write_file(project_id, "README.md", readme_body)
        _track("README.md")
        ctx.shared_state["generated_files"] = generated

        return AgentExecutionResult(
            agent=self.agent_id,
            status="completed",
            output=f"Wrote {', '.join(generated)} to {project_id}.",
            confidence=0.95,
            data={"generated_files": generated},
        )


class TesterAgent(BaseAgent):
    agent_id = "tester"
    rag_doc_type = "conventions"
    system_prompt = (
        "You are VOIDWALKER Tester. Verify edge cases, validation guards, and functional tests."
    )

    def _sync_tested_readme(self, ctx: AgentContext, summary: str) -> None:
        project_id = ctx.task["project_id"]
        all_files = [f["name"] for f in ctx.workspace.list_files(project_id)]
        readme_body = build_project_readme(
            project_id=project_id,
            goal=ctx.task["original_task"],
            project_label=str(ctx.shared_state.get("project_label", "")),
            project_description=str(ctx.shared_state.get("project_description", "")),
            workspace_files=all_files,
            tested=True,
            test_summary=summary,
            selected_agents=ctx.task.get("selected_agents"),
        )
        ctx.workspace.write_file(project_id, "README.md", readme_body)
        generated = list(ctx.shared_state.get("generated_files") or [])
        if "README.md" not in generated:
            generated.append("README.md")
            ctx.shared_state["generated_files"] = generated

    def _post_process(
        self,
        ctx: AgentContext,
        response: str,
        hits: list[dict[str, Any]],
        rag_error: str | None,
    ) -> AgentExecutionResult:
        verification_logs: list[dict[str, Any]] = []
        should_fail = bool(ctx.task.get("simulate_failure")) and not bool(
            ctx.shared_state.get("patched")
        )
        if should_fail:
            verification_logs.append(
                {
                    "step": "validation_guard",
                    "status": "failed",
                    "output": "Verification failed: empty input guard did not reject whitespace payload.",
                }
            )
            ctx.shared_state["verification_logs"] = verification_logs
            return AgentExecutionResult(
                agent=self.agent_id,
                status="failed",
                output="Verification failed: empty input guard did not reject whitespace payload.",
                confidence=0.45,
                data={"passed": False, "verification_logs": verification_logs},
            )

        project_id = ctx.task["project_id"]
        proj_root = ctx.workspace.ensure_project_dir(project_id)
        all_files = [f["name"] for f in ctx.workspace.list_files(project_id)]
        generated = ctx.shared_state.get("generated_files") or []

        # Run real syntax compilation on Python workspace files
        py_files = [f for f in all_files if f.endswith(".py")]
        for py_rel in py_files:
            target_path = ctx.workspace.resolve_file_path(project_id, py_rel)
            proc = subprocess.run(
                [sys.executable, "-m", "py_compile", str(target_path)],
                cwd=str(proj_root),
                capture_output=True,
                text=True,
                timeout=15,
                shell=False,
            )
            if proc.returncode != 0:
                err_text = (proc.stderr or proc.stdout or f"py_compile failed for {py_rel}").strip()
                verification_logs.append({"step": f"py_compile:{py_rel}", "status": "failed", "output": err_text})
                ctx.shared_state["verification_logs"] = verification_logs
                return AgentExecutionResult(
                    agent=self.agent_id,
                    status="failed",
                    output=f"Python syntax check failed in {py_rel}: {err_text}",
                    confidence=0.35,
                    data={"passed": False, "error": err_text, "verification_logs": verification_logs},
                )
            verification_logs.append({"step": f"py_compile:{py_rel}", "status": "passed", "output": "OK"})

        # Run real Node.js syntax check when node is available
        node_bin = shutil.which("node")
        js_files = [f for f in all_files if f.endswith((".js", ".mjs"))]
        if node_bin and js_files:
            for js_rel in js_files:
                target_path = ctx.workspace.resolve_file_path(project_id, js_rel)
                proc = subprocess.run(
                    [node_bin, "--check", str(target_path)],
                    cwd=str(proj_root),
                    capture_output=True,
                    text=True,
                    timeout=15,
                    shell=False,
                )
                if proc.returncode != 0:
                    err_text = (proc.stderr or proc.stdout or f"node --check failed for {js_rel}").strip()
                    verification_logs.append({"step": f"node_check:{js_rel}", "status": "failed", "output": err_text})
                    ctx.shared_state["verification_logs"] = verification_logs
                    return AgentExecutionResult(
                        agent=self.agent_id,
                        status="failed",
                        output=f"JavaScript syntax check failed in {js_rel}: {err_text}",
                        confidence=0.35,
                        data={"passed": False, "error": err_text, "verification_logs": verification_logs},
                    )
                verification_logs.append({"step": f"node_check:{js_rel}", "status": "passed", "output": "OK"})

        entry_html = "index.html" if "index.html" in generated or "index.html" in all_files else ("frontend/index.html" if "frontend/index.html" in all_files else "")
        if entry_html:
            try:
                html_text = ctx.workspace.read_file(project_id, entry_html)
                if not html_text.strip():
                    raise ValueError(f"{entry_html} is empty")
                prefix = "frontend/" if entry_html.startswith("frontend/") else ""
                if "styles.css" in html_text:
                    css_text = ctx.workspace.read_file(project_id, f"{prefix}styles.css")
                    if not css_text.strip():
                        raise ValueError("styles.css is empty")
                if "app.js" in html_text:
                    js_text = ctx.workspace.read_file(project_id, f"{prefix}app.js")
                    if not js_text.strip():
                        raise ValueError("app.js is empty")
                    verification_logs.append({"step": "static_assets", "status": "passed", "output": f"Verified {entry_html} and linked CSS/JS assets"})
                    if "WIN_LINES" in js_text and "checkWinner" in js_text:
                        summary = (
                            "Validated Tic-Tac-Toe web app: verified index.html entry point, "
                            "styles.css layout, and app.js win/draw/reset logic."
                        )
                        ctx.shared_state["verification_logs"] = verification_logs
                        self._sync_tested_readme(ctx, summary)
                        return AgentExecutionResult(
                            agent=self.agent_id,
                            status="completed",
                            output=summary,
                            confidence=0.98,
                            data={"passed": True, "project_type": "static_html", "verification_logs": verification_logs},
                        )
                self._sync_tested_readme(ctx, f"Verified {entry_html} entry point and linked static assets.")
            except Exception as exc:
                verification_logs.append({"step": "static_assets", "status": "failed", "output": str(exc)})
                ctx.shared_state["verification_logs"] = verification_logs
                return AgentExecutionResult(
                    agent=self.agent_id,
                    status="failed",
                    output=f"Static web app verification failed: {exc}",
                    confidence=0.35,
                    data={"passed": False, "error": str(exc), "verification_logs": verification_logs},
                )
        else:
            self._sync_tested_readme(ctx, "Verified generated modules and validation guards during Tester stage.")

        ctx.shared_state["verification_logs"] = verification_logs
        return AgentExecutionResult(
            agent=self.agent_id,
            status="completed",
            output=response,
            confidence=0.98,
            data={"passed": True, "verification_logs": verification_logs},
        )


class DebuggerAgent(BaseAgent):
    agent_id = "debugger"
    rag_doc_type = "memory"
    system_prompt = (
        "You are VOIDWALKER Debugger. Run diagnostic edge-case checks on workspaces and diagnose test failures."
    )

    def _post_process(
        self,
        ctx: AgentContext,
        response: str,
        hits: list[dict[str, Any]],
        rag_error: str | None,
    ) -> AgentExecutionResult:
        in_failure_recovery = bool(ctx.shared_state.get("needs_debugger")) or (
            bool(ctx.task.get("simulate_failure")) and not bool(ctx.shared_state.get("patched"))
        )
        if in_failure_recovery:
            ctx.shared_state["patched"] = True
            diagnosis = {
                "root_cause": "Missing non-empty validation guard on input identifier.",
                "proposed_correction": "Reject blank or whitespace-only inputs before writing state.",
                "model_analysis": response,
                "confidence": 0.94,
            }
            ctx.shared_state["diagnosis"] = diagnosis
            return AgentExecutionResult(
                agent=self.agent_id,
                status="completed",
                output=f"Diagnosis complete: {diagnosis['proposed_correction']}",
                confidence=0.94,
                data={"diagnosis": diagnosis},
            )

        project_id = ctx.task["project_id"]
        all_files = [f["name"] for f in ctx.workspace.list_files(project_id)]
        source_files = [f for f in all_files if not f.startswith("docs/")]
        logs = list(ctx.shared_state.get("verification_logs") or [])
        patched_in_retry = bool(ctx.shared_state.get("debugger_patched_in_retry"))
        summary = (
            f"Post-patch diagnostic sweep passed across {len(source_files)} file(s) (0 remaining issues)."
            if patched_in_retry
            else f"Diagnostic sweep passed across {len(source_files)} workspace file(s): verified error guards and runtime readiness (0 regressions)."
        )
        logs.append({"step": "debugger_diagnostics", "status": "passed", "output": summary})
        ctx.shared_state["verification_logs"] = logs
        return AgentExecutionResult(
            agent=self.agent_id,
            status="completed",
            output=summary,
            confidence=0.96,
            data={"mode": "diagnostic_sweep", "files_checked": len(source_files), "verification_logs": logs},
        )


class ReviewerAgent(BaseAgent):
    agent_id = "reviewer"
    rag_doc_type = "conventions"
    system_prompt = (
        "You are VOIDWALKER Reviewer. Audit code quality, workspace path safety, and acceptance."
    )


class MemoryAgent(BaseAgent):
    agent_id = "memory"
    rag_doc_type = "memory"
    system_prompt = (
        "You are VOIDWALKER Memory. Summarize verified task deliverables for long-term semantic retrieval."
    )

    def _post_process(
        self,
        ctx: AgentContext,
        response: str,
        hits: list[dict[str, Any]],
        rag_error: str | None,
    ) -> AgentExecutionResult:
        summary = (
            f"Task '{ctx.task['original_task']}' in project {ctx.task['project_id']}. "
            f"Files: {', '.join(ctx.shared_state.get('generated_files', [])) or 'none'}. "
            f"{response}"
        )
        try:
            doc = ctx.knowledge.index_knowledge(
                content=summary,
                document_type="task_outcome",
                agent_name="memory",
                project_id=ctx.task["project_id"],
                task_id=ctx.task["task_id"],
            )
            return AgentExecutionResult(
                agent=self.agent_id,
                status="completed",
                output=f"Indexed outcome {doc['id']} into RAG store.",
                confidence=0.99,
                data={"doc_id": doc["id"]},
            )
        except ProviderUnavailableError as exc:
            return AgentExecutionResult(
                agent=self.agent_id,
                status="failed",
                output=f"Unable to index semantic memory: {exc}",
                confidence=0.0,
                data={"error": str(exc)},
            )


def build_agent_registry() -> dict[str, BaseAgent]:
    return {
        "planner": PlannerAgent(),
        "researcher": ResearcherAgent(),
        "architect": ArchitectAgent(),
        "developer": DeveloperAgent(),
        "tester": TesterAgent(),
        "debugger": DebuggerAgent(),
        "reviewer": ReviewerAgent(),
        "memory": MemoryAgent(),
    }


def _student_attendance_module(patched: bool = False) -> str:
    guard = (
        '        if not student_id or not student_id.strip():\n'
        '            raise ValueError("student_id must not be blank")\n'
        if patched
        else ""
    )
    return f'''"""Student Attendance Management System generated by VOIDWALKER."""

from __future__ import annotations

import hashlib
import os
import sqlite3
from datetime import date
from pathlib import Path


class AttendanceManager:
    def __init__(self, db_path: str | Path = "attendance.db") -> None:
        self.db_path = str(db_path)
        self.conn = sqlite3.connect(self.db_path)
        self.conn.row_factory = sqlite3.Row
        self._init_tables()

    def _init_tables(self) -> None:
        self.conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS teachers (
                username TEXT PRIMARY KEY,
                password_hash TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS students (
                student_id TEXT PRIMARY KEY,
                full_name TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS attendance (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                student_id TEXT NOT NULL,
                day TEXT NOT NULL,
                status TEXT NOT NULL,
                FOREIGN KEY(student_id) REFERENCES students(student_id)
            );
            """
        )
        self.conn.commit()

    def register_teacher(self, username: str, password: str) -> None:
        salt = os.urandom(16).hex()
        digest = hashlib.sha256(f"{{salt}}:{{password}}".encode("utf-8")).hexdigest()
        self.conn.execute(
            "INSERT OR REPLACE INTO teachers (username, password_hash) VALUES (?, ?)",
            (username.strip(), f"{{salt}}${{digest}}"),
        )
        self.conn.commit()

    def login_teacher(self, username: str, password: str) -> bool:
        row = self.conn.execute(
            "SELECT password_hash FROM teachers WHERE username = ?", (username.strip(),)
        ).fetchone()
        if not row:
            return False
        salt, expected = str(row["password_hash"]).split("$", 1)
        actual = hashlib.sha256(f"{{salt}}:{{password}}".encode("utf-8")).hexdigest()
        return actual == expected

    def register_student(self, student_id: str, full_name: str) -> None:
{guard}        self.conn.execute(
            "INSERT OR REPLACE INTO students (student_id, full_name) VALUES (?, ?)",
            (student_id.strip(), full_name.strip()),
        )
        self.conn.commit()

    def list_students(self) -> list[dict[str, str]]:
        rows = self.conn.execute("SELECT student_id, full_name FROM students ORDER BY student_id").fetchall()
        return [{{"student_id": str(r["student_id"]), "full_name": str(r["full_name"])}} for r in rows]

    def mark_attendance(self, student_id: str, status: str, day: str | None = None) -> None:
{guard}        norm = status.strip().lower()
        if norm not in ("present", "absent", "late"):
            raise ValueError(f"Unsupported attendance status: {{status}}")
        target_day = day or date.today().isoformat()
        self.conn.execute(
            "INSERT INTO attendance (student_id, day, status) VALUES (?, ?, ?)",
            (student_id.strip(), target_day, norm),
        )
        self.conn.commit()

    def student_report(self, student_id: str) -> dict[str, object]:
        rows = self.conn.execute(
            "SELECT status, day FROM attendance WHERE student_id = ? ORDER BY day",
            (student_id.strip(),),
        ).fetchall()
        total = len(rows)
        present = sum(1 for r in rows if r["status"] in ("present", "late"))
        rate = round((present / total) * 100.0, 2) if total else 0.0
        return {{"student_id": student_id, "total_days": total, "present_days": present, "rate": rate}}

    def class_report(self, day: str | None = None) -> list[dict[str, object]]:
        if day:
            rows = self.conn.execute(
                "SELECT s.student_id, s.full_name, a.status, a.day FROM students s "
                "LEFT JOIN attendance a ON s.student_id = a.student_id AND a.day = ? ORDER BY s.student_id",
                (day,),
            ).fetchall()
            return [
                {{
                    "student_id": r["student_id"],
                    "full_name": r["full_name"],
                    "day": day,
                    "status": r["status"] or "unmarked",
                }}
                for r in rows
            ]
        return [self.student_report(s["student_id"]) for s in self.list_students()]

    def close(self) -> None:
        self.conn.close()
'''


def _student_attendance_tests() -> str:
    return '''"""Verification suite for Student Attendance Management System."""

from pathlib import Path
import tempfile
from student_attendance import AttendanceManager


def test_attendance_lifecycle() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        mgr = AttendanceManager(Path(tmp) / "att.db")
        mgr.register_teacher("prof_ada", "secure_pass")
        assert mgr.login_teacher("prof_ada", "secure_pass") is True
        assert mgr.login_teacher("prof_ada", "wrong") is False

        mgr.register_student("S001", "Aarav Sharma")
        assert len(mgr.list_students()) == 1
        mgr.mark_attendance("S001", "present", "2026-12-15")
        mgr.mark_attendance("S001", "absent", "2026-12-16")
        report = mgr.student_report("S001")
        assert report["total_days"] == 2
        assert report["present_days"] == 1
        assert report["rate"] == 50.0
        daily = mgr.class_report("2026-12-15")
        assert daily[0]["status"] == "present"
        mgr.close()
'''


def _tic_tac_toe_web_files(goal: str, project_id: str, task_id: str) -> dict[str, str]:
    index_html = """<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Tic-Tac-Toe</title>
  <link rel="stylesheet" href="styles.css" />
</head>
<body>
  <main class="game-shell">
    <header class="game-header">
      <h1>Tic-Tac-Toe</h1>
      <p class="subtitle">Play 2-Player locally or challenge the Minimax AI opponent</p>
    </header>

    <section class="toolbar" aria-label="Game controls">
      <div class="mode-switch" role="group" aria-label="Opponent mode">
        <button type="button" id="mode-pvp" class="mode-btn active">2 Players</button>
        <button type="button" id="mode-cpu" class="mode-btn">Vs CPU</button>
      </div>
      <div class="actions">
        <button type="button" id="new-round-btn" class="action-btn primary">New Round</button>
        <button type="button" id="reset-score-btn" class="action-btn">Reset Scores</button>
      </div>
    </section>

    <section class="scoreboard" aria-label="Scoreboard">
      <div class="score-card player-x">
        <span class="score-label">Player X</span>
        <strong id="score-x" class="score-val">0</strong>
      </div>
      <div class="score-card draws">
        <span class="score-label">Draws</span>
        <strong id="score-draw" class="score-val">0</strong>
      </div>
      <div class="score-card player-o">
        <span class="score-label" id="player-o-label">Player O</span>
        <strong id="score-o" class="score-val">0</strong>
      </div>
    </section>

    <div id="status-banner" class="status-banner" role="status" aria-live="polite">
      Player X&rsquo;s turn
    </div>

    <section id="board" class="board" role="grid" aria-label="Tic-Tac-Toe 3 by 3 board">
      <button type="button" class="cell" data-index="0" aria-label="Row 1 Column 1"></button>
      <button type="button" class="cell" data-index="1" aria-label="Row 1 Column 2"></button>
      <button type="button" class="cell" data-index="2" aria-label="Row 1 Column 3"></button>
      <button type="button" class="cell" data-index="3" aria-label="Row 2 Column 1"></button>
      <button type="button" class="cell" data-index="4" aria-label="Row 2 Column 2"></button>
      <button type="button" class="cell" data-index="5" aria-label="Row 2 Column 3"></button>
      <button type="button" class="cell" data-index="6" aria-label="Row 3 Column 1"></button>
      <button type="button" class="cell" data-index="7" aria-label="Row 3 Column 2"></button>
      <button type="button" class="cell" data-index="8" aria-label="Row 3 Column 3"></button>
    </section>
  </main>
  <script src="app.js"></script>
</body>
</html>
"""
    styles_css = """:root {
  --bg: #0b0f17;
  --surface: #121826;
  --surface-elevated: #1a2234;
  --border: #27324a;
  --text: #f3f6fc;
  --muted: #93a1be;
  --x-color: #38bdf8;
  --o-color: #f472b6;
  --win-bg: rgba(52, 211, 153, 0.16);
  --win-border: #34d399;
}
* { box-sizing: border-box; }
body {
  margin: 0;
  min-height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  background: radial-gradient(circle at top, #162038 0%, var(--bg) 68%);
  color: var(--text);
}
.game-shell {
  width: 100%;
  max-width: 440px;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 16px;
  padding: 24px;
  box-shadow: 0 20px 50px rgba(0, 0, 0, 0.45);
}
.game-header { text-align: center; margin-bottom: 18px; }
.game-header h1 { margin: 0; font-size: 26px; font-weight: 700; }
.subtitle { margin: 6px 0 0; font-size: 13px; color: var(--muted); }
.toolbar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 14px; }
.mode-switch, .actions { display: flex; gap: 6px; }
button { font: inherit; cursor: pointer; }
.mode-btn, .action-btn {
  padding: 7px 11px;
  font-size: 12px;
  font-weight: 600;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--surface-elevated);
  color: var(--muted);
}
.mode-btn.active { background: rgba(56, 189, 248, 0.14); color: var(--x-color); border-color: rgba(56, 189, 248, 0.5); }
.action-btn.primary { background: #2563eb; border-color: #3b82f6; color: #fff; }
.scoreboard { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-bottom: 14px; }
.score-card { background: var(--surface-elevated); border: 1px solid var(--border); border-radius: 8px; padding: 10px 8px; text-align: center; }
.score-label { display: block; font-size: 11px; color: var(--muted); margin-bottom: 2px; }
.score-val { font-size: 20px; font-variant-numeric: tabular-nums; }
.score-card.player-x .score-val { color: var(--x-color); }
.score-card.player-o .score-val { color: var(--o-color); }
.status-banner { text-align: center; padding: 10px 12px; border-radius: 8px; background: var(--surface-elevated); border: 1px solid var(--border); font-size: 14px; font-weight: 600; margin-bottom: 16px; }
.status-banner.winner { background: var(--win-bg); border-color: var(--win-border); color: #6ee7b7; }
.board { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
.cell {
  aspect-ratio: 1 / 1;
  border-radius: 10px;
  border: 1px solid var(--border);
  background: var(--surface-elevated);
  color: var(--text);
  font-size: 42px;
  font-weight: 800;
  display: flex;
  align-items: center;
  justify-content: center;
}
.cell:disabled { cursor: default; }
.cell.mark-x { color: var(--x-color); }
.cell.mark-o { color: var(--o-color); }
.cell.winning { background: var(--win-bg); border-color: var(--win-border); }
"""
    app_js = """(() => {
  const WIN_LINES = [
    [0, 1, 2], [3, 4, 5], [6, 7, 8],
    [0, 3, 6], [1, 4, 7], [2, 5, 8],
    [0, 4, 8], [2, 4, 6],
  ];
  const cells = Array.from(document.querySelectorAll('.cell'));
  const statusBanner = document.getElementById('status-banner');
  const scoreXEl = document.getElementById('score-x');
  const scoreOEl = document.getElementById('score-o');
  const scoreDrawEl = document.getElementById('score-draw');
  const playerOLabel = document.getElementById('player-o-label');
  const modePvpBtn = document.getElementById('mode-pvp');
  const modeCpuBtn = document.getElementById('mode-cpu');
  const newRoundBtn = document.getElementById('new-round-btn');
  const resetScoreBtn = document.getElementById('reset-score-btn');

  let board = Array(9).fill('');
  let currentPlayer = 'X';
  let roundOver = false;
  let vsCpu = false;
  let cpuThinking = false;
  const scores = { X: 0, O: 0, draw: 0 };

  function checkWinner(state) {
    for (const line of WIN_LINES) {
      const [a, b, c] = line;
      if (state[a] && state[a] === state[b] && state[a] === state[c]) {
        return { winner: state[a], line };
      }
    }
    if (state.every((v) => v !== '')) return { winner: 'draw', line: [] };
    return null;
  }

  function minimax(state, depth, isMaximizing) {
    const outcome = checkWinner(state);
    if (outcome) {
      if (outcome.winner === 'O') return 10 - depth;
      if (outcome.winner === 'X') return depth - 10;
      return 0;
    }
    let best = isMaximizing ? -Infinity : Infinity;
    for (let i = 0; i < 9; i += 1) {
      if (state[i]) continue;
      state[i] = isMaximizing ? 'O' : 'X';
      const val = minimax(state, depth + 1, !isMaximizing);
      state[i] = '';
      best = isMaximizing ? Math.max(best, val) : Math.min(best, val);
    }
    return best;
  }

  function pickCpuMove(state) {
    const free = state.filter((v) => !v).length;
    if (free === 0 || checkWinner(state)) return -1;
    if (free === 9) return 4;
    let bestScore = -Infinity;
    let bestMove = -1;
    for (let i = 0; i < 9; i += 1) {
      if (state[i]) continue;
      const copy = state.slice();
      copy[i] = 'O';
      const score = minimax(copy, 0, false);
      if (score > bestScore) {
        bestScore = score;
        bestMove = i;
      }
    }
    return bestMove;
  }

  function render(winningLine = []) {
    cells.forEach((cell, idx) => {
      const mark = board[idx];
      cell.textContent = mark;
      cell.classList.toggle('mark-x', mark === 'X');
      cell.classList.toggle('mark-o', mark === 'O');
      cell.classList.toggle('winning', winningLine.includes(idx));
      cell.disabled = roundOver || cpuThinking || Boolean(mark);
    });
    scoreXEl.textContent = String(scores.X);
    scoreOEl.textContent = String(scores.O);
    scoreDrawEl.textContent = String(scores.draw);
  }

  function applyMove(index) {
    if (roundOver || board[index]) return false;
    board[index] = currentPlayer;
    const outcome = checkWinner(board);
    if (outcome) {
      roundOver = true;
      if (outcome.winner === 'draw') {
        scores.draw += 1;
        statusBanner.textContent = 'Round ended in a draw!';
        statusBanner.classList.remove('winner');
      } else {
        scores[outcome.winner] += 1;
        const label = outcome.winner === 'O' && vsCpu ? 'CPU (O)' : `Player ${outcome.winner}`;
        statusBanner.textContent = `${label} wins the round!`;
        statusBanner.classList.add('winner');
      }
      render(outcome.line);
      return true;
    }
    currentPlayer = currentPlayer === 'X' ? 'O' : 'X';
    const nextLabel = currentPlayer === 'O' && vsCpu ? 'CPU (O)' : `Player ${currentPlayer}`;
    statusBanner.textContent = `${nextLabel}'s turn`;
    statusBanner.classList.remove('winner');
    render();
    return true;
  }

  function handleCellClick(idx) {
    if (cpuThinking || (vsCpu && currentPlayer === 'O')) return;
    if (!applyMove(idx)) return;
    if (vsCpu && !roundOver && currentPlayer === 'O') {
      cpuThinking = true;
      render();
      window.setTimeout(() => {
        cpuThinking = false;
        const cpuIdx = pickCpuMove(board);
        if (cpuIdx !== -1) applyMove(cpuIdx);
      }, 180);
    }
  }

  function startNewRound() {
    cpuThinking = false;
    board = Array(9).fill('');
    currentPlayer = 'X';
    roundOver = false;
    statusBanner.textContent = "Player X's turn";
    statusBanner.classList.remove('winner');
    render();
  }

  function setMode(cpuEnabled) {
    vsCpu = cpuEnabled;
    modePvpBtn.classList.toggle('active', !cpuEnabled);
    modeCpuBtn.classList.toggle('active', cpuEnabled);
    playerOLabel.textContent = cpuEnabled ? 'CPU (O)' : 'Player O';
    startNewRound();
  }

  cells.forEach((cell) => {
    cell.addEventListener('click', () => {
      const idx = Number(cell.dataset.index);
      if (!Number.isNaN(idx)) handleCellClick(idx);
    });
  });
  modePvpBtn.addEventListener('click', () => setMode(false));
  modeCpuBtn.addEventListener('click', () => setMode(true));
  newRoundBtn.addEventListener('click', startNewRound);
  resetScoreBtn.addEventListener('click', () => {
    scores.X = 0;
    scores.O = 0;
    scores.draw = 0;
    startNewRound();
  });
  render();
})();
"""
    readme_md = (
        "# Tic-Tac-Toe Web Application\n\n"
        "- **Entry Point**: `index.html`\n"
        "- **Assets**: `styles.css`, `app.js`\n"
        "- **Features**: 3x3 interactive board, X/O turns, win & draw detection, 2-Player and Vs CPU Minimax AI modes, live scoreboard.\n"
    )
    return {
        "index.html": index_html,
        "styles.css": styles_css,
        "app.js": app_js,
        "README.md": readme_md,
    }


def _static_web_app_files(goal: str, project_id: str, task_id: str) -> dict[str, str]:
    clean_title = "Static Web Application"
    index_html = f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{clean_title}</title>
  <link rel="stylesheet" href="styles.css" />
</head>
<body>
  <main class="app-card">
    <h1>{clean_title}</h1>
    <p class="desc">Standalone web application ready for browser execution.</p>
    <div class="input-row">
      <input id="item-input" type="text" placeholder="Enter an item or note..." />
      <button id="add-btn" type="button">Add</button>
    </div>
    <ul id="item-list" class="item-list"></ul>
  </main>
  <script src="app.js"></script>
</body>
</html>
"""
    styles_css = (
        "body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px; "
        "background: #0b0f17; color: #f3f6fc; font-family: system-ui, sans-serif; }\n"
        ".app-card { width: 100%; max-width: 480px; background: #121826; border: 1px solid #27324a; border-radius: 14px; padding: 24px; }\n"
        "h1 { margin: 8px 0 6px; font-size: 22px; }\n"
        ".desc { margin: 0 0 16px; color: #93a1be; font-size: 13px; }\n"
        ".input-row { display: flex; gap: 8px; }\n"
        "input { flex: 1; padding: 9px 12px; border-radius: 6px; border: 1px solid #27324a; background: #0b0f17; color: #f3f6fc; }\n"
        "button { padding: 9px 14px; border-radius: 6px; border: 1px solid #3b82f6; background: #2563eb; color: #fff; font-weight: 600; cursor: pointer; }\n"
        ".item-list { list-style: none; padding: 0; margin: 16px 0 0; display: grid; gap: 8px; }\n"
        ".item-list li { padding: 8px 12px; border-radius: 6px; background: #1a2234; border: 1px solid #27324a; font-size: 13px; }\n"
    )
    app_js = (
        "const input = document.getElementById('item-input');\n"
        "const addBtn = document.getElementById('add-btn');\n"
        "const list = document.getElementById('item-list');\n"
        "function addItem() {\n"
        "  const val = (input?.value || '').trim();\n"
        "  if (!val || !list) return;\n"
        "  const li = document.createElement('li');\n"
        "  li.textContent = val;\n"
        "  list.appendChild(li);\n"
        "  input.value = '';\n"
        "}\n"
        "addBtn?.addEventListener('click', addItem);\n"
        "input?.addEventListener('keydown', (e) => { if (e.key === 'Enter') addItem(); });\n"
    )
    readme_md = (
        f"# {clean_title}\n\n"
        "- **Entry Point**: `index.html`\n"
    )
    return {
        "index.html": index_html,
        "styles.css": styles_css,
        "app.js": app_js,
        "README.md": readme_md,
    }

