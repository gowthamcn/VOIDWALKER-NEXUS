"""LangGraph StateGraph + deterministic fallback multi-agent orchestrator."""

from __future__ import annotations

import io
import json
import queue
import re
import threading
import time
import uuid
import zipfile
from typing import Any, TypedDict

from .agents import AgentContext, build_agent_registry
from .config import Settings
from .database import MemoryDB
from .errors import NotFoundError, ValidationError
from .models import AGENT_DEFINITIONS, AgentStatus, CANONICAL_AGENT_ORDER, ExecutionMode
from .providers import EmbeddingProvider, LLMProvider, OllamaEmbeddingProvider, OllamaLLMProvider
from .rag import KnowledgeService, PurePythonVectorStore
from .workspace import WorkspaceManager

SENSITIVE_KEYWORDS = re.compile(
    r"\b(delete|drop|wipe|truncate|production|deploy|release|external_api|overwrite)\b",
    re.IGNORECASE,
)

try:
    from langgraph.graph import END, START, StateGraph

    LANGGRAPH_AVAILABLE = True
except ImportError:  # pragma: no cover - verified in environments without langgraph wheel
    END = "__end__"
    START = "__start__"
    StateGraph = None
    LANGGRAPH_AVAILABLE = False


class GraphExecutionState(TypedDict, total=False):
    task_id: str
    shared_state: dict[str, Any]
    selected_agents: list[str]
    current_index: int
    retries: int
    halted: bool


