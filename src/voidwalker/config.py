"""Environment-backed runtime settings for VOIDWALKER."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path


@dataclass
class Settings:
    data_dir: Path
    workspace_dir: Path
    chroma_dir: Path
    log_dir: Path
    default_model_provider: str = "ollama"
    ollama_base_url: str = "http://127.0.0.1:11434"
    ollama_model: str = "qwen3:4b"
    embedding_model: str = "nomic-embed-text"
    temperature: float = 0.2
    max_retries: int = 2
    request_timeout: int = 30
    rag_top_k: int = 4
    port: int = 8002
    log_level: str = "INFO"

    @classmethod
    def from_env(cls, root_dir: Path | None = None) -> "Settings":
        base = (root_dir or Path.cwd()).resolve()
        data_env = os.getenv("DATA_DIR", "").strip()
        data_dir = Path(data_env).resolve() if data_env else (base / "data")
        workspace_env = os.getenv("WORKSPACE_DIR", "").strip()
        workspace_dir = Path(workspace_env).resolve() if workspace_env else (data_dir / "workspaces")
        chroma_dir = base / "chroma"
        log_env = os.getenv("LOG_DIR", "").strip()
        log_dir = Path(log_env).resolve() if log_env else (data_dir / "logs")

        return cls(
            data_dir=data_dir,
            workspace_dir=workspace_dir,
            chroma_dir=chroma_dir,
            log_dir=log_dir,
            default_model_provider=os.getenv("DEFAULT_MODEL_PROVIDER", "").strip() or "ollama",
            ollama_base_url=(os.getenv("OLLAMA_BASE_URL", "").strip() or "http://127.0.0.1:11434").rstrip("/"),
            ollama_model=os.getenv("OLLAMA_MODEL", "").strip() or "qwen3:4b",
            embedding_model=os.getenv("EMBEDDING_MODEL", "").strip() or "nomic-embed-text",
            temperature=float(os.getenv("TEMPERATURE", "").strip() or "0.2"),
            max_retries=int(os.getenv("MAX_RETRIES", "").strip() or "2"),
            request_timeout=int(os.getenv("REQUEST_TIMEOUT", "").strip() or "30"),
            rag_top_k=int(os.getenv("RAG_TOP_K", "").strip() or "4"),
            port=int(os.getenv("PORT", "").strip() or "8002"),
            log_level=os.getenv("LOG_LEVEL", "").strip() or "INFO",
        )
