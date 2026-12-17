"""Isolated workspace file manager with strict path-traversal confinement."""

from __future__ import annotations

import shutil
from pathlib import Path
from typing import Any

from .errors import NotFoundError, PathTraversalError, ValidationError

EXCLUDED_EXPORT_DIRS = {
    "__pycache__",
    "node_modules",
    ".git",
    ".hg",
    ".svn",
    ".venv",
    "venv",
    "env",
    ".pytest_cache",
    ".mypy_cache",
    ".ruff_cache",
    ".cache",
    ".tox",
}

EXCLUDED_EXPORT_SUFFIXES = {
    ".pyc",
    ".pyo",
    ".pyd",
    ".tmp",
    ".temp",
    ".swp",
    ".swo",
    ".zip",
}

EXCLUDED_EXPORT_NAMES = {
    ".ds_store",
    "thumbs.db",
}

STATIC_PREVIEW_MIME_TYPES: dict[str, str] = {
    ".html": "text/html; charset=utf-8",
    ".htm": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".mjs": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".ico": "image/x-icon",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".ttf": "font/ttf",
    ".txt": "text/plain; charset=utf-8",
    ".md": "text/markdown; charset=utf-8",
}


def is_excluded_workspace_path(rel_parts: tuple[str, ...]) -> bool:
    if not rel_parts:
        return True
    dir_parts = rel_parts[:-1]
    if any(part.lower() in EXCLUDED_EXPORT_DIRS for part in dir_parts):
        return True
    filename = rel_parts[-1].lower()
    if filename in EXCLUDED_EXPORT_NAMES or filename.endswith("~"):
        return True
    if filename == ".env" or (filename.startswith(".env.") and filename != ".env.example"):
        return True
    suffix = Path(filename).suffix.lower()
    if suffix in EXCLUDED_EXPORT_SUFFIXES:
        return True
    return False


