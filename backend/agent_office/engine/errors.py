"""사용자에게 그대로 보여 줄 수 있는 오류."""


class NotFound(LookupError):
    pass


class Conflict(RuntimeError):
    """지금 상태에서는 할 수 없는 일."""
