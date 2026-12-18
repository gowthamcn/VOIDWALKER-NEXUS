"""SQLite WAL-mode persistence layer for VOIDWALKER."""

from __future__ import annotations

import json
import sqlite3
import threading
import time
from pathlib import Path
from typing import Any


class MemoryDB:
    """Thread-safe SQLite WAL persistence for projects, tasks, approvals, failures, conversations, and timeline."""

    def __init__(self, db_path: Path) -> None:
        self.db_path = db_path
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._conn = sqlite3.connect(str(self.db_path), check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        with self._lock:
            self._conn.execute("PRAGMA journal_mode=WAL;")
            self._conn.execute("PRAGMA foreign_keys=ON;")
            self._init_schema()
            self._recover_interrupted_tasks()

    def _init_schema(self) -> None:
        self._conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS projects (
                project_id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                user_id TEXT NOT NULL DEFAULT 'user_1',
                created_at REAL NOT NULL,
                deleted_at REAL
            );

            CREATE TABLE IF NOT EXISTS tasks (
                task_id TEXT PRIMARY KEY,
                project_id TEXT NOT NULL,
                user_id TEXT NOT NULL DEFAULT 'user_1',
                original_task TEXT NOT NULL,
                execution_mode TEXT NOT NULL DEFAULT 'autonomous',
                selected_agents TEXT NOT NULL DEFAULT '[]',
                status TEXT NOT NULL,
                active_agent TEXT,
                current_subtask TEXT NOT NULL DEFAULT '',
                requires_approval INTEGER NOT NULL DEFAULT 0,
                simulate_failure INTEGER NOT NULL DEFAULT 0,
                approval_id TEXT,
                subtasks TEXT NOT NULL DEFAULT '[]',
                agent_activity TEXT NOT NULL DEFAULT '[]',
                generated_files TEXT NOT NULL DEFAULT '[]',
                file_changes TEXT NOT NULL DEFAULT '[]',
                verification_logs TEXT NOT NULL DEFAULT '[]',
                build_stage TEXT NOT NULL DEFAULT 'Planning',
                stack_type TEXT,
                retrieved_docs TEXT NOT NULL DEFAULT '[]',
                diagnosis TEXT,
                result TEXT,
                error TEXT,
                created_at REAL NOT NULL,
                updated_at REAL NOT NULL
            );

            CREATE TABLE IF NOT EXISTS approvals (
                approval_id TEXT PRIMARY KEY,
                task_id TEXT NOT NULL,
                project_id TEXT NOT NULL,
                agent TEXT NOT NULL,
                operation TEXT NOT NULL,
                reason TEXT NOT NULL,
                risk_level TEXT NOT NULL DEFAULT 'medium',
                status TEXT NOT NULL DEFAULT 'pending',
                note TEXT,
                created_at REAL NOT NULL,
                resolved_at REAL
            );

            CREATE TABLE IF NOT EXISTS timeline_events (
                id TEXT PRIMARY KEY,
                task_id TEXT,
                project_id TEXT,
                type TEXT NOT NULL,
                agent TEXT NOT NULL,
                title TEXT NOT NULL,
                detail TEXT NOT NULL,
                timestamp REAL NOT NULL
            );

            CREATE TABLE IF NOT EXISTS failures (
                id TEXT PRIMARY KEY,
                task_id TEXT NOT NULL,
                project_id TEXT NOT NULL,
                agent TEXT NOT NULL,
                error TEXT NOT NULL,
                retry_count INTEGER NOT NULL DEFAULT 0,
                resolved INTEGER NOT NULL DEFAULT 0,
                timestamp REAL NOT NULL
            );

            CREATE TABLE IF NOT EXISTS diagnoses (
                id TEXT PRIMARY KEY,
                task_id TEXT NOT NULL,
                project_id TEXT NOT NULL,
                agent TEXT NOT NULL,
                root_cause TEXT NOT NULL,
                evidence TEXT NOT NULL,
                proposed_correction TEXT NOT NULL,
                confidence REAL NOT NULL DEFAULT 0.9,
                retry_count INTEGER NOT NULL DEFAULT 1,
                status TEXT NOT NULL DEFAULT 'patched',
                timestamp REAL NOT NULL
            );

            CREATE TABLE IF NOT EXISTS conversations (
                id TEXT PRIMARY KEY,
                task_id TEXT NOT NULL,
                project_id TEXT NOT NULL,
                role TEXT NOT NULL,
                agent TEXT NOT NULL,
                summary TEXT NOT NULL,
                timestamp REAL NOT NULL
            );

            CREATE TABLE IF NOT EXISTS profiles (
                user_id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                email TEXT NOT NULL,
                role TEXT NOT NULL DEFAULT '',
                organization TEXT NOT NULL DEFAULT '',
                bio TEXT NOT NULL DEFAULT '',
                updated_at REAL NOT NULL
            );
            """
        )
        self._conn.commit()
        cols = {row["name"] for row in self._conn.execute("PRAGMA table_info(tasks)").fetchall()}
        if "simulate_failure" not in cols:
            self._conn.execute("ALTER TABLE tasks ADD COLUMN simulate_failure INTEGER NOT NULL DEFAULT 0")
        if "build_stage" not in cols:
            self._conn.execute("ALTER TABLE tasks ADD COLUMN build_stage TEXT NOT NULL DEFAULT 'Planning'")
        if "stack_type" not in cols:
            self._conn.execute("ALTER TABLE tasks ADD COLUMN stack_type TEXT")
        if "file_changes" not in cols:
            self._conn.execute("ALTER TABLE tasks ADD COLUMN file_changes TEXT NOT NULL DEFAULT '[]'")
        if "verification_logs" not in cols:
            self._conn.execute("ALTER TABLE tasks ADD COLUMN verification_logs TEXT NOT NULL DEFAULT '[]'")
        self._conn.commit()

    def _recover_interrupted_tasks(self) -> None:
        now = time.time()
        self._conn.execute(
            """
            UPDATE tasks
            SET status = 'failed',
                error = 'Execution interrupted during server restart',
                current_subtask = 'Recovered after restart',
                updated_at = ?
            WHERE status NOT IN ('completed', 'failed', 'cancelled', 'awaiting_approval')
            """,
            (now,),
        )
        self._conn.commit()

    def upsert_project(
        self,
        project_id: str,
        name: str,
        description: str = "",
        user_id: str = "user_1",
        created_at: float | None = None,
    ) -> dict[str, Any]:
        ts = created_at or time.time()
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO projects (project_id, name, description, user_id, created_at, deleted_at)
                VALUES (?, ?, ?, ?, ?, NULL)
                ON CONFLICT(project_id) DO UPDATE SET
                    name = excluded.name,
                    description = excluded.description
                """,
                (project_id, name, description, user_id, ts),
            )
            self._conn.commit()
        return {
            "project_id": project_id,
            "label": name,
            "description": description,
            "user_id": user_id,
            "created_at": ts,
            "deleted_at": None,
        }

    def list_projects(self, include_deleted: bool = False) -> list[dict[str, Any]]:
        clause = "deleted_at IS NOT NULL" if include_deleted else "deleted_at IS NULL"
        with self._lock:
            rows = self._conn.execute(
                f"SELECT * FROM projects WHERE {clause} ORDER BY created_at DESC"
            ).fetchall()
        return [
            {
                "project_id": r["project_id"],
                "label": r["name"],
                "description": r["description"],
                "user_id": r["user_id"],
                "created_at": r["created_at"],
                "deleted_at": r["deleted_at"],
            }
            for r in rows
        ]

    def get_project(self, project_id: str) -> dict[str, Any] | None:
        with self._lock:
            r = self._conn.execute(
                "SELECT * FROM projects WHERE project_id = ?", (project_id,)
            ).fetchone()
        if not r:
            return None
        return {
            "project_id": r["project_id"],
            "label": r["name"],
            "description": r["description"],
            "user_id": r["user_id"],
            "created_at": r["created_at"],
            "deleted_at": r["deleted_at"],
        }

    def soft_delete_project(self, project_id: str) -> bool:
        with self._lock:
            cur = self._conn.execute(
                "UPDATE projects SET deleted_at = ? WHERE project_id = ? AND deleted_at IS NULL",
                (time.time(), project_id),
            )
            self._conn.commit()
            return cur.rowcount > 0

    def restore_project(self, project_id: str) -> bool:
        with self._lock:
            cur = self._conn.execute(
                "UPDATE projects SET deleted_at = NULL WHERE project_id = ? AND deleted_at IS NOT NULL",
                (project_id,),
            )
            self._conn.commit()
            return cur.rowcount > 0

    def permanent_delete_project(self, project_id: str) -> bool:
        with self._lock:
            cur = self._conn.execute(
                "DELETE FROM projects WHERE project_id = ?",
                (project_id,),
            )
            self._conn.commit()
            return cur.rowcount > 0

    def save_task(self, task: dict[str, Any]) -> None:
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO tasks (
                    task_id, project_id, user_id, original_task, execution_mode, selected_agents,
                    status, active_agent, current_subtask, requires_approval, simulate_failure, approval_id,
                    subtasks, agent_activity, generated_files, file_changes, verification_logs,
                    build_stage, stack_type, retrieved_docs, diagnosis,
                    result, error, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(task_id) DO UPDATE SET
                    status = excluded.status,
                    active_agent = excluded.active_agent,
                    current_subtask = excluded.current_subtask,
                    simulate_failure = excluded.simulate_failure,
                    approval_id = excluded.approval_id,
                    subtasks = excluded.subtasks,
                    agent_activity = excluded.agent_activity,
                    generated_files = excluded.generated_files,
                    file_changes = excluded.file_changes,
                    verification_logs = excluded.verification_logs,
                    build_stage = excluded.build_stage,
                    stack_type = excluded.stack_type,
                    retrieved_docs = excluded.retrieved_docs,
                    diagnosis = excluded.diagnosis,
                    result = excluded.result,
                    error = excluded.error,
                    updated_at = excluded.updated_at
                """,
                (
                    task["task_id"],
                    task["project_id"],
                    task.get("user_id", "user_1"),
                    task["original_task"],
                    task.get("execution_mode", "autonomous"),
                    json.dumps(task.get("selected_agents", [])),
                    task["status"],
                    task.get("active_agent"),
                    task.get("current_subtask", ""),
                    1 if task.get("requires_approval") else 0,
                    1 if task.get("simulate_failure") else 0,
                    task.get("approval_id"),
                    json.dumps(task.get("subtasks", [])),
                    json.dumps(task.get("agent_activity", [])),
                    json.dumps(task.get("generated_files", [])),
                    json.dumps(task.get("file_changes", [])),
                    json.dumps(task.get("verification_logs", [])),
                    task.get("build_stage", "Planning"),
                    task.get("stack_type"),
                    json.dumps(task.get("retrieved_docs", [])),
                    json.dumps(task["diagnosis"]) if task.get("diagnosis") else None,
                    task.get("result"),
                    task.get("error"),
                    task["created_at"],
                    task["updated_at"],
                ),
            )
            self._conn.commit()

    def get_task(self, task_id: str) -> dict[str, Any] | None:
        with self._lock:
            r = self._conn.execute("SELECT * FROM tasks WHERE task_id = ?", (task_id,)).fetchone()
        return self._row_to_task(r) if r else None

    def list_tasks(self, project_id: str | None = None, status: str | None = None) -> list[dict[str, Any]]:
        query = "SELECT * FROM tasks WHERE 1=1"
        params: list[Any] = []
        if project_id and project_id != "all":
            query += " AND project_id = ?"
            params.append(project_id)
        if status and status != "all":
            query += " AND status = ?"
            params.append(status)
        query += " ORDER BY created_at DESC"
        with self._lock:
            rows = self._conn.execute(query, params).fetchall()
        return [self._row_to_task(r) for r in rows]

    @staticmethod
    def _row_to_task(r: sqlite3.Row) -> dict[str, Any]:
        return {
            "task_id": r["task_id"],
            "project_id": r["project_id"],
            "user_id": r["user_id"],
            "original_task": r["original_task"],
            "execution_mode": r["execution_mode"],
            "selected_agents": json.loads(r["selected_agents"]),
            "status": r["status"],
            "active_agent": r["active_agent"],
            "current_subtask": r["current_subtask"],
            "requires_approval": bool(r["requires_approval"]),
            "simulate_failure": bool(r["simulate_failure"]) if "simulate_failure" in r.keys() else False,
            "approval_id": r["approval_id"],
            "subtasks": json.loads(r["subtasks"]),
            "agent_activity": json.loads(r["agent_activity"]),
            "generated_files": json.loads(r["generated_files"]),
            "file_changes": json.loads(r["file_changes"]) if "file_changes" in r.keys() and r["file_changes"] else [],
            "verification_logs": json.loads(r["verification_logs"]) if "verification_logs" in r.keys() and r["verification_logs"] else [],
            "build_stage": r["build_stage"] if "build_stage" in r.keys() and r["build_stage"] else "Planning",
            "stack_type": r["stack_type"] if "stack_type" in r.keys() else None,
            "retrieved_docs": json.loads(r["retrieved_docs"]),
            "diagnosis": json.loads(r["diagnosis"]) if r["diagnosis"] else None,
            "result": r["result"],
            "error": r["error"],
            "created_at": r["created_at"],
            "updated_at": r["updated_at"],
        }

    def save_approval(self, approval: dict[str, Any]) -> None:
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO approvals (
                    approval_id, task_id, project_id, agent, operation, reason,
                    risk_level, status, note, created_at, resolved_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(approval_id) DO UPDATE SET
                    status = excluded.status,
                    note = excluded.note,
                    resolved_at = excluded.resolved_at
                """,
                (
                    approval["approval_id"],
                    approval["task_id"],
                    approval["project_id"],
                    approval["agent"],
                    approval["operation"],
                    approval["reason"],
                    approval.get("risk_level", "medium"),
                    approval["status"],
                    approval.get("note"),
                    approval["created_at"],
                    approval.get("resolved_at"),
                ),
            )
            self._conn.commit()

    def get_approval(self, approval_id: str) -> dict[str, Any] | None:
        with self._lock:
            r = self._conn.execute(
                "SELECT * FROM approvals WHERE approval_id = ?", (approval_id,)
            ).fetchone()
        return dict(r) if r else None

    def get_pending_approval_for_task(self, task_id: str) -> dict[str, Any] | None:
        with self._lock:
            r = self._conn.execute(
                "SELECT * FROM approvals WHERE task_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 1",
                (task_id,),
            ).fetchone()
        return dict(r) if r else None

    def list_approvals(self) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute("SELECT * FROM approvals ORDER BY created_at DESC").fetchall()
        return [dict(r) for r in rows]

    def add_timeline_event(self, event: dict[str, Any]) -> None:
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO timeline_events (id, task_id, project_id, type, agent, title, detail, timestamp)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    event["id"],
                    event.get("task_id"),
                    event.get("project_id"),
                    event["type"],
                    event["agent"],
                    event["title"],
                    event["detail"],
                    event["timestamp"],
                ),
            )
            self._conn.commit()

    def list_timeline_events(
        self,
        project_id: str | None = None,
        task_id: str | None = None,
        agent: str | None = None,
        event_type: str | None = None,
        order: str = "desc",
    ) -> list[dict[str, Any]]:
        query = "SELECT * FROM timeline_events WHERE type != 'heartbeat'"
        params: list[Any] = []
        if project_id and project_id != "all":
            query += " AND project_id = ?"
            params.append(project_id)
        if task_id and task_id != "all":
            query += " AND task_id = ?"
            params.append(task_id)
        if agent and agent != "all":
            query += " AND agent = ?"
            params.append(agent)
        if event_type and event_type != "all":
            query += " AND type = ?"
            params.append(event_type)
        direction = "ASC" if str(order).lower() == "asc" else "DESC"
        query += f" ORDER BY timestamp {direction}"
        with self._lock:
            rows = self._conn.execute(query, params).fetchall()
        return [dict(r) for r in rows]

    def save_failure(self, failure: dict[str, Any]) -> None:
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO failures (id, task_id, project_id, agent, error, retry_count, resolved, timestamp)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET resolved = excluded.resolved, retry_count = excluded.retry_count
                """,
                (
                    failure["id"],
                    failure["task_id"],
                    failure["project_id"],
                    failure["agent"],
                    failure["error"],
                    failure.get("retry_count", 0),
                    1 if failure.get("resolved") else 0,
                    failure["timestamp"],
                ),
            )
            self._conn.commit()

    def mark_task_failures_resolved(self, task_id: str) -> None:
        with self._lock:
            self._conn.execute("UPDATE failures SET resolved = 1 WHERE task_id = ?", (task_id,))
            self._conn.commit()

    def list_failures(self) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute("SELECT * FROM failures ORDER BY timestamp DESC LIMIT 100").fetchall()
        return [{**dict(r), "resolved": bool(r["resolved"])} for r in rows]

    def save_diagnosis(self, diag: dict[str, Any]) -> None:
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO diagnoses (id, task_id, project_id, agent, root_cause, evidence, proposed_correction, confidence, retry_count, status, timestamp)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    diag["id"],
                    diag["task_id"],
                    diag["project_id"],
                    diag["agent"],
                    diag["root_cause"],
                    diag["evidence"],
                    diag["proposed_correction"],
                    diag.get("confidence", 0.94),
                    diag.get("retry_count", 1),
                    diag.get("status", "patched"),
                    diag["timestamp"],
                ),
            )
            self._conn.commit()

    def list_diagnoses(self) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute("SELECT * FROM diagnoses ORDER BY timestamp DESC LIMIT 100").fetchall()
        return [dict(r) for r in rows]

    def add_conversation(self, entry: dict[str, Any]) -> None:
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO conversations (id, task_id, project_id, role, agent, summary, timestamp)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    entry["id"],
                    entry["task_id"],
                    entry["project_id"],
                    entry["role"],
                    entry["agent"],
                    entry["summary"],
                    entry["timestamp"],
                ),
            )
            self._conn.commit()

    def list_conversations(self) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute("SELECT * FROM conversations ORDER BY timestamp DESC LIMIT 60").fetchall()
        return [dict(r) for r in rows]

    def get_profile(self, user_id: str = "user_1") -> dict[str, Any]:
        with self._lock:
            row = self._conn.execute("SELECT * FROM profiles WHERE user_id = ?", (user_id,)).fetchone()
        if row:
            return dict(row)
        default_profile = {
            "user_id": user_id,
            "name": "Dhruva Devaiah",
            "email": "dhruvadevaiahpm@gmail.com",
            "role": "Project Lead",
            "organization": "VOIDWALKER Studio",
            "bio": "Coordinating multi-agent planning, development, verification, and memory workflows.",
            "updated_at": time.time(),
        }
        return self.upsert_profile(default_profile)

    def upsert_profile(self, profile: dict[str, Any]) -> dict[str, Any]:
        user_id = str(profile.get("user_id") or "user_1").strip() or "user_1"
        name = str(profile.get("name") or "Workspace Owner").strip()[:100]
        email = str(profile.get("email") or "").strip()[:160]
        role = str(profile.get("role") or "").strip()[:100]
        organization = str(profile.get("organization") or "").strip()[:120]
        bio = str(profile.get("bio") or "").strip()[:500]
        updated_at = float(profile.get("updated_at") or time.time())
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO profiles (user_id, name, email, role, organization, bio, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(user_id) DO UPDATE SET
                    name = excluded.name,
                    email = excluded.email,
                    role = excluded.role,
                    organization = excluded.organization,
                    bio = excluded.bio,
                    updated_at = excluded.updated_at
                """,
                (user_id, name, email, role, organization, bio, updated_at),
            )
            self._conn.commit()
        return {
            "user_id": user_id,
            "name": name,
            "email": email,
            "role": role,
            "organization": organization,
            "bio": bio,
            "updated_at": updated_at,
        }

    def close(self) -> None:
        with self._lock:
            self._conn.close()
