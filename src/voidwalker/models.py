"""Canonical domain models and agent definitions for VOIDWALKER."""

from __future__ import annotations

from dataclasses import dataclass, field
from enum import Enum
from typing import Any


class ExecutionMode(str, Enum):
    AUTONOMOUS = "autonomous"
    MANUAL = "manual"


class AgentStatus(str, Enum):
    IDLE = "idle"
    RUNNING = "running"
    WAITING = "waiting"
    COMPLETED = "completed"
    FAILED = "failed"
    UNAVAILABLE = "unavailable"


CANONICAL_AGENT_ORDER: tuple[str, ...] = (
    "planner",
    "researcher",
    "architect",
    "developer",
    "tester",
    "debugger",
    "reviewer",
    "memory",
)


AGENT_DEFINITIONS: tuple[dict[str, str], ...] = (
    {
        "id": "planner",
        "name": "Planner",
        "role": "Goal Decomposition & Risk Assessment",
        "description": "Breaks natural-language goals into ordered subtasks, execution modes, and safety checks.",
        "color": "#38BDF8",
    },
    {
        "id": "researcher",
        "name": "Researcher",
        "role": "RAG Retrieval & Context Synthesis",
        "description": "Retrieves relevant architectural notes, conventions, and prior learnings from semantic memory.",
        "color": "#A78BFA",
    },
    {
        "id": "architect",
        "name": "Architect",
        "role": "System Topology & Interface Design",
        "description": "Defines module boundaries, target workspace files, and data contracts before implementation.",
        "color": "#2DD4BF",
    },
    {
        "id": "developer",
        "name": "Developer",
        "role": "Implementation & File Generation",
        "description": "Generates and updates source, configuration, and specification files inside the project workspace.",
        "color": "#34D399",
    },
    {
        "id": "tester",
        "name": "Tester",
        "role": "Verification & Assertion Suite",
        "description": "Validates generated modules against functional requirements, edge cases, and regression suites.",
        "color": "#FBBF24",
    },
    {
        "id": "debugger",
        "name": "Debugger",
        "role": "Root-Cause Diagnosis & Self-Correction",
        "description": "Analyzes failures, identifies root causes, and coordinates bounded corrective patches.",
        "color": "#F87171",
    },
    {
        "id": "reviewer",
        "name": "Reviewer",
        "role": "Quality & Security Gatekeeper",
        "description": "Audits deliverables for safety compliance, workspace confinement, and completion readiness.",
        "color": "#60A5FA",
    },
    {
        "id": "memory",
        "name": "Memory",
        "role": "Episodic & Knowledge Indexing",
        "description": "Persists task outcomes and stores verified knowledge for future semantic retrieval.",
        "color": "#E879F9",
    },
)


@dataclass
class AgentExecutionResult:
    agent: str
    status: str
    output: str
    confidence: float = 0.95
    data: dict[str, Any] = field(default_factory=dict)
