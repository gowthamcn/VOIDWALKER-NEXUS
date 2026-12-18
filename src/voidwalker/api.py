"""FastAPI application entrypoint for local Python deployment (`uvicorn voidwalker.api:app --port 8002`)."""

from __future__ import annotations

import asyncio
import json
import queue
from pathlib import Path
from typing import Any

from .config import Settings
from .errors import ConflictError, NotFoundError, PathTraversalError, ProviderUnavailableError, ValidationError
from .orchestrator import VoidwalkerOrchestrator


def create_app() -> Any:
    try:
        from fastapi import FastAPI, HTTPException, Query, Response
        from fastapi.middleware.cors import CORSMiddleware
        from fastapi.responses import PlainTextResponse, StreamingResponse
        from pydantic import BaseModel, Field
    except ImportError as exc:  # pragma: no cover - optional in stdlib-only check
        raise RuntimeError(
            "FastAPI and Pydantic are required for HTTP serving. Install dependencies with `uv sync` or `pip install -e .`."
        ) from exc

    class ProjectCreateRequest(BaseModel):
        name: str = Field(..., min_length=1, max_length=120)
        description: str = Field(default="", max_length=500)
        user_id: str = Field(default="user_1", max_length=64)

    class FileSaveRequest(BaseModel):
        name: str = Field(..., min_length=1, max_length=256)
        content: str = Field(default="")

    class FileRenameRequest(BaseModel):
        old_name: str = Field(default="", max_length=256)
        new_name: str = Field(default="", max_length=256)
        from_name: str = Field(default="", alias="from", max_length=256)
        to_name: str = Field(default="", alias="to", max_length=256)

    class FolderCreateRequest(BaseModel):
        path: str = Field(default="", max_length=256)
        name: str = Field(default="", max_length=256)

    class TaskCreateRequest(BaseModel):
        project_id: str = Field(..., min_length=1)
        original_task: str = Field(default="")
        goal: str = Field(default="")
        execution_mode: str = Field(default="autonomous")
        selected_agents: list[str] | None = None
        require_approval: bool = False
        simulate_failure: bool = False
        user_id: str = Field(default="user_1")

    class ApprovalActionRequest(BaseModel):
        approval_id: str = Field(default="")
        task_id: str = Field(default="")
        note: str = Field(default="")
        reason: str = Field(default="")

    class MemoryIndexRequest(BaseModel):
        content: str = Field(..., min_length=1)
        document_type: str = Field(default="general")
        agent_name: str = Field(default="memory")
        project_id: str | None = None

    class ConfigPatchRequest(BaseModel):
        provider: str | None = None
        model: str | None = None
        embedding_model: str | None = None
        ollama_base_url: str | None = None
        temperature: float | None = Field(default=None, ge=0.0, le=2.0)
        max_retries: int | None = Field(default=None, ge=0, le=10)
        rag_top_k: int | None = Field(default=None, ge=1, le=12)

    class ProfilePatchRequest(BaseModel):
        name: str | None = Field(default=None, min_length=1, max_length=100)
        email: str | None = Field(default=None, max_length=160)
        role: str | None = Field(default=None, max_length=100)
        organization: str | None = Field(default=None, max_length=120)
        bio: str | None = Field(default=None, max_length=500)

    settings = Settings.from_env(Path.cwd())
    orchestrator = VoidwalkerOrchestrator(settings)

    app = FastAPI(title="VOIDWALKER Multi-Agent API", version="1.0.0")
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    from fastapi.responses import JSONResponse

    @app.exception_handler(Exception)
    async def unhandled_exception_handler(_request: Any, exc: Exception) -> JSONResponse:
        return JSONResponse(
            status_code=500,
            content={"error": {"code": 500, "message": "Internal server error", "detail": str(exc)}},
        )

    @app.get("/api/v1/health")
    def health() -> dict[str, Any]:
        ollama = orchestrator.llm.health_check()
        return {
            "status": "ok",
            "runtime_mode": "python_fastapi",
            "workflow_engine": orchestrator.workflow_engine,
            "is_simulated": False,
            "ollama_status": ollama.get("status", "unavailable"),
            "ollama": ollama,
            "memory_db": "connected",
            "workspace_manager": "connected",
            "rag_documents": len(orchestrator.vector_store.documents),
            "active_agent": orchestrator.active_agent,
            "active_task_id": orchestrator.active_task_id,
            "provider": settings.default_model_provider,
            "model": settings.ollama_model,
            "embedding_model": settings.embedding_model,
        }

    @app.get("/api/v1/config")
    def get_config() -> dict[str, Any]:
        return orchestrator.get_config()

    @app.patch("/api/v1/config")
    def update_config(payload: ConfigPatchRequest) -> dict[str, Any]:
        updated = orchestrator.update_config(payload.model_dump(exclude_none=True))
        return {"status": "updated", "config": updated}

    @app.get("/api/v1/profile")
    def get_profile(user_id: str = "user_1") -> dict[str, Any]:
        return orchestrator.db.get_profile(user_id)

    @app.patch("/api/v1/profile")
    def update_profile(payload: ProfilePatchRequest, user_id: str = "user_1") -> dict[str, Any]:
        current = orchestrator.db.get_profile(user_id)
        updates = payload.model_dump(exclude_none=True)
        merged = {**current, **updates, "user_id": user_id}
        if not str(merged.get("name", "")).strip():
            raise HTTPException(status_code=400, detail="Profile name is required")
        return orchestrator.db.upsert_profile(merged)

    @app.get("/api/v1/projects")
    def list_projects() -> list[dict[str, Any]]:
        items = orchestrator.db.list_projects(include_deleted=False)
        for item in items:
            item["file_count"] = len(orchestrator.workspace.list_files(item["project_id"]))
        return items

    @app.get("/api/v1/projects/trash")
    def list_trash() -> list[dict[str, Any]]:
        items = orchestrator.db.list_projects(include_deleted=True)
        for item in items:
            item["file_count"] = len(orchestrator.workspace.list_files(item["project_id"]))
        return items

    @app.post("/api/v1/projects")
    def create_project(payload: ProjectCreateRequest) -> dict[str, Any]:
        try:
            return orchestrator.create_project(
                name=payload.name,
                description=payload.description,
                user_id=payload.user_id,
            )
        except ValidationError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.delete("/api/v1/projects/{project_id}")
    def delete_project(project_id: str, permanent: bool = Query(default=False)) -> dict[str, str]:
        try:
            if permanent:
                orchestrator.permanent_delete_project(project_id)
                return {"status": "permanently_deleted", "project_id": project_id}
            orchestrator.soft_delete_project(project_id)
            return {"status": "deleted", "project_id": project_id}
        except NotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @app.post("/api/v1/projects/{project_id}/restore")
    def restore_project(project_id: str) -> dict[str, Any]:
        try:
            proj = orchestrator.restore_project(project_id)
            return {"status": "restored", "project_id": project_id, "project": proj}
        except NotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @app.get("/api/v1/projects/{project_id}/export")
    def export_project(project_id: str) -> Response:
        try:
            zip_bytes, archive_name, file_count = orchestrator.export_project_archive_with_meta(project_id)
            return Response(
                content=zip_bytes,
                media_type="application/zip",
                headers={
                    "Content-Disposition": f'attachment; filename="{archive_name}"',
                    "Content-Length": str(len(zip_bytes)),
                    "Cache-Control": "no-store",
                    "X-Export-File-Count": str(file_count),
                },
            )
        except ValidationError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except PathTraversalError as exc:
            raise HTTPException(status_code=403, detail=str(exc)) from exc
        except NotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @app.get("/api/v1/projects/{project_id}/preview/status")
    def get_preview_status(project_id: str) -> dict[str, Any]:
        try:
            return orchestrator.get_preview_status(project_id)
        except NotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @app.post("/api/v1/projects/{project_id}/preview/start")
    def start_preview(project_id: str) -> dict[str, Any]:
        try:
            return orchestrator.start_preview(project_id)
        except ValidationError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except NotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @app.post("/api/v1/projects/{project_id}/preview/stop")
    def stop_preview(project_id: str) -> dict[str, Any]:
        try:
            return orchestrator.stop_preview(project_id)
        except NotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @app.post("/api/v1/projects/{project_id}/preview/restart")
    def restart_preview(project_id: str) -> dict[str, Any]:
        try:
            return orchestrator.restart_preview(project_id)
        except ValidationError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except NotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @app.get("/api/v1/projects/{project_id}/preview/app")
    @app.get("/api/v1/projects/{project_id}/preview/app/")
    @app.get("/api/v1/projects/{project_id}/preview/app/{file_path:path}")
    def serve_preview_file(project_id: str, file_path: str = "") -> Response:
        try:
            status = orchestrator.get_preview_status(project_id)
            if status["status"] != "running":
                raise HTTPException(
                    status_code=409,
                    detail="Preview session is stopped. Click Run Project to start the live preview.",
                )
            content_bytes, mime_type = orchestrator.workspace.read_static_preview_file(project_id, file_path)
            return Response(
                content=content_bytes,
                media_type=mime_type,
                headers={
                    "Cache-Control": "no-store",
                    "X-Content-Type-Options": "nosniff",
                },
            )
        except PathTraversalError as exc:
            raise HTTPException(status_code=403, detail=str(exc)) from exc
        except ValidationError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except NotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @app.get("/api/v1/projects/{project_id}/files")
    def list_files(project_id: str) -> list[dict[str, Any]]:
        try:
            proj = orchestrator.db.get_project(project_id)
            if not proj or proj.get("deleted_at") is not None:
                raise NotFoundError(f"Active project not found: {project_id}")
            return orchestrator.workspace.list_files(project_id)
        except PathTraversalError as exc:
            raise HTTPException(status_code=403, detail=str(exc)) from exc
        except NotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @app.get("/api/v1/projects/{project_id}/files/{filename:path}")
    def read_file(
        project_id: str,
        filename: str,
        format: str = Query(default="text"),
        download: int = Query(default=0),
    ) -> Any:
        try:
            proj = orchestrator.db.get_project(project_id)
            if not proj or proj.get("deleted_at") is not None:
                raise NotFoundError(f"Active project not found: {project_id}")
            content = orchestrator.workspace.read_file(project_id, filename)
            if format == "json":
                return {"name": filename, "content": content}
            headers = {}
            if download == 1:
                headers["Content-Disposition"] = f'attachment; filename="{Path(filename).name}"'
            return PlainTextResponse(content=content, headers=headers)
        except PathTraversalError as exc:
            raise HTTPException(status_code=403, detail=str(exc)) from exc
        except NotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @app.get("/api/v1/projects/{project_id}/folders")
    def list_folders(project_id: str) -> dict[str, Any]:
        try:
            folders = orchestrator.list_folders(project_id)
            return {"project_id": project_id, "folders": folders}
        except PathTraversalError as exc:
            raise HTTPException(status_code=403, detail=str(exc)) from exc
        except NotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @app.post("/api/v1/projects/{project_id}/folders")
    def create_folder(project_id: str, payload: FolderCreateRequest) -> dict[str, Any]:
        try:
            target = (payload.path or payload.name).strip()
            folders = orchestrator.create_folder(project_id, target)
            orchestrator._publish_sse(
                None,
                {"type": "file_generated", "project_id": project_id, "folder": target},
            )
            return {"status": "created", "folder": target, "folders": folders}
        except NotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except PathTraversalError as exc:
            raise HTTPException(status_code=403, detail=str(exc)) from exc
        except ValidationError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.post("/api/v1/projects/{project_id}/files")
    def write_file(project_id: str, payload: FileSaveRequest) -> dict[str, Any]:
        try:
            proj = orchestrator.db.get_project(project_id)
            if not proj or proj.get("deleted_at") is not None:
                raise NotFoundError(f"Active project not found: {project_id}")
            saved = orchestrator.workspace.write_file(project_id, payload.name, payload.content)
            orchestrator._publish_sse(
                None,
                {"type": "file_generated", "project_id": project_id, "files": [saved["name"]]},
            )
            return saved
        except NotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except PathTraversalError as exc:
            raise HTTPException(status_code=403, detail=str(exc)) from exc
        except ValidationError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.patch("/api/v1/projects/{project_id}/files/rename")
    def rename_file(project_id: str, payload: FileRenameRequest) -> dict[str, Any]:
        try:
            proj = orchestrator.db.get_project(project_id)
            if not proj or proj.get("deleted_at") is not None:
                raise NotFoundError(f"Active project not found: {project_id}")
            old_path = (payload.old_name or payload.from_name).strip()
            new_path = (payload.new_name or payload.to_name).strip()
            renamed = orchestrator.workspace.rename_file(project_id, old_path, new_path)
            orchestrator._publish_sse(
                None,
                {"type": "file_generated", "project_id": project_id, "files": [renamed["name"]]},
            )
            return renamed
        except NotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except PathTraversalError as exc:
            raise HTTPException(status_code=403, detail=str(exc)) from exc
        except ConflictError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        except ValidationError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.delete("/api/v1/projects/{project_id}/files/{filename:path}")
    def delete_file(project_id: str, filename: str) -> dict[str, str]:
        try:
            proj = orchestrator.db.get_project(project_id)
            if not proj or proj.get("deleted_at") is not None:
                raise NotFoundError(f"Active project not found: {project_id}")
            orchestrator.workspace.delete_file(project_id, filename)
            return {"status": "deleted", "name": filename}
        except PathTraversalError as exc:
            raise HTTPException(status_code=403, detail=str(exc)) from exc
        except NotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @app.get("/api/v1/tasks")
    def list_tasks(project_id: str = "all", status: str = "all") -> list[dict[str, Any]]:
        return orchestrator.db.list_tasks(project_id=project_id, status=status)

    @app.post("/api/v1/tasks")
    def create_task(payload: TaskCreateRequest) -> dict[str, Any]:
        try:
            goal_text = payload.original_task or payload.goal
            return orchestrator.submit_and_run_task(
                project_id=payload.project_id,
                goal=goal_text,
                execution_mode=payload.execution_mode,
                selected_agents=payload.selected_agents,
                require_approval=payload.require_approval,
                simulate_failure=payload.simulate_failure,
                user_id=payload.user_id,
                background=True,
            )
        except ValidationError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except NotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @app.get("/api/v1/tasks/{task_id}")
    def get_task(task_id: str) -> dict[str, Any]:
        task = orchestrator.db.get_task(task_id)
        if not task:
            raise HTTPException(status_code=404, detail="Task not found")
        return task

    @app.post("/api/v1/tasks/{task_id}/cancel")
    def cancel_task(task_id: str) -> dict[str, Any]:
        try:
            return orchestrator.cancel_task(task_id)
        except NotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @app.post("/api/v1/tasks/{task_id}/retry")
    def retry_task(task_id: str) -> dict[str, Any]:
        try:
            return orchestrator.retry_task(task_id, background=True)
        except NotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except ValidationError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.get("/api/v1/agents")
    def get_agents() -> dict[str, Any]:
        return {
            "active_agent": orchestrator.active_agent,
            "active_task_id": orchestrator.active_task_id,
            "agents": list(orchestrator.agent_states.values()),
            "handoffs": orchestrator.handoffs[:40],
        }

    @app.get("/api/v1/tools")
    def get_tools() -> dict[str, Any]:
        return {
            "tools": [
                {"name": "rag_vector_search", "description": "768-dim cosine similarity search"},
                {"name": "workspace_file_write", "description": "Path-confined project artifact writer"},
                {"name": "verification_suite_runner", "description": "Automated validation assertions"},
                {"name": "root_cause_patcher", "description": "Bounded Debugger diagnostic patcher"},
                {"name": "security_static_audit", "description": "Workspace safety and secret audit"},
                {"name": "memory_rag_index", "description": "Long-term semantic memory indexer"},
            ],
            "runs": orchestrator.db.list_timeline_events(order="desc")[:50],
        }

    @app.post("/api/v1/system/reset")
    def reset_system() -> dict[str, str]:
        orchestrator.active_agent = None
        orchestrator.active_task_id = None
        return {"status": "ok", "message": "Runtime active pointers cleared; SQLite workspaces preserved."}

    @app.get("/api/v1/timeline")
    def get_timeline(
        project_id: str = "all",
        task_id: str = "all",
        agent: str = "all",
        type: str = "all",
        order: str = "desc",
    ) -> dict[str, Any]:
        return {
            "events": orchestrator.db.list_timeline_events(
                project_id=project_id,
                task_id=task_id,
                agent=agent,
                event_type=type,
                order=order,
            )
        }

    @app.get("/api/v1/approvals")
    def get_approvals() -> dict[str, Any]:
        all_items = orchestrator.db.list_approvals()
        return {
            "pending": [a for a in all_items if a["status"] == "pending"],
            "history": [a for a in all_items if a["status"] != "pending"],
        }

    @app.post("/api/v1/approvals/approve")
    def approve(payload: ApprovalActionRequest) -> dict[str, Any]:
        try:
            return {
                "status": "approved",
                "approval": orchestrator.resolve_approval(
                    payload.approval_id,
                    True,
                    payload.note,
                    task_id=payload.task_id,
                    background=True,
                ),
            }
        except NotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except ValidationError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.post("/api/v1/approvals/reject")
    def reject(payload: ApprovalActionRequest) -> dict[str, Any]:
        try:
            return {
                "status": "rejected",
                "approval": orchestrator.resolve_approval(
                    payload.approval_id,
                    False,
                    payload.note or payload.reason,
                    task_id=payload.task_id,
                    background=False,
                ),
            }
        except NotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except ValidationError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.get("/api/v1/debugging")
    def get_debugging() -> dict[str, Any]:
        return orchestrator.get_debugging_summary()

    @app.get("/api/v1/memory")
    def get_memory() -> dict[str, Any]:
        return orchestrator.get_memory_overview()

    @app.get("/api/v1/memory/search")
    def search_memory(
        q: str = "",
        agent_name: str = "all",
        document_type: str = "all",
        project_id: str = "all",
    ) -> dict[str, Any]:
        hits, warning = orchestrator.knowledge.search(
            query=q,
            agent_name=agent_name,
            document_type=document_type,
            project_id=project_id,
        )
        return {"query": q, "count": len(hits), "results": hits, "warning": warning}

    @app.post("/api/v1/memory/index")
    def index_memory(payload: MemoryIndexRequest) -> dict[str, Any]:
        try:
            doc = orchestrator.knowledge.index_knowledge(
                content=payload.content,
                document_type=payload.document_type,
                agent_name=payload.agent_name,
                project_id=payload.project_id,
            )
            return {"status": "indexed", "document": doc}
        except ValidationError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except ProviderUnavailableError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc

    @app.delete("/api/v1/memory/{doc_id}")
    def delete_memory(doc_id: str) -> dict[str, str]:
        try:
            orchestrator.vector_store.delete_document(doc_id)
            return {"status": "deleted", "id": doc_id}
        except NotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    async def _event_stream(task_id: str | None = None):
        sub_q = orchestrator.subscribe(task_id)
        try:
            yield f"data: {json.dumps({'type': 'connected', 'active_agent': orchestrator.active_agent, 'active_task_id': orchestrator.active_task_id})}\n\n"
            while True:
                try:
                    event = await asyncio.to_thread(sub_q.get, True, 15.0)
                    yield f"data: {json.dumps(event)}\n\n"
                except queue.Empty:
                    yield ": keepalive\n\n"
        finally:
            orchestrator.unsubscribe(sub_q, task_id)

    SSE_HEADERS = {
        "Cache-Control": "no-cache, no-transform",
        "Connection": "keep-alive",
        "X-Accel-Buffering": "no",
    }

    @app.get("/api/v1/sse")
    async def sse_global() -> StreamingResponse:
        return StreamingResponse(_event_stream(None), media_type="text/event-stream", headers=SSE_HEADERS)

    @app.get("/api/v1/sse/{task_id}")
    async def sse_task(task_id: str) -> StreamingResponse:
        return StreamingResponse(_event_stream(task_id), media_type="text/event-stream", headers=SSE_HEADERS)

    return app


try:
    app = create_app()
except RuntimeError:
    app = None