class WorkspaceManager:
    """Confines every workspace read/write/delete inside the configured workspace root."""

    def __init__(self, root_dir: Path) -> None:
        self.root_dir = root_dir.resolve()
        self.root_dir.mkdir(parents=True, exist_ok=True)

    def _project_root(self, project_id: str) -> Path:
        if not project_id or any(ch in project_id for ch in ("/", "\\", "..", "\0")):
            raise PathTraversalError(f"Invalid project identifier: {project_id!r}")
        target = (self.root_dir / project_id).resolve()
        if target != self.root_dir and self.root_dir not in target.parents:
            raise PathTraversalError("Project path escapes workspace root")
        return target

    def resolve_file_path(self, project_id: str, relative_name: str) -> Path:
        if not relative_name or "\0" in relative_name or "\\" in relative_name:
            raise ValidationError("Filename must not be empty or contain invalid characters")
        cleaned = relative_name.strip().lstrip("/")
        if not cleaned or cleaned == ".":
            raise ValidationError("Filename must not be empty")
        rel_path = Path(cleaned)
        if rel_path.is_absolute() or ".." in rel_path.parts or Path(relative_name).is_absolute():
            raise PathTraversalError(f"Unsafe file path rejected: {relative_name!r}")
        proj_root = self._project_root(project_id)
        candidate = proj_root / rel_path
        if candidate.is_symlink():
            raise PathTraversalError(f"Symlink file access rejected: {relative_name!r}")
        resolved = candidate.resolve()
        if proj_root not in resolved.parents:
            raise PathTraversalError(f"Path traversal blocked for {relative_name!r}")
        return resolved

    def ensure_project_dir(self, project_id: str) -> Path:
        proj_root = self._project_root(project_id)
        proj_root.mkdir(parents=True, exist_ok=True)
        return proj_root

    def _walk_workspace_files(self, project_id: str, *, export_mode: bool = False) -> list[dict[str, Any]]:
        proj_root = self._project_root(project_id)
        if not proj_root.exists():
            return []
        items: list[dict[str, Any]] = []
        for entry in sorted(proj_root.rglob("*")):
            if entry.is_symlink():
                continue
            if entry.is_file():
                resolved = entry.resolve()
                if proj_root not in resolved.parents:
                    continue
                rel_parts = entry.relative_to(proj_root).parts
                if export_mode:
                    if is_excluded_workspace_path(rel_parts):
                        continue
                else:
                    if "__pycache__" in rel_parts or entry.suffix in (".pyc", ".pyo"):
                        continue
                stat = entry.stat()
                rel = entry.relative_to(proj_root).as_posix()
                items.append(
                    {
                        "name": rel,
                        "ext": entry.suffix.lstrip(".").lower() or "txt",
                        "size": stat.st_size,
                        "updated_at": stat.st_mtime,
                    }
                )
        return items

    def list_files(self, project_id: str) -> list[dict[str, Any]]:
        return self._walk_workspace_files(project_id, export_mode=False)

    def list_exportable_files(self, project_id: str) -> list[dict[str, Any]]:
        return self._walk_workspace_files(project_id, export_mode=True)

    def detect_preview_info(self, project_id: str) -> dict[str, Any]:
        files = self.list_files(project_id)
        file_names = [f["name"] for f in files]
        has_index = "index.html" in file_names
        static_files = [
            name for name in file_names if Path(name).suffix.lower() in STATIC_PREVIEW_MIME_TYPES
        ]
        if has_index:
            return {
                "supported": True,
                "project_type": "static_html",
                "entry_file": "index.html",
                "has_index_html": True,
                "entry_exists": True,
                "static_file_count": len(static_files),
                "detected_files": static_files,
                "reason": "Static HTML/CSS/JS application detected (index.html entry point found).",
                "error": None,
            }
        reason = "Entry file index.html is missing in this project workspace."
        return {
            "supported": False,
            "project_type": "unsupported",
            "entry_file": "index.html",
            "has_index_html": False,
            "entry_exists": False,
            "static_file_count": len(static_files),
            "detected_files": static_files,
            "reason": reason,
            "error": reason,
        }

    def read_static_preview_file(self, project_id: str, relative_path: str = "") -> tuple[bytes, str]:
        cleaned = (relative_path or "").strip().lstrip("/")
        if not cleaned:
            cleaned = "index.html"
        target = self.resolve_file_path(project_id, cleaned)
        proj_root = self._project_root(project_id)
        rel_parts = target.relative_to(proj_root).parts
        if is_excluded_workspace_path(rel_parts):
            raise PathTraversalError(f"Access to excluded file rejected: {cleaned!r}")
        suffix = target.suffix.lower()
        mime_type = STATIC_PREVIEW_MIME_TYPES.get(suffix)
        if not mime_type:
            raise PathTraversalError(f"Unsupported file type for static preview: {cleaned!r}")
        if not target.exists() or not target.is_file():
            raise NotFoundError(f"Preview asset not found: {cleaned}")
        return target.read_bytes(), mime_type

    def read_file(self, project_id: str, filename: str) -> str:
        target = self.resolve_file_path(project_id, filename)
        if not target.exists() or not target.is_file():
            raise NotFoundError(f"File not found: {filename}")
        return target.read_text(encoding="utf-8")

    def write_file(self, project_id: str, filename: str, content: str) -> dict[str, Any]:
        target = self.resolve_file_path(project_id, filename)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content, encoding="utf-8")
        stat = target.stat()
        return {
            "name": target.relative_to(self._project_root(project_id)).as_posix(),
            "size": stat.st_size,
            "updated_at": stat.st_mtime,
        }

    def delete_file(self, project_id: str, filename: str) -> None:
        target = self.resolve_file_path(project_id, filename)
        if not target.exists() or not target.is_file():
            raise NotFoundError(f"File not found: {filename}")
        target.unlink()

    def delete_project_dir(self, project_id: str) -> None:
        proj_root = self._project_root(project_id)
        if proj_root.exists():
            shutil.rmtree(proj_root)
