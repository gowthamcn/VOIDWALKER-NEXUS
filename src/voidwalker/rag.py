"""PurePythonVectorStore and KnowledgeService for 768-dim RAG semantic retrieval."""

from __future__ import annotations

import json
import math
import time
import uuid
from pathlib import Path
from typing import Any

from .errors import NotFoundError, ProviderUnavailableError, ValidationError
from .providers import EmbeddingProvider


def cosine_similarity(a: list[float], b: list[float]) -> float:
    if not a or not b:
        return 0.0
    length = min(len(a), len(b))
    dot = sum(a[i] * b[i] for i in range(length))
    mag_a = math.sqrt(sum(a[i] * a[i] for i in range(length)))
    mag_b = math.sqrt(sum(b[i] * b[i] for i in range(length)))
    if mag_a == 0.0 or mag_b == 0.0:
        return 0.0
    return dot / (mag_a * mag_b)


class PurePythonVectorStore:
    """JSON-backed 768-dim vector store matching VOIDWALKER's /chroma persistence format."""

    def __init__(self, store_dir: Path, embedding_provider: EmbeddingProvider) -> None:
        self.store_dir = store_dir
        self.store_dir.mkdir(parents=True, exist_ok=True)
        self.embedding_provider = embedding_provider
        self.doc_map_path = self.store_dir / "document_map.json"
        self.meta_path = self.store_dir / "metadata.json"
        self.vectors_path = self.store_dir / "vectors.json"

        self.documents: dict[str, str] = {}
        self.metadata: dict[str, dict[str, Any]] = {}
        self.vectors: dict[str, list[float]] = {}
        self.reload()

    def reload(self) -> None:
        if self.doc_map_path.exists():
            self.documents = json.loads(self.doc_map_path.read_text(encoding="utf-8"))
        if self.meta_path.exists():
            self.metadata = json.loads(self.meta_path.read_text(encoding="utf-8"))
        if self.vectors_path.exists():
            raw = json.loads(self.vectors_path.read_text(encoding="utf-8"))
            entries = raw.get("vectors", raw) if isinstance(raw, dict) else {}
            for doc_id, entry in entries.items():
                vec = entry.get("embedding") if isinstance(entry, dict) else entry
                if isinstance(vec, list):
                    self.vectors[doc_id] = [float(x) for x in vec]

    def persist(self) -> None:
        self.doc_map_path.write_text(json.dumps(self.documents, indent=2), encoding="utf-8")
        self.meta_path.write_text(json.dumps(self.metadata, indent=2), encoding="utf-8")
        serialized = {
            "vectors": {
                doc_id: {"embedding": vec, "dim": len(vec)}
                for doc_id, vec in self.vectors.items()
            }
        }
        self.vectors_path.write_text(json.dumps(serialized), encoding="utf-8")

    def add_document(
        self,
        content: str,
        document_type: str = "general",
        agent_name: str = "memory",
        project_id: str | None = None,
        task_id: str | None = None,
    ) -> dict[str, Any]:
        cleaned = content.strip()
        if not cleaned:
            raise ValidationError("Knowledge document content must not be empty")
        doc_id = f"doc_{uuid.uuid4().hex[:8]}"
        vector = self.embedding_provider.embed(cleaned)
        created_at = time.time()
        meta: dict[str, Any] = {
            "document_type": document_type,
            "agent_name": agent_name,
            "created_at": created_at,
        }
        if project_id:
            meta["project_id"] = project_id
        if task_id:
            meta["task_id"] = task_id

        self.documents[doc_id] = cleaned
        self.metadata[doc_id] = meta
        self.vectors[doc_id] = vector
        self.persist()
        return {"id": doc_id, "content": cleaned, **meta, "vector_dim": len(vector)}

    def delete_document(self, doc_id: str) -> None:
        if doc_id not in self.documents:
            raise NotFoundError(f"RAG document not found: {doc_id}")
        self.documents.pop(doc_id, None)
        self.metadata.pop(doc_id, None)
        self.vectors.pop(doc_id, None)
        self.persist()

    def search(
        self,
        query: str,
        k: int = 4,
        agent_name: str | None = None,
        document_type: str | None = None,
        project_id: str | None = None,
    ) -> list[dict[str, Any]]:
        cleaned = query.strip()
        query_vec: list[float] | None = None
        if cleaned:
            query_vec = self.embedding_provider.embed(cleaned)

        results: list[dict[str, Any]] = []
        for doc_id, content in self.documents.items():
            meta = self.metadata.get(doc_id, {})
            if agent_name and agent_name != "all" and meta.get("agent_name") != agent_name:
                continue
            if document_type and document_type != "all" and meta.get("document_type") != document_type:
                continue
            if project_id and project_id != "all" and meta.get("project_id") != project_id:
                continue

            if query_vec is None:
                score = 1.0
            else:
                vec = self.vectors.get(doc_id)
                if vec:
                    sim = cosine_similarity(query_vec, vec)
                    score = round(max(0.0, min(1.0, (sim + 1.0) / 2.0)), 4)
                else:
                    score = 0.0
            results.append(
                {
                    "id": doc_id,
                    "content": content,
                    "document_type": meta.get("document_type", "general"),
                    "agent_name": meta.get("agent_name", "system"),
                    "project_id": meta.get("project_id"),
                    "task_id": meta.get("task_id"),
                    "created_at": meta.get("created_at"),
                    "score": score,
                }
            )

        results.sort(key=lambda item: item["score"], reverse=True)
        return results[:k]


class KnowledgeService:
    """High-level RAG interface shared by all 8 VOIDWALKER agents."""

    def __init__(self, store: PurePythonVectorStore) -> None:
        self.store = store

    def search(
        self,
        query: str,
        k: int = 4,
        agent_name: str | None = None,
        document_type: str | None = None,
        project_id: str | None = None,
    ) -> tuple[list[dict[str, Any]], str | None]:
        try:
            hits = self.store.search(
                query=query,
                k=k,
                agent_name=agent_name,
                document_type=document_type,
                project_id=project_id,
            )
            return hits, None
        except ProviderUnavailableError as exc:
            return [], str(exc)

    def index_knowledge(
        self,
        content: str,
        document_type: str = "task_outcome",
        agent_name: str = "memory",
        project_id: str | None = None,
        task_id: str | None = None,
    ) -> dict[str, Any]:
        return self.store.add_document(
            content=content,
            document_type=document_type,
            agent_name=agent_name,
            project_id=project_id,
            task_id=task_id,
        )
