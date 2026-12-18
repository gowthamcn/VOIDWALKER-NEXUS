"""Comprehensive unit & integration test suite for VOIDWALKER Python backend."""

from __future__ import annotations

import importlib.util
import io
import json
import shutil
import sys
import tempfile
import threading
import unittest
import zipfile
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "src"
if str(SRC) not in sys.path:
    sys.path.insert(0, str(SRC))

from voidwalker.config import Settings
from voidwalker.database import MemoryDB
from voidwalker.errors import ConflictError, NotFoundError, PathTraversalError, ValidationError
from voidwalker.orchestrator import VoidwalkerOrchestrator
from voidwalker.providers import MockTestEmbeddingProvider, MockTestLLMProvider, OllamaLLMProvider


class VoidwalkerBackendTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = Path(tempfile.mkdtemp(prefix="vw_test_"))
        chroma_src = ROOT / "chroma"
        chroma_dst = self.tmp / "chroma"
        if chroma_src.exists():
            shutil.copytree(chroma_src, chroma_dst)
        else:
            chroma_dst.mkdir(parents=True, exist_ok=True)

        self.settings = Settings(
            data_dir=self.tmp / "data",
            workspace_dir=self.tmp / "workspaces",
            chroma_dir=chroma_dst,
            log_dir=self.tmp / "logs",
            max_retries=2,
        )
        self.llm = MockTestLLMProvider("Verified architectural output")
        self.embedder = MockTestEmbeddingProvider()
        self.orch = VoidwalkerOrchestrator(self.settings, self.llm, self.embedder)

    def tearDown(self) -> None:
        self.orch.close()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_project_lifecycle_and_unique_id_separation(self) -> None:
        proj = self.orch.create_project("Campus Portal", "Attendance tracking workspace")
        self.assertTrue(proj["project_id"].startswith("prj_"))
        self.assertEqual(proj["label"], "Campus Portal")
        self.assertNotEqual(proj["project_id"], proj["label"])

        self.orch.soft_delete_project(proj["project_id"])
        self.assertEqual(len(self.orch.db.list_projects(include_deleted=False)), 0)
        trashed = self.orch.db.list_projects(include_deleted=True)
        self.assertEqual(len(trashed), 1)
        self.assertIsNotNone(trashed[0]["deleted_at"])

        restored = self.orch.restore_project(proj["project_id"])
        self.assertEqual(restored["label"], "Campus Portal")
        self.assertEqual(len(self.orch.db.list_projects(include_deleted=False)), 1)

        self.orch.soft_delete_project(proj["project_id"])
        self.orch.permanent_delete_project(proj["project_id"])
        self.assertIsNone(self.orch.db.get_project(proj["project_id"]))

    def test_workspace_path_traversal_blocked(self) -> None:
        proj = self.orch.create_project("Security Test")
        with self.assertRaises(PathTraversalError):
            self.orch.workspace.write_file(proj["project_id"], "../escape.txt", "bad")
        with self.assertRaises(PathTraversalError):
            self.orch.workspace.read_file(proj["project_id"], "/etc/passwd")

        self.orch.workspace.write_file(proj["project_id"], "alpha.txt", "one")
        self.orch.workspace.write_file(proj["project_id"], "beta.txt", "two")
        with self.assertRaises(ConflictError):
            self.orch.workspace.rename_file(proj["project_id"], "alpha.txt", "beta.txt")
        with self.assertRaises(PathTraversalError):
            self.orch.workspace.rename_file(proj["project_id"], "alpha.txt", "../escape.txt")
        with self.assertRaises(NotFoundError):
            self.orch.workspace.rename_file(proj["project_id"], "missing.txt", "gamma.txt")
        renamed = self.orch.workspace.rename_file(proj["project_id"], "alpha.txt", "nested/alpha_v2.txt")
        self.assertEqual(renamed["name"], "nested/alpha_v2.txt")
        self.assertEqual(self.orch.workspace.read_file(proj["project_id"], "nested/alpha_v2.txt"), "one")

    def test_manual_agent_selection_validation_and_execution(self) -> None:
        proj = self.orch.create_project("Manual Mode Project")
        with self.assertRaises(ValidationError):
            self.orch.submit_and_run_task(
                proj["project_id"], "Analyze code", execution_mode="manual", selected_agents=[]
            )

        task = self.orch.submit_and_run_task(
            proj["project_id"],
            "Design attendance schema",
            execution_mode="manual",
            selected_agents=["planner", "architect"],
        )
        self.assertEqual(task["status"], "completed")
        self.assertEqual(task["execution_mode"], "manual")
        self.assertEqual(task["selected_agents"], ["planner", "architect"])
        ran_agents = [a["agent"] for a in task["agent_activity"]]
        self.assertEqual(ran_agents, ["planner", "architect"])

    def test_autonomous_student_attendance_and_self_correction(self) -> None:
        proj = self.orch.create_project("Attendance System")
        task = self.orch.submit_and_run_task(
            proj["project_id"],
            "Build a Student Attendance Management System with SQLite storage",
            execution_mode="autonomous",
            simulate_failure=True,
        )
        self.assertEqual(task["status"], "completed")
        self.assertEqual(task["build_stage"], "Completed")
        self.assertIn("student_attendance.py", task["generated_files"])
        self.assertIn("test_student_attendance.py", task["generated_files"])
        self.assertTrue(len(task.get("verification_logs") or []) >= 1)
        self.assertIsNotNone(task["diagnosis"])
        content = self.orch.workspace.read_file(proj["project_id"], "student_attendance.py")
        self.assertIn("student_id must not be blank", content)

        clean_proj = self.orch.create_project("Clean Attendance Build")
        clean_task = self.orch.submit_and_run_task(
            clean_proj["project_id"],
            "Build a Student Attendance Management System",
            execution_mode="autonomous",
            simulate_failure=False,
        )
        self.assertEqual(clean_task["status"], "completed")
        dbg_sub = next((s for s in clean_task["subtasks"] if s["agent"] == "debugger"), None)
        self.assertIsNotNone(dbg_sub)
        self.assertEqual(dbg_sub["status"], "completed")
        self.assertTrue(any(a["agent"] == "debugger" and a["status"] == "completed" for a in clean_task["agent_activity"]))

        # Execute the generated module and verify all 5 core attendance features in SQLite
        mod_path = self.settings.workspace_dir / proj["project_id"] / "student_attendance.py"
        spec = importlib.util.spec_from_file_location("generated_student_attendance", mod_path)
        assert spec is not None and spec.loader is not None
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)

        db_file = self.tmp / "attendance_run.db"
        mgr = module.AttendanceManager(db_file)
        mgr.register_teacher("prof_ada", "secure_pass")
        self.assertTrue(mgr.login_teacher("prof_ada", "secure_pass"))
        self.assertFalse(mgr.login_teacher("prof_ada", "wrong_pass"))
        mgr.register_student("S001", "Aarav Sharma")
        self.assertEqual(len(mgr.list_students()), 1)
        mgr.mark_attendance("S001", "present", "2026-12-15")
        mgr.mark_attendance("S001", "absent", "2026-12-16")
        rep = mgr.student_report("S001")
        self.assertEqual(rep["rate"], 50.0)
        daily = mgr.class_report("2026-12-15")
        self.assertEqual(daily[0]["status"], "present")
        with self.assertRaises(ValueError):
            mgr.register_student("   ", "Blank ID")
        mgr.close()

        # Verify ZIP export contains the generated deliverables
        zip_bytes = self.orch.export_project_zip(proj["project_id"])
        with zipfile.ZipFile(io.BytesIO(zip_bytes), "r") as zf:
            names = set(zf.namelist())
            self.assertIn(f"{proj['project_id']}/student_attendance.py", names)
            self.assertIn(f"{proj['project_id']}/test_student_attendance.py", names)

    def test_approval_gate_pauses_and_resumes_or_rejects(self) -> None:
        proj = self.orch.create_project("Approval Project")
        gated = self.orch.submit_and_run_task(
            proj["project_id"],
            "Deploy student attendance schema to production",
            execution_mode="autonomous",
        )
        self.assertEqual(gated["status"], "awaiting_approval")
        self.assertIsNotNone(gated["approval_id"])

        self.orch.resolve_approval(gated["approval_id"], approve=True, note="Verified safe")
        resumed = self.orch.db.get_task(gated["task_id"])
        assert resumed is not None
        self.assertEqual(resumed["status"], "completed")

        rejected_task = self.orch.submit_and_run_task(
            proj["project_id"],
            "Drop legacy table",
            execution_mode="autonomous",
        )
        self.assertEqual(rejected_task["status"], "awaiting_approval")
        self.orch.resolve_approval(rejected_task["approval_id"], approve=False, note="Too risky")
        halted = self.orch.db.get_task(rejected_task["task_id"])
        assert halted is not None
        self.assertEqual(halted["status"], "failed")

    def test_cancel_retry_config_and_sqlite_persistence_across_reopen(self) -> None:
        proj = self.orch.create_project("Lifecycle Persistence")
        gated = self.orch.submit_and_run_task(
            proj["project_id"],
            "Deploy attendance module to production",
            execution_mode="autonomous",
        )
        self.assertEqual(gated["status"], "awaiting_approval")

        cancelled = self.orch.cancel_task(gated["task_id"])
        self.assertEqual(cancelled["status"], "cancelled")

        retried = self.orch.retry_task(gated["task_id"])
        self.assertEqual(retried["status"], "awaiting_approval")
        self.assertIsNotNone(retried["approval_id"])

        # Also run a failing self-correction task and confirm failures/diagnoses persist in SQLite
        self.orch.submit_and_run_task(
            proj["project_id"],
            "Build attendance utility",
            execution_mode="autonomous",
            simulate_failure=True,
        )

        updated_cfg = self.orch.update_config({"temperature": 0.4, "max_retries": 3, "rag_top_k": 5})
        self.assertEqual(updated_cfg["temperature"], 0.4)
        self.assertEqual(updated_cfg["max_retries"], 3)
        self.assertEqual(updated_cfg["rag_top_k"], 5)

        dbg = self.orch.get_debugging_summary()
        self.assertGreaterEqual(len(dbg["failures"]), 1)
        self.assertGreaterEqual(len(dbg["diagnoses"]), 1)

        mem = self.orch.get_memory_overview()
        self.assertGreaterEqual(mem["stats"]["total_documents"], 1)

        # Reopen MemoryDB cleanly from disk and verify SQLite records remain
        reopened = MemoryDB(self.orch.db.db_path)
        try:
            self.assertGreaterEqual(len(reopened.list_failures()), 1)
            self.assertGreaterEqual(len(reopened.list_diagnoses()), 1)
            self.assertGreaterEqual(len(reopened.list_conversations()), 1)
        finally:
            reopened.close()

    def test_rag_indexing_search_and_honest_ollama_retry_behavior(self) -> None:
        doc = self.orch.knowledge.index_knowledge(
            "Student attendance exports require teacher authentication.",
            document_type="conventions",
            agent_name="reviewer",
            project_id="prj_demo",
        )
        hits, warn = self.orch.knowledge.search("teacher authentication attendance", k=3)
        self.assertIsNone(warn)
        self.assertTrue(any(h["id"] == doc["id"] for h in hits))

        # Verify unreachable Ollama never pretends to succeed
        bad_settings = Settings(
            data_dir=self.tmp / "data",
            workspace_dir=self.tmp / "workspaces",
            chroma_dir=self.settings.chroma_dir,
            log_dir=self.tmp / "logs",
            ollama_base_url="http://127.0.0.1:59999",
            request_timeout=1,
            max_retries=0,
        )
        real_client = OllamaLLMProvider(bad_settings)
        health = real_client.health_check()
        self.assertEqual(health["status"], "unavailable")

        # Verify bounded retries succeed when Ollama recovers on attempt #2
        attempts = {"count": 0}

        class FlakyOllamaHandler(BaseHTTPRequestHandler):
            def log_message(self, format: str, *args: object) -> None:
                return

            def do_POST(self) -> None:
                length = int(self.headers.get("Content-Length", "0"))
                if length > 0:
                    self.rfile.read(length)
                attempts["count"] += 1
                if attempts["count"] == 1:
                    err_body = b"temporary busy"
                    self.send_response(503)
                    self.send_header("Content-Length", str(len(err_body)))
                    self.end_headers()
                    self.wfile.write(err_body)
                    return
                body = json.dumps(
                    {"message": {"role": "assistant", "content": "Recovered qwen3:4b response"}}
                ).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

        srv = HTTPServer(("127.0.0.1", 0), FlakyOllamaHandler)
        thread = threading.Thread(target=srv.serve_forever, daemon=True)
        thread.start()
        try:
            retry_settings = Settings(
                data_dir=self.tmp / "data",
                workspace_dir=self.tmp / "workspaces",
                chroma_dir=self.settings.chroma_dir,
                log_dir=self.tmp / "logs",
                ollama_base_url=f"http://127.0.0.1:{srv.server_port}",
                request_timeout=2,
                max_retries=2,
            )
            retrying_llm = OllamaLLMProvider(retry_settings)
            out = retrying_llm.generate("sys", "usr")
            self.assertEqual(out, "Recovered qwen3:4b response")
            self.assertEqual(attempts["count"], 2)
        finally:
            srv.shutdown()
            srv.server_close()

        with self.assertRaises(NotFoundError):
            self.orch.workspace.read_file("missing_prj", "nope.txt")

    def test_profile_persistence_and_project_memory_filter(self) -> None:
        default_profile = self.orch.db.get_profile()
        self.assertEqual(default_profile["user_id"], "user_1")
        self.assertIn("Dhruva", default_profile["name"])

        updated = self.orch.db.upsert_profile(
            {
                "user_id": "user_1",
                "name": "Dhruva Devaiah P M",
                "email": "dhruvadevaiahpm@gmail.com",
                "role": "Lead Architect",
                "organization": "CS Capstone Lab",
                "bio": "Presenting autonomous multi-agent workflow.",
            }
        )
        self.assertEqual(updated["name"], "Dhruva Devaiah P M")
        self.assertEqual(updated["role"], "Lead Architect")

        reopened = MemoryDB(self.orch.db.db_path)
        try:
            persisted = reopened.get_profile("user_1")
            self.assertEqual(persisted["organization"], "CS Capstone Lab")
        finally:
            reopened.close()

        doc_a = self.orch.knowledge.index_knowledge(
            "Use parameterized SQLite queries in attendance module.",
            document_type="conventions",
            agent_name="architect",
            project_id="prj_alpha",
        )
        doc_b = self.orch.knowledge.index_knowledge(
            "Use structured JSON exports in billing module.",
            document_type="conventions",
            agent_name="architect",
            project_id="prj_beta",
        )
        hits_alpha, warn = self.orch.knowledge.search("queries", k=5, project_id="prj_alpha")
        self.assertIsNone(warn)
        hit_ids = {h["id"] for h in hits_alpha}
        self.assertIn(doc_a["id"], hit_ids)
        self.assertNotIn(doc_b["id"], hit_ids)

    def test_zip_export_nested_exclusions_empty_error_and_isolation(self) -> None:
        empty_proj = self.orch.create_project("Empty Workspace")
        with self.assertRaises(ValidationError):
            self.orch.export_project_archive_with_meta(empty_proj["project_id"])
        with self.assertRaises(NotFoundError):
            self.orch.export_project_archive_with_meta("prj_does_not_exist")

        proj_a = self.orch.create_project("Campus Attendance Tracker", "Export test")
        proj_b = self.orch.create_project("Other Isolated Project")
        self.orch.workspace.write_file(proj_b["project_id"], "secret_other.py", "OTHER = True\n")

        self.orch.workspace.write_file(proj_a["project_id"], "index.html", "<h1>Attendance</h1>\n")
        self.orch.workspace.write_file(proj_a["project_id"], "assets/styles/main app.css", "body { color: #fff; }\n")
        self.orch.workspace.write_file(proj_a["project_id"], ".env.example", "PORT=3000\n")

        # Write files that MUST be excluded from ZIP export
        root_a = self.settings.workspace_dir / proj_a["project_id"]
        (root_a / ".env").write_text("API_KEY=secret\n", encoding="utf-8")
        (root_a / ".env.local").write_text("SECRET=123\n", encoding="utf-8")
        (root_a / "__pycache__").mkdir(exist_ok=True)
        (root_a / "__pycache__" / "mod.cpython-312.pyc").write_bytes(b"\x00\x01\x02")
        (root_a / "node_modules" / "pkg").mkdir(parents=True, exist_ok=True)
        (root_a / "node_modules" / "pkg" / "index.js").write_text("module.exports={};", encoding="utf-8")
        (root_a / "old_backup.zip").write_bytes(b"PK\x05\x06" + b"\x00" * 18)

        zip_bytes, archive_name, file_count = self.orch.export_project_archive_with_meta(proj_a["project_id"])
        self.assertEqual(archive_name, "Campus_Attendance_Tracker.zip")
        self.assertEqual(file_count, 3)

        extract_dir = self.tmp / "extracted_zip"
        with zipfile.ZipFile(io.BytesIO(zip_bytes), "r") as zf:
            self.assertIsNone(zf.testzip())
            names = set(zf.namelist())
            self.assertIn(f"{proj_a['project_id']}/index.html", names)
            self.assertIn(f"{proj_a['project_id']}/assets/styles/main app.css", names)
            self.assertIn(f"{proj_a['project_id']}/.env.example", names)
            self.assertFalse(any(".env" in n and not n.endswith(".env.example") for n in names))
            self.assertFalse(any("__pycache__" in n or "node_modules" in n or n.endswith(".zip") for n in names))
            self.assertFalse(any("secret_other" in n for n in names))
            zf.extractall(extract_dir)

        self.assertEqual(
            (extract_dir / proj_a["project_id"] / "assets" / "styles" / "main app.css").read_text(encoding="utf-8"),
            "body { color: #fff; }\n",
        )

    def test_tic_tac_toe_generation_and_live_preview_lifecycle(self) -> None:
        proj = self.orch.create_project("Tic Tac Toe Game", "Browser game")
        # Missing index.html initially
        initial_status = self.orch.get_preview_status(proj["project_id"])
        self.assertFalse(initial_status["entry_exists"])
        self.assertEqual(initial_status["status"], "stopped")
        with self.assertRaises(ValidationError):
            self.orch.start_preview(proj["project_id"])

        task = self.orch.submit_and_run_task(
            proj["project_id"],
            "Develop a playable Tic-Tac-Toe game using HTML, CSS, and JavaScript",
            execution_mode="autonomous",
        )
        self.assertEqual(task["status"], "completed")
        self.assertIn("index.html", task["generated_files"])
        self.assertIn("styles.css", task["generated_files"])
        self.assertIn("app.js", task["generated_files"])

        # Add a non-static file and .env to ensure preview strictly blocks them
        (self.settings.workspace_dir / proj["project_id"] / "helper.py").write_text("x = 1\n", encoding="utf-8")
        (self.settings.workspace_dir / proj["project_id"] / ".env").write_text("SECRET=abc\n", encoding="utf-8")

        started = self.orch.start_preview(proj["project_id"])
        self.assertEqual(started["status"], "running")
        self.assertEqual(started["project_type"], "static_html")

        html_bytes, mime_html = self.orch.workspace.read_static_preview_file(proj["project_id"], "index.html")
        self.assertIn("text/html", mime_html)
        self.assertIn(b"Tic-Tac-Toe", html_bytes)

        _, mime_css = self.orch.workspace.read_static_preview_file(proj["project_id"], "styles.css")
        self.assertIn("text/css", mime_css)
        js_bytes, mime_js = self.orch.workspace.read_static_preview_file(proj["project_id"], "app.js")
        self.assertIn("javascript", mime_js)
        self.assertIn(b"WIN_LINES", js_bytes)

        with self.assertRaises(PathTraversalError):
            self.orch.workspace.read_static_preview_file(proj["project_id"], "../escape.html")
        with self.assertRaises(PathTraversalError):
            self.orch.workspace.read_static_preview_file(proj["project_id"], "helper.py")
        with self.assertRaises(PathTraversalError):
            self.orch.workspace.read_static_preview_file(proj["project_id"], ".env")

        restarted = self.orch.restart_preview(proj["project_id"])
        self.assertEqual(restarted["status"], "running")
        self.assertEqual(restarted["restart_count"], 1)

        stopped = self.orch.stop_preview(proj["project_id"])
        self.assertEqual(stopped["status"], "stopped")

    def test_architecture_docs_conditional_and_readme_truthfulness(self) -> None:
        web_proj = self.orch.create_project("Task Hub", "REST API and SQLite task workspace")
        arch_task = self.orch.submit_and_run_task(
            web_proj["project_id"],
            "Design architecture and requirements documentation for a Task Hub with FastAPI and SQLite database",
            execution_mode="autonomous",
        )
        self.assertEqual(arch_task["status"], "completed")
        self.assertEqual(
            arch_task["selected_agents"],
            ["planner", "researcher", "architect", "reviewer", "memory"],
        )
        self.assertIn("docs/architecture/ARCHITECTURE.md", arch_task["generated_files"])
        self.assertIn("docs/architecture/API_DESIGN.md", arch_task["generated_files"])
        self.assertIn("docs/architecture/DATABASE_DESIGN.md", arch_task["generated_files"])
        self.assertIn("README.md", arch_task["generated_files"])

        readme_text = self.orch.workspace.read_file(web_proj["project_id"], "README.md")
        self.assertIn("```mermaid", readme_text)
        self.assertIn("### Implemented", readme_text)
        self.assertIn("### Tested", readme_text)
        self.assertIn("### Planned", readme_text)
        self.assertIn("not been executed yet", readme_text.lower())

        game_proj = self.orch.create_project("Mini Chess", "Standalone browser game")
        game_arch = self.orch.submit_and_run_task(
            game_proj["project_id"],
            "Design architecture for a standalone Tic-Tac-Toe browser game",
            execution_mode="autonomous",
        )
        self.assertEqual(game_arch["status"], "completed")
        self.assertIn("docs/architecture/ARCHITECTURE.md", game_arch["generated_files"])
        self.assertNotIn("docs/architecture/API_DESIGN.md", game_arch["generated_files"])
        self.assertNotIn("docs/architecture/DATABASE_DESIGN.md", game_arch["generated_files"])

    def test_folders_traversal_guard_and_non_clobbering_updates(self) -> None:
        proj = self.orch.create_project("Folder Isolation", "Nested directories")
        folders = self.orch.create_folder(proj["project_id"], "docs/design")
        self.assertIn("docs", folders)
        self.assertIn("docs/design", folders)

        with self.assertRaises(PathTraversalError):
            self.orch.create_folder(proj["project_id"], "../outside")

        self.orch.workspace.write_file(proj["project_id"], "docs/design/spec.md", "v1\n")
        self.orch.workspace.write_file(proj["project_id"], "keep.txt", "untouched\n")
        self.orch.workspace.write_file(proj["project_id"], "docs/design/spec.md", "v2\n")
        self.assertEqual(self.orch.workspace.read_file(proj["project_id"], "keep.txt"), "untouched\n")

    def test_approval_resumption_completes_workflow(self) -> None:
        proj = self.orch.create_project("Gated Build", "Approval gate resume test")
        task = self.orch.submit_and_run_task(
            proj["project_id"],
            "Build a tiny module with deploy approval gate",
            execution_mode="autonomous",
            require_approval=True,
        )
        self.assertEqual(task["status"], "awaiting_approval")
        self.assertIsNotNone(task["approval_id"])

        approval = self.orch.resolve_approval(task["approval_id"], approve=True, note="Looks good")
        self.assertEqual(approval["status"], "approved")
        resumed = self.orch.db.get_task(task["task_id"])
        assert resumed is not None
        self.assertEqual(resumed["status"], "completed")
        self.assertIn("docs/architecture/ARCHITECTURE.md", resumed["generated_files"])
        self.assertIn("README.md", resumed["generated_files"])

    def test_natural_language_architecture_intents_and_domain_detection(self) -> None:
        from voidwalker.architecture_generator import classify_task_intent

        phrases = [
            "Create the architecture for this project.",
            "Design the system architecture.",
            "Plan the technical architecture.",
            "Generate the project structure.",
            "Create the architecture and README.",
            "Analyse my project and design its architecture.",
            "Update the existing architecture based on the latest requirements.",
        ]
        for phrase in phrases:
            intent = classify_task_intent(phrase, project_label="Sample Portal", project_description="Sample web portal")
            self.assertEqual(intent["selected_agents"], ["planner", "researcher", "architect", "reviewer", "memory"])

        fac = self.orch.create_project(
            "Faculty Attendance Management System",
            "Portal for faculty attendance marking, rosters, and reports",
        )
        fac_task = self.orch.submit_and_run_task(
            fac["project_id"],
            "Design the complete system architecture.",
            execution_mode="autonomous",
        )
        self.assertEqual(fac_task["status"], "completed")
        self.assertIn("docs/architecture/DATABASE_DESIGN.md", fac_task["generated_files"])
        self.assertIn("docs/architecture/API_DESIGN.md", fac_task["generated_files"])
        self.assertIn("erDiagram", self.orch.workspace.read_file(fac["project_id"], "docs/architecture/DATABASE_DESIGN.md"))

        fe = self.orch.create_project("Frontend Only App", "Frontend-only portfolio with no backend")
        fe_task = self.orch.submit_and_run_task(
            fe["project_id"],
            "Create the architecture.",
            execution_mode="autonomous",
        )
        self.assertEqual(fe_task["status"], "completed")
        self.assertIn("docs/architecture/ARCHITECTURE.md", fe_task["generated_files"])
        self.assertNotIn("docs/architecture/API_DESIGN.md", fe_task["generated_files"])
        self.assertNotIn("docs/architecture/DATABASE_DESIGN.md", fe_task["generated_files"])


if __name__ == "__main__":
    unittest.main()
