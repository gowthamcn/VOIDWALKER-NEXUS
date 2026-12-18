"""Custom domain exceptions for VOIDWALKER backend."""


class VoidwalkerError(Exception):
    """Base error for VOIDWALKER operations."""


class PathTraversalError(VoidwalkerError):
    """Raised when a path escapes a confined project workspace."""


class ValidationError(VoidwalkerError):
    """Raised when task, project, or agent selection inputs are invalid."""


class NotFoundError(VoidwalkerError):
    """Raised when a requested project, task, approval, or document does not exist."""


class ProviderUnavailableError(VoidwalkerError):
    """Raised when Ollama or an external AI model provider cannot be reached."""


class ConflictError(VoidwalkerError):
    """Raised when creating or renaming a resource conflicts with an existing target."""
