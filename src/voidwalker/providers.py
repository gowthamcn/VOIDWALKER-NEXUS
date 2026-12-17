"""Model and embedding provider abstractions for VOIDWALKER (Ollama + isolated test doubles)."""

from __future__ import annotations

import json
import math
import time
import urllib.error
import urllib.request
from typing import Protocol

from .config import Settings
from .errors import ProviderUnavailableError


class LLMProvider(Protocol):
    """Contract for chat/reasoning providers used by VOIDWALKER agents."""

    def generate(self, system_prompt: str, user_prompt: str) -> str:
        ...

    def health_check(self) -> dict[str, object]:
        ...


class EmbeddingProvider(Protocol):
    """Contract for 768-dimensional embedding providers."""

    def embed(self, text: str) -> list[float]:
        ...


class OllamaLLMProvider:
    """Direct HTTP client for local Ollama (`qwen3:4b`) with bounded retries and no silent fake fallback."""

    def __init__(self, settings: Settings) -> None:
        self.base_url = settings.ollama_base_url.rstrip("/")
        self.model = settings.ollama_model
        self.embedding_model = settings.embedding_model
        self.temperature = settings.temperature
        self.timeout = max(1, int(settings.request_timeout))
        self.max_retries = max(0, int(settings.max_retries))

    def generate(self, system_prompt: str, user_prompt: str) -> str:
        payload = json.dumps(
            {
                "model": self.model,
                "messages": [
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": user_prompt},
                ],
                "stream": False,
                "options": {"temperature": self.temperature},
            }
        ).encode("utf-8")

        last_exc: Exception | None = None
        for attempt in range(self.max_retries + 1):
            req = urllib.request.Request(
                f"{self.base_url}/api/chat",
                data=payload,
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            try:
                with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                    body = json.loads(resp.read().decode("utf-8"))
                    content = str(
                        body.get("message", {}).get("content", "") or body.get("response", "")
                    ).strip()
                    if not content:
                        raise ProviderUnavailableError(
                            f"Ollama model '{self.model}' returned an empty response."
                        )
                    return content
            except (urllib.error.URLError, TimeoutError, OSError, json.JSONDecodeError) as exc:
                last_exc = exc
                if attempt < self.max_retries:
                    time.sleep(min(1.5, 0.25 * (attempt + 1)))
                    continue

        raise ProviderUnavailableError(
            f"Ollama model '{self.model}' unreachable at {self.base_url} after {self.max_retries + 1} attempt(s): {last_exc}"
        ) from last_exc

    def health_check(self) -> dict[str, object]:
        req = urllib.request.Request(f"{self.base_url}/api/tags", method="GET")
        try:
            with urllib.request.urlopen(req, timeout=3) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                models = [str(m.get("name", "")) for m in data.get("models", []) if m.get("name")]
                has_chat = any(m == self.model or m.startswith(f"{self.model}:") for m in models)
                has_embed = any(
                    m == self.embedding_model or m.startswith(f"{self.embedding_model}:")
                    for m in models
                )
                status = "connected" if (has_chat and has_embed) else "degraded"
                return {
                    "status": status,
                    "models": ", ".join(models) or "none",
                    "model_available": has_chat,
                    "embedding_available": has_embed,
                }
        except (urllib.error.URLError, TimeoutError, OSError, json.JSONDecodeError) as exc:
            return {
                "status": "unavailable",
                "detail": str(exc),
                "model_available": False,
                "embedding_available": False,
            }


class OllamaEmbeddingProvider:
    """Ollama `nomic-embed-text` 768-dim embedding client with bounded retries and explicit failure."""

    def __init__(self, settings: Settings) -> None:
        self.base_url = settings.ollama_base_url.rstrip("/")
        self.model = settings.embedding_model
        self.timeout = max(1, int(settings.request_timeout))
        self.max_retries = max(0, int(settings.max_retries))

    def embed(self, text: str) -> list[float]:
        payload = json.dumps({"model": self.model, "prompt": text}).encode("utf-8")
        last_exc: Exception | None = None
        for attempt in range(self.max_retries + 1):
            req = urllib.request.Request(
                f"{self.base_url}/api/embeddings",
                data=payload,
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            try:
                with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                    data = json.loads(resp.read().decode("utf-8"))
                    vec = data.get("embedding")
                    if not isinstance(vec, list) or not vec:
                        raise ProviderUnavailableError("Empty embedding vector returned by Ollama")
                    return normalize_vector([float(x) for x in vec])
            except (urllib.error.URLError, TimeoutError, OSError, json.JSONDecodeError) as exc:
                last_exc = exc
                if attempt < self.max_retries:
                    time.sleep(min(1.5, 0.25 * (attempt + 1)))
                    continue

        raise ProviderUnavailableError(
            f"Ollama embedding model '{self.model}' unreachable at {self.base_url} after {self.max_retries + 1} attempt(s): {last_exc}"
        ) from last_exc


class MockTestLLMProvider:
    """Explicit test-only provider for isolated unit and integration test suites."""

    def __init__(self, canned_response: str | None = None) -> None:
        self.canned_response = canned_response
        self.calls: list[tuple[str, str]] = []

    def generate(self, system_prompt: str, user_prompt: str) -> str:
        self.calls.append((system_prompt, user_prompt))
        if self.canned_response is not None:
            return self.canned_response
        return f"[test-provider] Processed: {user_prompt[:120]}"

    def health_check(self) -> dict[str, object]:
        return {
            "status": "test_provider",
            "models": "isolated-test-double",
            "model_available": True,
            "embedding_available": True,
        }


class MockTestEmbeddingProvider:
    """Explicit test-only 768-dim unit vector provider for unit tests."""

    DIM = 768

    def embed(self, text: str) -> list[float]:
        vec = [0.0] * self.DIM
        tokens = [t for t in text.lower().split() if t]
        for tok in tokens:
            idx = sum(ord(c) * (i + 1) for i, c in enumerate(tok)) % self.DIM
            vec[idx] += 1.0
        return normalize_vector(vec)


def normalize_vector(vec: list[float]) -> list[float]:
    mag = math.sqrt(sum(v * v for v in vec))
    if mag == 0.0:
        return vec
    return [v / mag for v in vec]
