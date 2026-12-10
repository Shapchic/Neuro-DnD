import asyncio
from contextlib import asynccontextmanager
from typing import Optional, Dict
from fastapi import HTTPException, status

from server.core import config

OVERLOAD_MESSAGE = "Сервер генерации перегружен (HTTP 503). Пожалуйста, подождите..."


class InferenceLimiter:
    """
    Manages GPU/CPU hardware resource concurrency for local AI models (Qwen Text & ComfyUI Image).
    Prevents CUDA Out-Of-Memory (OOM) crashes by restricting parallel inference requests
    and enforcing queue wait timeouts.
    """

    def __init__(
        self,
        max_concurrent_text: Optional[int] = None,
        max_concurrent_image: Optional[int] = None,
        text_timeout: Optional[float] = None,
        image_timeout: Optional[float] = None,
    ):
        self._custom_max_text = max_concurrent_text
        self._custom_max_image = max_concurrent_image
        self._custom_text_timeout = text_timeout
        self._custom_image_timeout = image_timeout

        # Loop-aware semaphores to support running across different event loops (e.g. pytest, uvicorn reload)
        self._text_semaphores: Dict[asyncio.AbstractEventLoop, asyncio.Semaphore] = {}
        self._image_semaphores: Dict[asyncio.AbstractEventLoop, asyncio.Semaphore] = {}

        self._active_text: int = 0
        self._waiting_text: int = 0
        self._active_image: int = 0
        self._waiting_image: int = 0

    @property
    def max_concurrent_text(self) -> int:
        if self._custom_max_text is not None:
            return self._custom_max_text
        return getattr(config, "MAX_CONCURRENT_TEXT_GENERATIONS", 2)

    @property
    def max_concurrent_image(self) -> int:
        if self._custom_max_image is not None:
            return self._custom_max_image
        return getattr(config, "MAX_CONCURRENT_IMAGE_GENERATIONS", 1)

    @property
    def text_timeout(self) -> float:
        if self._custom_text_timeout is not None:
            return self._custom_text_timeout
        return getattr(config, "TEXT_QUEUE_TIMEOUT_SECONDS", 30.0)

    @property
    def image_timeout(self) -> float:
        if self._custom_image_timeout is not None:
            return self._custom_image_timeout
        return getattr(config, "IMAGE_QUEUE_TIMEOUT_SECONDS", 60.0)

    def _get_text_semaphore(self) -> asyncio.Semaphore:
        loop = asyncio.get_running_loop()
        sem = self._text_semaphores.get(loop)
        if sem is None:
            sem = asyncio.Semaphore(self.max_concurrent_text)
            self._text_semaphores[loop] = sem
        return sem

    def _get_image_semaphore(self) -> asyncio.Semaphore:
        loop = asyncio.get_running_loop()
        sem = self._image_semaphores.get(loop)
        if sem is None:
            sem = asyncio.Semaphore(self.max_concurrent_image)
            self._image_semaphores[loop] = sem
        return sem

    @asynccontextmanager
    async def acquire_text_slot(self, timeout: Optional[float] = None):
        """
        Asynchronously acquires a slot for Ollama (Qwen Text) generation.
        Raises HTTP 503 if timeout is exceeded while waiting in queue.
        """
        sem = self._get_text_semaphore()
        effective_timeout = timeout if timeout is not None else self.text_timeout

        self._waiting_text += 1
        try:
            try:
                await asyncio.wait_for(sem.acquire(), timeout=effective_timeout)
            except asyncio.TimeoutError:
                raise HTTPException(
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    detail=OVERLOAD_MESSAGE,
                )
        finally:
            self._waiting_text -= 1

        self._active_text += 1
        try:
            yield
        finally:
            self._active_text -= 1
            sem.release()

    @asynccontextmanager
    async def acquire_image_slot(self, timeout: Optional[float] = None):
        """
        Asynchronously acquires a slot for ComfyUI (Image) generation.
        Raises HTTP 503 if timeout is exceeded while waiting in queue.
        """
        sem = self._get_image_semaphore()
        effective_timeout = timeout if timeout is not None else self.image_timeout

        self._waiting_image += 1
        try:
            try:
                await asyncio.wait_for(sem.acquire(), timeout=effective_timeout)
            except asyncio.TimeoutError:
                raise HTTPException(
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    detail=OVERLOAD_MESSAGE,
                )
        finally:
            self._waiting_image -= 1

        self._active_image += 1
        try:
            yield
        finally:
            self._active_image -= 1
            sem.release()

    text_slot = acquire_text_slot
    image_slot = acquire_image_slot

    def get_stats(self) -> dict:
        """Returns current active and waiting inference task counts."""
        return {
            "text": {
                "active": self._active_text,
                "waiting": self._waiting_text,
                "limit": self.max_concurrent_text,
            },
            "image": {
                "active": self._active_image,
                "waiting": self._waiting_image,
                "limit": self.max_concurrent_image,
            },
        }


gpu_limiter = InferenceLimiter()


@asynccontextmanager
async def acquire_text_slot(timeout: Optional[float] = None):
    async with gpu_limiter.acquire_text_slot(timeout=timeout):
        yield


@asynccontextmanager
async def acquire_image_slot(timeout: Optional[float] = None):
    async with gpu_limiter.acquire_image_slot(timeout=timeout):
        yield
