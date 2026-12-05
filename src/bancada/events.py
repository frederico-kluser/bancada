"""In-process publish/subscribe bus feeding the SSE endpoint."""

from __future__ import annotations

import asyncio
import contextlib
import json
from collections.abc import AsyncIterator
from typing import Any


class EventBus:
    """Fan-out of JSON events to any number of SSE subscribers.

    Slow subscribers never block publishers: when a subscriber queue is full the
    oldest event is dropped (telemetry is lossy by nature; run state is re-fetched
    by the UI on reconnect).
    """

    def __init__(self, maxsize: int = 1000) -> None:
        self._subscribers: set[asyncio.Queue[str]] = set()
        self._maxsize = maxsize

    def publish(self, event: dict[str, Any]) -> None:
        data = json.dumps(event, separators=(",", ":"), ensure_ascii=False)
        for queue in list(self._subscribers):
            if queue.full():
                with contextlib.suppress(asyncio.QueueEmpty):
                    queue.get_nowait()
            with contextlib.suppress(asyncio.QueueFull):
                queue.put_nowait(data)

    @property
    def subscriber_count(self) -> int:
        return len(self._subscribers)

    async def stream(self, hello: dict[str, Any], heartbeat_s: float = 15.0) -> AsyncIterator[str]:
        queue: asyncio.Queue[str] = asyncio.Queue(self._maxsize)
        self._subscribers.add(queue)
        try:
            yield f"data: {json.dumps(hello)}\n\n"
            while True:
                try:
                    data = await asyncio.wait_for(queue.get(), timeout=heartbeat_s)
                except TimeoutError:
                    yield ": keep-alive\n\n"
                    continue
                yield f"data: {data}\n\n"
        finally:
            self._subscribers.discard(queue)