class VoidwalkerOrchestrator:
    """Coordinates projects, tasks, approvals, RAG retrieval, SSE events, and 8-agent workflows."""

    def __init__(
        self,
        settings: Settings,
        llm_provider: LLMProvider | None = None,
        embedding_provider: EmbeddingProvider | None = None,
    ) -> None:
        self.settings = settings
        self.db = MemoryDB(settings.data_dir / "voidwalker.db")
        self.workspace = WorkspaceManager(settings.workspace_dir)
        self.llm: LLMProvider = llm_provider or OllamaLLMProvider(settings)
        self.embedder: EmbeddingProvider = embedding_provider or OllamaEmbeddingProvider(settings)
        self.vector_store = PurePythonVectorStore(settings.chroma_dir, self.embedder)
        self.knowledge = KnowledgeService(self.vector_store)
        self.agents = build_agent_registry()
        self.workflow_engine = "langgraph_stategraph" if LANGGRAPH_AVAILABLE else "python_state_machine"
        self.active_agent: str | None = None
        self.active_task_id: str | None = None
        self.handoffs: list[dict[str, Any]] = []
        self.preview_sessions: dict[str, dict[str, Any]] = {}
        self._sse_lock = threading.Lock()
        self._run_lock = threading.Lock()
        self._running_task_ids: set[str] = set()
        self._global_subscribers: set[queue.Queue[dict[str, Any]]] = set()
        self._task_subscribers: dict[str, set[queue.Queue[dict[str, Any]]]] = {}
        self.agent_states: dict[str, dict[str, Any]] = {
            d["id"]: {
                **d,
                "status": AgentStatus.IDLE.value,
                "active_task_id": None,
                "current_subtask": "",
                "runs": 0,
                "successes": 0,
                "errors": 0,
                "confidence": 0.95,
                "last_output": "",
                "last_run_at": None,
            }
            for d in AGENT_DEFINITIONS
        }
        self._compiled_graph = self._build_langgraph_workflow() if LANGGRAPH_AVAILABLE else None

    def _build_langgraph_workflow(self) -> Any:
        """Build real LangGraph StateGraph wiring all 8 specialized agents and conditional edges."""
        builder = StateGraph(GraphExecutionState)

        def _mark_subtask_skipped(state: GraphExecutionState, agent_id: str) -> None:
            task = self.db.get_task(state["task_id"])
            subtasks = state.get("shared_state", {}).get("subtasks") or (task.get("subtasks") if task else None) or []
            changed = False
            for st in subtasks:
                if st.get("agent") == agent_id and st.get("status") == "pending":
                    st["status"] = "skipped"
                    changed = True
            if changed and task:
                task["subtasks"] = subtasks
                self.db.save_task(task)

        def make_node(agent_id: str):
            def _node(state: GraphExecutionState) -> GraphExecutionState:
                task = self.db.get_task(state["task_id"])
                if not task or task["status"] in ("cancelled", "failed"):
                    return {**state, "halted": True}
                started_at = float(state["shared_state"].get("_started_at", 0.0) or 0.0)
                timeout_budget = max(15.0, float(self.settings.request_timeout) * 4.0)
                if started_at and (time.monotonic() - started_at) > timeout_budget:
                    self._fail_task_safely(task["task_id"], agent_id, f"Task exceeded execution timeout ({int(timeout_budget)}s)")
                    return {**state, "halted": True}
                selected = state.get("selected_agents") or list(CANONICAL_AGENT_ORDER)
                if agent_id not in selected:
                    _mark_subtask_skipped(state, agent_id)
                    return state
                step_result = self._execute_single_stage(task, agent_id, state["shared_state"], state.get("retries", 0))
                return {
                    **state,
                    "retries": step_result["retries"],
                    "halted": step_result["halted"],
                }

            return _node

        for agent_id in CANONICAL_AGENT_ORDER:
            builder.add_node(agent_id, make_node(agent_id))

        builder.add_edge(START, "planner")
        builder.add_edge("planner", "researcher")
        builder.add_edge("researcher", "architect")

        def after_architect(state: GraphExecutionState) -> str:
            if state.get("halted"):
                return END
            selected = state.get("selected_agents") or list(CANONICAL_AGENT_ORDER)
            if "developer" in selected or "tester" in selected:
                return "developer"
            if "reviewer" in selected:
                return "reviewer"
            if "memory" in selected:
                return "memory"
            return END

        builder.add_conditional_edges(
            "architect",
            after_architect,
            {"developer": "developer", "reviewer": "reviewer", "memory": "memory", END: END},
        )

        def after_developer(state: GraphExecutionState) -> str:
            if state.get("halted"):
                return END
            selected = state.get("selected_agents") or list(CANONICAL_AGENT_ORDER)
            if "tester" in selected or state["shared_state"].get("needs_debugger"):
                return "tester"
            if "reviewer" in selected:
                return "reviewer"
            if "memory" in selected:
                return "memory"
            return END

        builder.add_conditional_edges(
            "developer",
            after_developer,
            {"tester": "tester", "reviewer": "reviewer", "memory": "memory", END: END},
        )

        def after_tester(state: GraphExecutionState) -> str:
            if state.get("halted"):
                return END
            selected = state.get("selected_agents") or list(CANONICAL_AGENT_ORDER)
            if state["shared_state"].get("needs_debugger") or "debugger" in selected:
                return "debugger"
            if "reviewer" in selected:
                return "reviewer"
            if "memory" in selected:
                return "memory"
            return END

        builder.add_conditional_edges(
            "tester",
            after_tester,
            {"debugger": "debugger", "reviewer": "reviewer", "memory": "memory", END: END},
        )

        def after_debugger(state: GraphExecutionState) -> str:
            if state.get("halted"):
                return END
            if state["shared_state"].get("apply_debugger_patch"):
                state["shared_state"]["apply_debugger_patch"] = False
                state["shared_state"]["debugger_patched_in_retry"] = True
                return "developer"
            selected = state.get("selected_agents") or list(CANONICAL_AGENT_ORDER)
            if "reviewer" in selected:
                return "reviewer"
            if "memory" in selected:
                return "memory"
            return END

        builder.add_conditional_edges(
            "debugger",
            after_debugger,
            {"developer": "developer", "reviewer": "reviewer", "memory": "memory", END: END},
        )
        builder.add_edge("reviewer", "memory")
        builder.add_edge("memory", END)
        return builder.compile()

    def subscribe(self, task_id: str | None = None) -> queue.Queue[dict[str, Any]]:
        q: queue.Queue[dict[str, Any]] = queue.Queue(maxsize=100)
        with self._sse_lock:
            if task_id:
                self._task_subscribers.setdefault(task_id, set()).add(q)
            else:
                self._global_subscribers.add(q)
        return q

    def unsubscribe(self, q: queue.Queue[dict[str, Any]], task_id: str | None = None) -> None:
        with self._sse_lock:
            if task_id:
                self._task_subscribers.get(task_id, set()).discard(q)
            else:
                self._global_subscribers.discard(q)

    def _publish_sse(self, task_id: str | None, payload: dict[str, Any]) -> None:
        with self._sse_lock:
            targets = list(self._global_subscribers)
            if task_id:
                targets.extend(self._task_subscribers.get(task_id, set()))
        for subscriber in targets:
            try:
                subscriber.put_nowait(payload)
            except queue.Full:
                pass

    def create_project(self, name: str, description: str = "", user_id: str = "user_1") -> dict[str, Any]:
        cleaned_name = name.strip()
        if not cleaned_name:
            raise ValidationError("Project name is required")
        project_id = f"prj_{uuid.uuid4().hex[:8]}"
        while self.db.get_project(project_id) is not None:
            project_id = f"prj_{uuid.uuid4().hex[:8]}"
        record = self.db.upsert_project(project_id, cleaned_name, description.strip(), user_id)
        self.workspace.ensure_project_dir(project_id)
        self._record_event(
            None,
            project_id,
            "project_created",
            "system",
            f"Created project {cleaned_name}",
            description or project_id,
        )
        return record

    def soft_delete_project(self, project_id: str) -> None:
        if not self.db.soft_delete_project(project_id):
            raise NotFoundError(f"Project not found: {project_id}")
        self.preview_sessions.pop(project_id, None)

    def restore_project(self, project_id: str) -> dict[str, Any]:
        if not self.db.restore_project(project_id):
            raise NotFoundError(f"Deleted project not found in trash: {project_id}")
        proj = self.db.get_project(project_id)
        assert proj is not None
        return proj

    def permanent_delete_project(self, project_id: str) -> None:
        proj = self.db.get_project(project_id)
        if not proj:
            raise NotFoundError(f"Project not found: {project_id}")
        self.preview_sessions.pop(project_id, None)
        self.workspace.delete_project_dir(project_id)
        self.db.permanent_delete_project(project_id)

    def create_folder(self, project_id: str, folder_path: str) -> list[str]:
        proj = self.db.get_project(project_id)
        if not proj or proj.get("deleted_at") is not None:
            raise NotFoundError(f"Active project not found: {project_id}")
        self.workspace.ensure_folder(project_id, folder_path)
        return self.workspace.list_folders(project_id)

    def list_folders(self, project_id: str) -> list[str]:
        proj = self.db.get_project(project_id)
        if not proj or proj.get("deleted_at") is not None:
            raise NotFoundError(f"Active project not found: {project_id}")
        return self.workspace.list_folders(project_id)

    @staticmethod
    def safe_zip_filename(label: str, project_id: str) -> str:
        sanitized = re.sub(r"[^A-Za-z0-9._-]+", "_", (label or "").strip()).strip("._-")
        base = sanitized[:80] if sanitized else project_id
        return f"{base}.zip"

    def export_project_archive_with_meta(self, project_id: str) -> tuple[bytes, str, int]:
        proj = self.db.get_project(project_id)
        if not proj or proj.get("deleted_at") is not None:
            raise NotFoundError(f"Active project not found: {project_id}")
        files = self.workspace.list_exportable_files(project_id)
        if not files:
            raise ValidationError(
                f"Project '{proj['label']}' has no exportable files. Generate or add files before exporting."
            )
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for f in files:
                file_path = self.workspace.resolve_file_path(project_id, f["name"])
                zf.write(file_path, arcname=f"{project_id}/{f['name']}")
        return buf.getvalue(), self.safe_zip_filename(proj["label"], project_id), len(files)

    def export_project_zip(self, project_id: str) -> bytes:
        data, _filename, _count = self.export_project_archive_with_meta(project_id)
        return data

    def get_preview_status(self, project_id: str) -> dict[str, Any]:
        proj = self.db.get_project(project_id)
        if not proj or proj.get("deleted_at") is not None:
            raise NotFoundError(f"Active project not found: {project_id}")
        info = self.workspace.detect_preview_info(project_id)
        sess = self.preview_sessions.get(project_id)
        is_running = bool(sess and sess.get("status") == "running" and info["has_index_html"])
        if sess and sess.get("status") == "running" and not info["has_index_html"]:
            sess["status"] = "stopped"
        return {
            "project_id": project_id,
            "project_name": proj["label"],
            **info,
            "status": "running" if is_running else "stopped",
            "preview_url": f"/api/v1/projects/{project_id}/preview/app/" if is_running else None,
            "started_at": sess.get("started_at") if is_running and sess else None,
            "restart_count": sess.get("restart_count", 0) if sess else 0,
        }

    def start_preview(self, project_id: str) -> dict[str, Any]:
        proj = self.db.get_project(project_id)
        if not proj or proj.get("deleted_at") is not None:
            raise NotFoundError(f"Active project not found: {project_id}")
        info = self.workspace.detect_preview_info(project_id)
        if not info["has_index_html"]:
            raise ValidationError(
                f"Entry file index.html is missing in project '{proj['label']}'. Generate or add index.html before running the preview."
            )
        prev = self.preview_sessions.get(project_id)
        self.preview_sessions[project_id] = {
            "status": "running",
            "started_at": time.time(),
            "restart_count": prev.get("restart_count", 0) if prev else 0,
        }
        self._record_event(
            None,
            project_id,
            "preview_started",
            "system",
            f"Started live preview for {proj['label']}",
            "Serving static workspace from index.html",
        )
        return self.get_preview_status(project_id)

    def stop_preview(self, project_id: str) -> dict[str, Any]:
        proj = self.db.get_project(project_id)
        if not proj or proj.get("deleted_at") is not None:
            raise NotFoundError(f"Active project not found: {project_id}")
        prev = self.preview_sessions.get(project_id)
        self.preview_sessions[project_id] = {
            "status": "stopped",
            "started_at": None,
            "restart_count": prev.get("restart_count", 0) if prev else 0,
        }
        return self.get_preview_status(project_id)

    def restart_preview(self, project_id: str) -> dict[str, Any]:
        proj = self.db.get_project(project_id)
        if not proj or proj.get("deleted_at") is not None:
            raise NotFoundError(f"Active project not found: {project_id}")
        info = self.workspace.detect_preview_info(project_id)
        if not info["has_index_html"]:
            self.preview_sessions.pop(project_id, None)
            raise ValidationError(
                f"Entry file index.html is missing in project '{proj['label']}'. Cannot restart preview."
            )
        prev = self.preview_sessions.get(project_id)
        self.preview_sessions[project_id] = {
            "status": "running",
            "started_at": time.time(),
            "restart_count": (prev.get("restart_count", 0) if prev else 0) + 1,
        }
        return self.get_preview_status(project_id)

    def resolve_agents(
        self,
        execution_mode: str,
        selected_agents: list[str] | None,
        goal: str = "",
        simulate_failure: bool = False,
        project_label: str = "",
        project_description: str = "",
        existing_files: list[str] | None = None,
    ) -> tuple[str, list[str]]:
        from .architecture_generator import classify_task_intent

        mode = (execution_mode or ExecutionMode.AUTONOMOUS.value).strip().lower()
        if mode not in (ExecutionMode.AUTONOMOUS.value, ExecutionMode.MANUAL.value):
            raise ValidationError(f"Unsupported execution_mode: {execution_mode!r}")

        if mode == ExecutionMode.AUTONOMOUS.value:
            intent = classify_task_intent(
                goal,
                project_label=project_label,
                project_description=project_description,
                existing_files=existing_files,
                simulate_failure=simulate_failure,
            )
            return mode, intent["selected_agents"]

        if not selected_agents:
            raise ValidationError("Manual mode requires at least one selected agent")
        normalized = [str(a).strip().lower() for a in selected_agents if str(a).strip()]
        invalid = [a for a in normalized if a not in self.agents]
        if invalid:
            raise ValidationError(f"Unknown agent(s): {', '.join(invalid)}")
        ordered = [a for a in CANONICAL_AGENT_ORDER if a in normalized]
        return mode, ordered

    def _fail_task_safely(self, task_id: str, agent_id: str | None, error_msg: str) -> None:
        now = time.time()
        task = self.db.get_task(task_id)
        if not task or task["status"] in ("cancelled", "failed", "completed"):
            return
        task["status"] = "failed"
        task["active_agent"] = None
        task["error"] = error_msg
        task["current_subtask"] = f"Stopped safely at {agent_id or 'orchestrator'}"
        task["updated_at"] = now
        self.active_agent = None
        self.active_task_id = None
        if agent_id and agent_id in self.agent_states:
            self.agent_states[agent_id]["errors"] += 1
            self.agent_states[agent_id]["status"] = AgentStatus.FAILED.value
            self.agent_states[agent_id]["active_task_id"] = None
        self.db.save_failure(
            {
                "id": f"fail_{uuid.uuid4().hex[:8]}",
                "task_id": task_id,
                "project_id": task["project_id"],
                "agent": agent_id or "orchestrator",
                "error": error_msg,
                "retry_count": 0,
                "resolved": False,
                "timestamp": now,
            }
        )
        self.db.save_task(task)
        self._record_event(task_id, task["project_id"], "error", agent_id or "system", "Task execution failed", error_msg)
        self._publish_sse(task_id, {"type": "status_update", "task_id": task_id, "status": "failed", "error": error_msg})

    def submit_and_run_task(
        self,
        project_id: str,
        goal: str,
        execution_mode: str = "autonomous",
        selected_agents: list[str] | None = None,
        require_approval: bool = False,
        simulate_failure: bool = False,
        user_id: str = "user_1",
        background: bool = False,
    ) -> dict[str, Any]:
        cleaned_goal = goal.strip()
        if not cleaned_goal:
            raise ValidationError("Task description is required")
        proj = self.db.get_project(project_id)
        if not proj or proj.get("deleted_at") is not None:
            raise NotFoundError(f"Active project not found: {project_id}")

        existing_files = [f["name"] for f in self.workspace.list_files(project_id)]
        mode, agents_to_run = self.resolve_agents(
            execution_mode,
            selected_agents,
            goal=cleaned_goal,
            simulate_failure=simulate_failure,
            project_label=proj.get("label", ""),
            project_description=proj.get("description", ""),
            existing_files=existing_files,
        )
        needs_approval = bool(require_approval or SENSITIVE_KEYWORDS.search(cleaned_goal))

        now = time.time()
        task: dict[str, Any] = {
            "task_id": f"task_{uuid.uuid4().hex[:10]}",
            "project_id": project_id,
            "user_id": user_id,
            "original_task": cleaned_goal,
            "execution_mode": mode,
            "selected_agents": agents_to_run,
            "status": "pending",
            "active_agent": agents_to_run[0],
            "current_subtask": "Queued for execution",
            "requires_approval": needs_approval,
            "simulate_failure": simulate_failure,
            "approval_id": None,
            "subtasks": [],
            "agent_activity": [],
            "generated_files": [],
            "file_changes": [],
            "verification_logs": [],
            "build_stage": "Planning",
            "stack_type": None,
            "retrieved_docs": [],
            "diagnosis": None,
            "result": None,
            "error": None,
            "created_at": now,
            "updated_at": now,
        }
        self.db.save_task(task)
        self.db.add_conversation(
            {
                "id": f"conv_{uuid.uuid4().hex[:8]}",
                "task_id": task["task_id"],
                "project_id": project_id,
                "role": "user",
                "agent": "user",
                "summary": cleaned_goal,
                "timestamp": now,
            }
        )
        self._record_event(task["task_id"], project_id, "task_submitted", agents_to_run[0], "Task submitted", cleaned_goal)
        self._publish_sse(task["task_id"], {"type": "status_update", "task_id": task["task_id"], "status": "pending"})

        initial_shared = {
            "project_label": proj.get("label", ""),
            "project_description": proj.get("description", ""),
            "_started_at": time.monotonic(),
        }

        if background:
            worker = threading.Thread(
                target=self._run_workflow_for_task,
                args=(task["task_id"], 0, initial_shared),
                daemon=True,
            )
            worker.start()
            return task

        self._run_workflow_for_task(task["task_id"], 0, initial_shared)
        return self.db.get_task(task["task_id"]) or task

    def _run_workflow_for_task(self, task_id: str, start_index: int, shared_state: dict[str, Any]) -> None:
        with self._run_lock:
            if task_id in self._running_task_ids:
                return
            self._running_task_ids.add(task_id)

        try:
            task = self.db.get_task(task_id)
            if not task:
                return
            proj = self.db.get_project(task["project_id"])
            shared_state.setdefault("project_label", proj.get("label", "") if proj else "")
            shared_state.setdefault("project_description", proj.get("description", "") if proj else "")
            shared_state.setdefault("_started_at", time.monotonic())

            if self._compiled_graph is not None and start_index == 0 and task["execution_mode"] == ExecutionMode.AUTONOMOUS.value:
                final_state = self._compiled_graph.invoke(
                    {
                        "task_id": task_id,
                        "shared_state": shared_state,
                        "selected_agents": task["selected_agents"],
                        "current_index": 0,
                        "retries": 0,
                        "halted": False,
                    }
                )
                refreshed = self.db.get_task(task_id)
                if refreshed and not final_state.get("halted") and refreshed["status"] not in ("completed", "failed", "cancelled", "awaiting_approval"):
                    self._finalize_completed(refreshed)
                return
            self._run_pipeline(task, start_index=start_index, shared_state=shared_state)
        except Exception as exc:
            self._fail_task_safely(task_id, self.active_agent, f"Unhandled execution error: {exc}")
        finally:
            with self._run_lock:
                self._running_task_ids.discard(task_id)

    def _execute_single_stage(
        self,
        task: dict[str, Any],
        agent_id: str,
        shared_state: dict[str, Any],
        retries: int,
    ) -> dict[str, Any]:
        # Sensitive operation gate prior to developer mutations (or architect when developer not selected)
        selected = task["selected_agents"]
        is_gate_stage = agent_id == "developer" or (agent_id == "architect" and "developer" not in selected)
        if (
            is_gate_stage
            and task["requires_approval"]
            and not shared_state.get("approval_granted")
            and task.get("approval_id") is None
        ):
            appr_id = f"appr_{uuid.uuid4().hex[:8]}"
            reason = "Sensitive/protected workspace mutation requires human approval before code execution."
            approval = {
                "approval_id": appr_id,
                "task_id": task["task_id"],
                "project_id": task["project_id"],
                "agent": agent_id,
                "operation": f"Write and execute workspace changes for '{task['original_task'][:60]}'",
                "reason": reason,
                "risk_level": "high" if SENSITIVE_KEYWORDS.search(task["original_task"]) else "medium",
                "status": "pending",
                "note": None,
                "created_at": time.time(),
                "resolved_at": None,
            }
            self.db.save_approval(approval)
            task["status"] = "awaiting_approval"
            task["approval_id"] = appr_id
            task["active_agent"] = agent_id
            task["current_subtask"] = reason
            task["updated_at"] = time.time()
            self.active_agent = agent_id
            self.active_task_id = task["task_id"]
            self.agent_states[agent_id]["status"] = AgentStatus.WAITING.value
            self.agent_states[agent_id]["active_task_id"] = task["task_id"]
            self.db.save_task(task)
            self._record_event(task["task_id"], task["project_id"], "approval_required", agent_id, "Approval required", reason)
            self._publish_sse(task["task_id"], {"type": "approval_required", "task_id": task["task_id"], "approval_id": appr_id, "active_agent": agent_id})
            return {"halted": True, "retries": retries, "retry_tester": False}

        prev = self.active_agent
        self.active_agent = agent_id
        self.active_task_id = task["task_id"]
        if prev != agent_id:
            handoff = {
                "id": f"ho_{uuid.uuid4().hex[:8]}",
                "task_id": task["task_id"],
                "from_agent": prev,
                "to_agent": agent_id,
                "reason": f"Executing {agent_id} stage",
                "timestamp": time.time(),
            }
            self.handoffs.insert(0, handoff)
            self.handoffs = self.handoffs[:100]
            self._record_event(task["task_id"], task["project_id"], "agent_switch", agent_id, f"Switched to {agent_id}", handoff["reason"])
            self._publish_sse(task["task_id"], {"type": "agent_switch", "task_id": task["task_id"], "from_agent": prev, "to_agent": agent_id})

        stage_labels = {
            "planner": "Planning",
            "researcher": "Researching",
            "architect": "Designing",
            "developer": "Building",
            "tester": "Verifying",
            "debugger": "Self-Healing",
            "reviewer": "Reviewing",
            "memory": "Indexing Memory",
        }
        self.agent_states[agent_id]["status"] = AgentStatus.RUNNING.value
        self.agent_states[agent_id]["active_task_id"] = task["task_id"]
        self.agent_states[agent_id]["runs"] += 1
        task["status"] = "running"
        task["active_agent"] = agent_id
        task["build_stage"] = stage_labels.get(agent_id, agent_id.title())
        task["current_subtask"] = f"Running {agent_id}"
        self.db.save_task(task)

        ctx = AgentContext(
            task=task,
            llm=self.llm,
            knowledge=self.knowledge,
            workspace=self.workspace,
            shared_state=shared_state,
        )
        outcome = self.agents[agent_id].execute(ctx)
        now = time.time()
        self.agent_states[agent_id]["last_run_at"] = now
        self.agent_states[agent_id]["last_output"] = outcome.output
        self.agent_states[agent_id]["confidence"] = outcome.confidence
        self.agent_states[agent_id]["active_task_id"] = None

        task["agent_activity"].append(
            {
                "agent": agent_id,
                "status": outcome.status,
                "output": outcome.output,
                "confidence": outcome.confidence,
                "timestamp": now,
            }
        )
        if "subtasks" in shared_state:
            task["subtasks"] = shared_state["subtasks"]
        prev_files = list(task.get("generated_files") or [])
        task["generated_files"] = shared_state.get("generated_files", prev_files)
        if shared_state.get("verification_logs"):
            task["verification_logs"] = shared_state["verification_logs"]
        if task["generated_files"] != prev_files:
            existing_changes = {fc.get("path"): fc for fc in (task.get("file_changes") or []) if isinstance(fc, dict)}
            for fp in task["generated_files"]:
                if fp not in existing_changes:
                    existing_changes[fp] = {"path": fp, "action": "modified" if fp in prev_files else "created"}
            task["file_changes"] = list(existing_changes.values())
        if task["generated_files"] and (agent_id in ("architect", "developer", "tester") or task["generated_files"] != prev_files):
            if agent_id in ("architect", "developer"):
                self._record_event(
                    task["task_id"],
                    task["project_id"],
                    "file_generated",
                    agent_id,
                    f"Generated {len(task['generated_files'])} workspace file(s)",
                    ", ".join(task["generated_files"]),
                )
            self._publish_sse(
                task["task_id"],
                {
                    "type": "file_generated",
                    "task_id": task["task_id"],
                    "project_id": task["project_id"],
                    "files": task["generated_files"],
                    "file_changes": task.get("file_changes", []),
                    "active_agent": agent_id,
                },
            )
        task["retrieved_docs"] = shared_state.get("retrieved_docs", task["retrieved_docs"])
        if "diagnosis" in shared_state:
            task["diagnosis"] = shared_state["diagnosis"]

        if outcome.status in (AgentStatus.FAILED.value, AgentStatus.UNAVAILABLE.value):
            self.agent_states[agent_id]["errors"] += 1
            self.agent_states[agent_id]["status"] = outcome.status
            self.db.save_failure(
                {
                    "id": f"fail_{uuid.uuid4().hex[:8]}",
                    "task_id": task["task_id"],
                    "project_id": task["project_id"],
                    "agent": agent_id,
                    "error": outcome.output,
                    "retry_count": retries,
                    "resolved": False,
                    "timestamp": now,
                }
            )

            if agent_id == "tester" and "debugger" in selected and retries < self.settings.max_retries:
                retries += 1
                shared_state["needs_debugger"] = True
                return {"halted": False, "retries": retries, "retry_tester": True}

            task["status"] = "failed"
            task["active_agent"] = None
            task["error"] = outcome.output
            task["current_subtask"] = f"Stopped at {agent_id}"
            task["updated_at"] = now
            self.active_agent = None
            self.active_task_id = None
            self.db.save_task(task)
            self._record_event(task["task_id"], task["project_id"], "error", agent_id, f"{agent_id} failed", outcome.output)
            self._publish_sse(task["task_id"], {"type": "status_update", "task_id": task["task_id"], "status": "failed", "error": outcome.output})
            return {"halted": True, "retries": retries, "retry_tester": False}

        if agent_id == "debugger" and shared_state.get("diagnosis"):
            diag = shared_state["diagnosis"]
            self.db.save_diagnosis(
                {
                    "id": f"diag_{uuid.uuid4().hex[:8]}",
                    "task_id": task["task_id"],
                    "project_id": task["project_id"],
                    "agent": "debugger",
                    "root_cause": diag.get("root_cause", ""),
                    "evidence": "Automated failure diagnosis",
                    "proposed_correction": diag.get("proposed_correction", ""),
                    "confidence": diag.get("confidence", 0.94),
                    "retry_count": max(1, retries),
                    "status": "patched",
                    "timestamp": now,
                }
            )
            self.db.mark_task_failures_resolved(task["task_id"])
            if shared_state.get("needs_debugger"):
                shared_state["apply_debugger_patch"] = True
            shared_state["needs_debugger"] = False

        self.agent_states[agent_id]["successes"] += 1
        self.agent_states[agent_id]["status"] = AgentStatus.COMPLETED.value
        for st in task.get("subtasks") or []:
            if st.get("agent") == agent_id:
                st["status"] = "completed"
        task["updated_at"] = now
        self.db.save_task(task)
        return {"halted": False, "retries": retries, "retry_tester": False}

    def _run_pipeline(
        self,
        task: dict[str, Any],
        start_index: int,
        shared_state: dict[str, Any],
    ) -> dict[str, Any]:
        agents_to_run: list[str] = task["selected_agents"]
        retries = 0
        idx = start_index
        started_at = float(shared_state.get("_started_at") or time.monotonic())
        timeout_budget = max(15.0, float(self.settings.request_timeout) * 4.0)

        while idx < len(agents_to_run):
            fresh = self.db.get_task(task["task_id"])
            if fresh and fresh["status"] == "cancelled":
                return fresh
            if (time.monotonic() - started_at) > timeout_budget:
                self._fail_task_safely(task["task_id"], agents_to_run[idx], f"Task exceeded execution timeout ({int(timeout_budget)}s)")
                return self.db.get_task(task["task_id"]) or task

            agent_id = agents_to_run[idx]
            step = self._execute_single_stage(task, agent_id, shared_state, retries)
            retries = step["retries"]
            if step["halted"]:
                return self.db.get_task(task["task_id"]) or task

            if step["retry_tester"] and agent_id == "tester":
                dbg_ctx = AgentContext(
                    task=task,
                    llm=self.llm,
                    knowledge=self.knowledge,
                    workspace=self.workspace,
                    shared_state=shared_state,
                )
                dbg_res = self.agents["debugger"].execute(dbg_ctx)
                now = time.time()
                task["agent_activity"].append(
                    {
                        "agent": "debugger",
                        "status": dbg_res.status,
                        "output": dbg_res.output,
                        "confidence": dbg_res.confidence,
                        "timestamp": now,
                    }
                )
                if shared_state.get("diagnosis"):
                    diag = shared_state["diagnosis"]
                    task["diagnosis"] = diag
                    self.db.save_diagnosis(
                        {
                            "id": f"diag_{uuid.uuid4().hex[:8]}",
                            "task_id": task["task_id"],
                            "project_id": task["project_id"],
                            "agent": "debugger",
                            "root_cause": diag.get("root_cause", ""),
                            "evidence": "Automated failure diagnosis",
                            "proposed_correction": diag.get("proposed_correction", ""),
                            "confidence": diag.get("confidence", 0.94),
                            "retry_count": retries,
                            "status": "patched",
                            "timestamp": now,
                        }
                    )
                    self.db.mark_task_failures_resolved(task["task_id"])
                if "developer" in agents_to_run:
                    dev_res = self.agents["developer"].execute(dbg_ctx)
                    task["agent_activity"].append(
                        {
                            "agent": "developer",
                            "status": dev_res.status,
                            "output": dev_res.output,
                            "confidence": dev_res.confidence,
                            "timestamp": time.time(),
                        }
                    )
                    task["generated_files"] = shared_state.get("generated_files", task["generated_files"])
                shared_state["needs_debugger"] = False
                shared_state["debugger_patched_in_retry"] = True
                continue

            idx += 1

        return self._finalize_completed(task)

    def _finalize_completed(self, task: dict[str, Any]) -> dict[str, Any]:
        now = time.time()
        agents_to_run = task["selected_agents"]
        task["status"] = "completed"
        task["active_agent"] = None
        task["build_stage"] = "Completed"
        task["current_subtask"] = "Completed"
        task["result"] = f"Completed ({task['execution_mode']} mode) using {', '.join(agents_to_run)}."
        task["updated_at"] = now
        self.active_agent = None
        self.active_task_id = None
        self.db.save_task(task)
        self.db.add_conversation(
            {
                "id": f"conv_{uuid.uuid4().hex[:8]}",
                "task_id": task["task_id"],
                "project_id": task["project_id"],
                "role": "assistant",
                "agent": agents_to_run[-1] if agents_to_run else "memory",
                "summary": task["result"],
                "timestamp": now,
            }
        )
        self._record_event(task["task_id"], task["project_id"], "task_completed", agents_to_run[-1], "Task completed", task["result"])
        self._publish_sse(
            task["task_id"],
            {
                "type": "status_update",
                "task_id": task["task_id"],
                "status": "completed",
                "build_stage": "Completed",
                "file_changes": task.get("file_changes", []),
                "verification_logs": task.get("verification_logs", []),
                "result": task["result"],
            },
        )
        return task

    def cancel_task(self, task_id: str) -> dict[str, Any]:
        task = self.db.get_task(task_id)
        if not task:
            raise NotFoundError(f"Task not found: {task_id}")
        now = time.time()
        if task.get("approval_id"):
            appr = self.db.get_approval(task["approval_id"])
            if appr and appr["status"] == "pending":
                appr["status"] = "rejected"
                appr["note"] = "Cancelled by operator"
                appr["resolved_at"] = now
                self.db.save_approval(appr)
        task["status"] = "cancelled"
        task["active_agent"] = None
        task["current_subtask"] = "Cancelled by operator"
        task["updated_at"] = now
        self.active_agent = None
        self.active_task_id = None
        self.db.save_task(task)
        self._publish_sse(task_id, {"type": "status_update", "task_id": task_id, "status": "cancelled"})
        return task

    def retry_task(self, task_id: str, background: bool = False) -> dict[str, Any]:
        task = self.db.get_task(task_id)
        if not task:
            raise NotFoundError(f"Task not found: {task_id}")
        with self._run_lock:
            if task_id in self._running_task_ids:
                raise ValidationError("Task is already executing")
        if task["status"] not in ("failed", "cancelled"):
            raise ValidationError("Only failed or cancelled tasks can be retried")
        now = time.time()
        task["status"] = "pending"
        task["active_agent"] = task["selected_agents"][0]
        task["build_stage"] = "Planning"
        task["current_subtask"] = "Re-queued for execution"
        task["approval_id"] = None
        task["agent_activity"] = []
        task["generated_files"] = []
        task["file_changes"] = []
        task["verification_logs"] = []
        task["retrieved_docs"] = []
        task["diagnosis"] = None
        task["error"] = None
        task["result"] = None
        task["updated_at"] = now
        self.db.save_task(task)
        initial_shared = {"_started_at": time.monotonic()}
        if background:
            threading.Thread(
                target=self._run_workflow_for_task,
                args=(task_id, 0, initial_shared),
                daemon=True,
            ).start()
            return task
        self._run_workflow_for_task(task_id, 0, initial_shared)
        return self.db.get_task(task_id) or task

    def resolve_approval(
        self,
        approval_id: str,
        approve: bool,
        note: str = "",
        task_id: str = "",
        background: bool = False,
    ) -> dict[str, Any]:
        approval = self.db.get_approval(approval_id) if approval_id else None
        if not approval and task_id:
            approval = self.db.get_pending_approval_for_task(task_id)
        if not approval:
            raise NotFoundError(f"Approval not found: {approval_id or task_id}")
        if approval["status"] != "pending":
            raise ValidationError(f"Approval already resolved as {approval['status']}")

        approval["status"] = "approved" if approve else "rejected"
        approval["note"] = note or ("Approved by operator" if approve else "Rejected by operator")
        approval["resolved_at"] = time.time()
        self.db.save_approval(approval)

        task = self.db.get_task(approval["task_id"])
        if task and task["status"] == "awaiting_approval":
            if approve:
                agents = task["selected_agents"]
                start_idx = agents.index(approval["agent"]) if approval["agent"] in agents else 0
                self._record_event(task["task_id"], task["project_id"], "approval", approval["agent"], "Approval granted", approval["note"])
                proj = self.db.get_project(task["project_id"])
                shared = {
                    "approval_granted": True,
                    "subtasks": task.get("subtasks", []),
                    "generated_files": task.get("generated_files", []),
                    "retrieved_docs": task.get("retrieved_docs", []),
                    "project_label": proj.get("label", "") if proj else "",
                    "project_description": proj.get("description", "") if proj else "",
                    "_started_at": time.monotonic(),
                }
                if background:
                    threading.Thread(
                        target=self._run_workflow_for_task,
                        args=(task["task_id"], start_idx, shared),
                        daemon=True,
                    ).start()
                else:
                    self._run_workflow_for_task(task["task_id"], start_idx, shared)
            else:
                task["status"] = "failed"
                task["active_agent"] = None
                task["error"] = f"Approval rejected: {approval['note']}"
                task["current_subtask"] = "Halted by operator rejection"
                task["updated_at"] = time.time()
                self.active_agent = None
                self.active_task_id = None
                self.agent_states[approval["agent"]]["status"] = AgentStatus.IDLE.value
                self.agent_states[approval["agent"]]["active_task_id"] = None
                self.db.save_task(task)
                self._record_event(task["task_id"], task["project_id"], "approval", approval["agent"], "Approval rejected", approval["note"])
                self._publish_sse(task["task_id"], {"type": "status_update", "task_id": task["task_id"], "status": "failed", "error": task["error"]})
        return approval

    def get_config(self) -> dict[str, Any]:
        return {
            "provider": self.settings.default_model_provider,
            "model": self.settings.ollama_model,
            "embedding_model": self.settings.embedding_model,
            "ollama_base_url": self.settings.ollama_base_url,
            "temperature": self.settings.temperature,
            "max_retries": self.settings.max_retries,
            "request_timeout": self.settings.request_timeout,
            "rag_top_k": self.settings.rag_top_k,
            "runtime_mode": "python_fastapi",
            "workflow_engine": self.workflow_engine,
            "is_simulated": False,
        }

    def update_config(self, updates: dict[str, Any]) -> dict[str, Any]:
        if isinstance(updates.get("provider"), str) and updates["provider"].strip():
            self.settings.default_model_provider = updates["provider"].strip()[:80]
        if isinstance(updates.get("model"), str) and updates["model"].strip():
            self.settings.ollama_model = updates["model"].strip()[:80]
        if isinstance(updates.get("embedding_model"), str) and updates["embedding_model"].strip():
            self.settings.embedding_model = updates["embedding_model"].strip()[:80]
        if isinstance(updates.get("ollama_base_url"), str) and updates["ollama_base_url"].strip():
            self.settings.ollama_base_url = updates["ollama_base_url"].strip().rstrip("/")[:160]
        if updates.get("temperature") is not None:
            self.settings.temperature = max(0.0, min(2.0, float(updates["temperature"])))
        if updates.get("max_retries") is not None:
            self.settings.max_retries = max(0, min(10, int(updates["max_retries"])))
        if updates.get("rag_top_k") is not None:
            self.settings.rag_top_k = max(1, min(12, int(updates["rag_top_k"])))
        if isinstance(self.llm, OllamaLLMProvider):
            self.llm = OllamaLLMProvider(self.settings)
        if isinstance(self.embedder, OllamaEmbeddingProvider):
            self.embedder = OllamaEmbeddingProvider(self.settings)
            self.vector_store.embedding_provider = self.embedder
        return self.get_config()

    def get_debugging_summary(self) -> dict[str, Any]:
        failures = self.db.list_failures()
        diagnoses = self.db.list_diagnoses()
        resolved_count = sum(1 for f in failures if f.get("resolved"))
        return {
            "failures": failures,
            "diagnoses": diagnoses,
            "stats": {
                "total_failures": len(failures),
                "self_corrected": resolved_count,
                "unresolved": len(failures) - resolved_count,
                "diagnosis_count": len(diagnoses),
            },
        }

    def get_memory_overview(self) -> dict[str, Any]:
        docs = self.vector_store.search(query="", k=100)
        conversations = self.db.list_conversations()
        tasks = self.db.list_tasks()
        return {
            "documents": docs,
            "conversations": conversations,
            "tasks": tasks,
            "vector_dim": 768,
            "stats": {
                "total_documents": len(docs),
                "total_conversations": len(conversations),
                "total_tasks": len(tasks),
            },
        }

    def _record_event(
        self,
        task_id: str | None,
        project_id: str | None,
        event_type: str,
        agent: str,
        title: str,
        detail: str,
    ) -> None:
        self.db.add_timeline_event(
            {
                "id": f"evt_{uuid.uuid4().hex[:8]}",
                "task_id": task_id,
                "project_id": project_id,
                "type": event_type,
                "agent": agent,
                "title": title,
                "detail": detail,
                "timestamp": time.time(),
            }
        )

    def close(self) -> None:
        self.db.close()
