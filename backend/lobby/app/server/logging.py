from __future__ import annotations

import logging
import logging.handlers
import sys
from enum import Enum
from http import HTTPStatus
from pathlib import Path
from typing import TYPE_CHECKING

import structlog
from pydantic import field_validator
from pydantic_settings import BaseSettings

if TYPE_CHECKING:
    from collections.abc import MutableMapping
    from typing import Any

_VALID_LOG_FORMATS = {"json", "console", ""}
_VALID_LOG_LEVELS = {"DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"}
_LOOPBACK_HOSTS = {"127.0.0.1", "::1"}
_UVICORN_ACCESS_ARG_COUNT = 5


def _serialize_enums(
    _logger: object,
    _method_name: str,
    event_dict: MutableMapping[str, Any],
) -> MutableMapping[str, Any]:
    """
    Replace Enum instances with their .value for readable log output.
    """
    for key, value in event_dict.items():
        if isinstance(value, Enum):
            event_dict[key] = value.value
        elif isinstance(value, dict):
            event_dict[key] = {k: v.value if isinstance(v, Enum) else v for k, v in value.items()}

    return event_dict


def is_local_health_check_success(record: logging.LogRecord) -> bool:
    """
    Tell a successful GET /health from this host (the container's healthcheck) in a Uvicorn access record.
    """
    args = record.args
    if not isinstance(args, tuple) or len(args) != _UVICORN_ACCESS_ARG_COUNT:
        return False

    client, method, path, _http_version, status = args
    succeeded = status == HTTPStatus.OK
    from_this_host = str(client).rpartition(":")[0] in _LOOPBACK_HOSTS
    return method == "GET" and path == "/health" and succeeded and from_this_host


class _DropLocalHealthCheckSuccesses(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        return not is_local_health_check_success(record)


_LOCAL_HEALTH_CHECK_FILTER = _DropLocalHealthCheckSuccesses()


class LoggingSettings(BaseSettings):
    model_config = {"env_prefix": ""}

    log_level: str = "INFO"
    log_format: str = ""

    @field_validator("log_level", mode="before")
    @classmethod
    def validate_log_level(cls, v: str) -> str:
        value = v.upper()
        if value not in _VALID_LOG_LEVELS:
            msg = f"Invalid LOG_LEVEL={value!r}. Must be one of {', '.join(sorted(_VALID_LOG_LEVELS))}."
            raise ValueError(msg)

        return value

    @field_validator("log_format", mode="before")
    @classmethod
    def validate_log_format(cls, v: str) -> str:
        value = v.lower()
        if value not in _VALID_LOG_FORMATS:
            msg = f"Invalid LOG_FORMAT={value!r}. Must be 'json', 'console', or unset."
            raise ValueError(msg)

        return value


def _build_stdlib_formatter(*, json_mode: bool, colors: bool = False) -> logging.Formatter:
    """
    Build a stdlib ProcessorFormatter for handler output.

    Records from plain stdlib loggers (asyncio, websockets, py.warnings) pass through the foreign pre-chain, so they
    carry the same level, logger name and timestamp as structlog records.
    """
    foreign_pre_chain = [
        structlog.stdlib.add_logger_name,
        structlog.stdlib.add_log_level,
        structlog.processors.TimeStamper(fmt="iso"),
    ]
    if json_mode:
        return structlog.stdlib.ProcessorFormatter(
            foreign_pre_chain=foreign_pre_chain,
            processors=[
                structlog.stdlib.ProcessorFormatter.remove_processors_meta,
                structlog.processors.format_exc_info,
                structlog.processors.JSONRenderer(),
            ],
        )

    return structlog.stdlib.ProcessorFormatter(
        foreign_pre_chain=foreign_pre_chain,
        processors=[
            structlog.stdlib.ProcessorFormatter.remove_processors_meta,
            structlog.processors.format_exc_info,
            structlog.dev.ConsoleRenderer(colors=colors),
        ],
    )


def setup_logging(
    log_dir: Path | str | None = None,
    level: int | None = None,
) -> Path | None:
    """
    Configure structlog with stdout and optional file output.

    Level and format come from LoggingSettings (LOG_LEVEL, default INFO; LOG_FORMAT). When log_dir is provided, writes
    to a fixed ``app.log`` file inside that directory using WatchedFileHandler (compatible with logrotate). Returns the
    log file path if created, None otherwise. warnings.warn() calls go through the py.warnings logger, so they reach the
    log file instead of bare stderr.
    """
    settings = LoggingSettings()
    json_mode = settings.log_format == "json"

    if level is None:
        level = getattr(logging, settings.log_level)

    # Configure structlog pipeline.
    # format_exc_info is intentionally NOT here — it runs in ProcessorFormatter
    # to avoid double-processing tracebacks in file output.
    structlog.configure(
        processors=[
            structlog.contextvars.merge_contextvars,
            structlog.stdlib.add_logger_name,
            structlog.stdlib.add_log_level,
            structlog.processors.TimeStamper(fmt="iso"),
            _serialize_enums,
            structlog.processors.StackInfoRenderer(),
            structlog.processors.UnicodeDecoder(),
            structlog.stdlib.ProcessorFormatter.wrap_for_formatter,
        ],
        logger_factory=structlog.stdlib.LoggerFactory(),
        wrapper_class=structlog.make_filtering_bound_logger(level),
        cache_logger_on_first_use=True,
    )

    # Configure stdlib root logger
    root_logger = logging.getLogger()
    root_logger.setLevel(level)
    root_logger.handlers.clear()

    # Silence noisy HTTP client internals (httpx logs every request,
    # httpcore logs raw TCP send/receive details).
    logging.getLogger("httpx").setLevel(logging.WARNING)
    logging.getLogger("httpcore").setLevel(logging.WARNING)
    logging.getLogger("uvicorn.access").addFilter(_LOCAL_HEALTH_CHECK_FILTER)
    logging.captureWarnings(capture=True)

    stdout_formatter = _build_stdlib_formatter(json_mode=json_mode, colors=sys.stdout.isatty())

    stdout_handler = logging.StreamHandler(sys.stdout)
    stdout_handler.setFormatter(stdout_formatter)
    root_logger.addHandler(stdout_handler)

    if log_dir:
        dir_path = Path(log_dir)
        dir_path.mkdir(parents=True, exist_ok=True)
        file_path = dir_path / "app.log"

        file_formatter = _build_stdlib_formatter(json_mode=json_mode, colors=False)
        file_handler = logging.handlers.WatchedFileHandler(file_path)
        file_handler.setFormatter(file_formatter)
        root_logger.addHandler(file_handler)
        return file_path

    return None
