import logging
import sys
from logging.handlers import RotatingFileHandler
from pathlib import Path
from typing import Optional

from server.core import config

_LOG_FORMAT = "%(asctime)s | %(levelname)-7s | %(name)s | %(message)s"
_DATE_FORMAT = "%Y-%m-%d %H:%M:%S"
_ROOT_LOGGER_NAME = "neuro_dnd"
_configured = False


def _get_log_file() -> Path:
    log_dir = Path(config.DATA_DIR) / "logs"
    log_dir.mkdir(parents=True, exist_ok=True)
    return log_dir / "server.log"


def configure_logging(level: int = logging.INFO) -> logging.Logger:
    """Configures the base application logger with console and rotating file handlers."""
    global _configured
    base_logger = logging.getLogger(_ROOT_LOGGER_NAME)
    if _configured and base_logger.handlers:
        return base_logger

    base_logger.setLevel(level)
    base_logger.propagate = False
    formatter = logging.Formatter(_LOG_FORMAT, datefmt=_DATE_FORMAT)

    console_handler = logging.StreamHandler(sys.stdout)
    console_handler.setLevel(level)
    console_handler.setFormatter(formatter)
    base_logger.addHandler(console_handler)

    try:
        file_handler = RotatingFileHandler(
            _get_log_file(),
            maxBytes=5 * 1024 * 1024,
            backupCount=3,
            encoding="utf-8",
        )
        file_handler.setLevel(level)
        file_handler.setFormatter(formatter)
        base_logger.addHandler(file_handler)
    except OSError as exc:
        base_logger.warning("Failed to attach rotating file logger: %s", exc)

    _configured = True
    return base_logger


def get_logger(name: Optional[str] = None) -> logging.Logger:
    """Returns a child logger under the neuro_dnd namespace."""
    configure_logging()
    if not name or name == _ROOT_LOGGER_NAME:
        return logging.getLogger(_ROOT_LOGGER_NAME)
    short = name if name.startswith(f"{_ROOT_LOGGER_NAME}.") else f"{_ROOT_LOGGER_NAME}.{name}"
    return logging.getLogger(short)
