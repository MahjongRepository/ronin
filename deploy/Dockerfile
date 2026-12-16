ARG PYTHON_VERSION=3.14.10
ARG PYTHON_MINOR=3.14
ARG ALPINE_VERSION=3.24
ARG NODE_VERSION=26.13.0
ARG UV_VERSION=0.13.7
ARG GO_VERSION

# =============================================================================
# Stage 1: Build frontend assets
# =============================================================================
FROM node:${NODE_VERSION}-alpine AS lobby-builder

WORKDIR /app/frontend/lobby

COPY frontend/lobby/package.json frontend/lobby/package-lock.json frontend/lobby/.npmrc ./
RUN npm ci

COPY frontend/lobby/ ./
COPY frontend/shared/src /app/frontend/shared/src

ARG APP_VERSION=dev
ARG GIT_COMMIT=unknown
ENV APP_VERSION=${APP_VERSION} GIT_COMMIT=${GIT_COMMIT} NODE_ENV=production

RUN npm run build

FROM node:${NODE_VERSION}-alpine AS game-v2-builder

WORKDIR /app/frontend/game_v2

COPY frontend/game_v2/package.json frontend/game_v2/package-lock.json frontend/game_v2/.npmrc ./
RUN npm ci

COPY frontend/game_v2/ ./
COPY frontend/shared/src /app/frontend/shared/src

ARG APP_VERSION=dev
ARG GIT_COMMIT=unknown
ENV APP_VERSION=${APP_VERSION} GIT_COMMIT=${GIT_COMMIT} NODE_ENV=production

RUN npm run build

FROM golang:${GO_VERSION}-alpine${ALPINE_VERSION} AS game-builder
ARG GO_VERSION

WORKDIR /src

COPY mise.toml /tmp/mise.toml
RUN grep -qx "go = \"${GO_VERSION}\"" /tmp/mise.toml || { echo "GO_VERSION ${GO_VERSION} is not the Go pinned in mise.toml" >&2; exit 1; }

COPY backend/game_v2/go.mod backend/game_v2/go.sum ./
RUN --mount=type=cache,target=/go/pkg/mod go mod download

COPY backend/game_v2/ ./
RUN --mount=type=cache,target=/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 go build -trimpath -ldflags='-s -w' -o /out/ ./cmd/gameserver ./cmd/migrate ./cmd/stats-rebuild ./cmd/prune-solo-games

FROM alpine:${ALPINE_VERSION} AS game

RUN addgroup -g 1000 app && adduser -u 1000 -G app -s /bin/sh -D app

WORKDIR /app

COPY --from=game-builder /out/gameserver /app/gameserver
COPY backend/game_v2/THIRD-PARTY-NOTICES.md /app/THIRD-PARTY-NOTICES.md

RUN mkdir -p /app/data/replays /app/data/db && chown -R app:app /app/data

ARG APP_VERSION=dev
ARG GIT_COMMIT=unknown

ENV APP_VERSION=${APP_VERSION} \
    GIT_COMMIT=${GIT_COMMIT}

USER app

EXPOSE 8712

ENTRYPOINT ["/app/gameserver"]
CMD ["-addr", "0.0.0.0:8712"]

# =============================================================================
# Stage 2: Install Python dependencies
# =============================================================================
FROM ghcr.io/astral-sh/uv:${UV_VERSION} AS uv

FROM python:${PYTHON_VERSION}-alpine${ALPINE_VERSION} AS builder

COPY --from=uv /uv /bin/uv

WORKDIR /app

# Enable bytecode compilation and copy mode for reproducible builds
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never

# Install dependencies first (layer cache — only re-runs when deps change)
COPY backend/lobby/pyproject.toml backend/lobby/uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project

# Trim the venv: strip native extensions (~11MB), remove package metadata (~1.2MB),
# and drop the pydantic v1 compat layer (~1.2MB, incompatible with Python 3.14).
RUN apk add --no-cache binutils \
    && find /app/.venv -name '*.so' -exec strip -s {} \; \
    && apk del binutils \
    && find /app/.venv -type d -name '*.dist-info' -exec rm -rf {} + 2>/dev/null || true \
    && find /app/.venv -path '*/pydantic/v1' -type d -exec rm -rf {} + 2>/dev/null || true

# =============================================================================
# Stage 3: Trim unused modules from the Python base image
# =============================================================================
FROM python:${PYTHON_VERSION}-alpine${ALPINE_VERSION} AS python-slim
ARG PYTHON_MINOR

# Remove stdlib modules unused in a headless web server container.
# The trimmed /usr/local is COPY'd into the runtime stage so deleted files
# never appear in any layer of the final image.
RUN rm -rf /usr/local/lib/python${PYTHON_MINOR}/site-packages/pip* \
           /usr/local/lib/python${PYTHON_MINOR}/ensurepip \
           /usr/local/lib/python${PYTHON_MINOR}/idlelib \
           /usr/local/lib/python${PYTHON_MINOR}/tkinter \
           /usr/local/lib/python${PYTHON_MINOR}/config-*

# =============================================================================
# Stage 4: Minimal runtime image
# =============================================================================
FROM alpine:${ALPINE_VERSION} AS runtime

# Install only the system libraries that CPython's stdlib .so modules link
# against. These are the packages present in python:3.14-alpine but absent in
# bare alpine. The Alpine version is pinned via ARG to match the Python base image.
RUN apk add --no-cache \
    ca-certificates gdbm libbz2 libffi libncursesw libpanelw libuuid \
    ncurses-terminfo-base readline sqlite-libs tzdata xz-libs zstd-libs

# Copy the trimmed Python installation (binaries, shared libs, stdlib, etc.)
# from the python-slim stage. Because rm -rf already ran there, pip/ensurepip/
# idlelib/tkinter/config-* are excluded from the copy.
COPY --from=python-slim /usr/local/ /usr/local/

WORKDIR /app

# Create non-root user
RUN addgroup -g 1000 app && adduser -u 1000 -G app -s /bin/sh -D app

# Copy Python virtual environment (dependencies only)
COPY --from=builder /app/.venv /app/.venv

# Copy backend source code.
COPY backend/lobby/app/ backend/lobby/app/
COPY backend/lobby/scripts/ backend/lobby/scripts/

COPY --from=game-builder /out/gameserver /out/migrate /out/stats-rebuild /out/prune-solo-games /app/
COPY backend/game_v2/THIRD-PARTY-NOTICES.md /app/THIRD-PARTY-NOTICES.md

COPY --from=lobby-builder /app/frontend/lobby/dist /app/frontend/lobby/dist
COPY --from=game-v2-builder /app/frontend/game_v2/dist /app/frontend/game_v2/dist
COPY frontend/lobby/public /app/frontend/lobby/public

# Create directories for runtime data
RUN mkdir -p /app/data/logs /app/data/replays /app/data/db && \
    chown -R app:app /app/data

ARG APP_VERSION=dev
ARG GIT_COMMIT=unknown

ENV PATH="/app/.venv/bin:$PATH" \
    PYTHONPATH="/app/backend/lobby" \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    APP_VERSION=${APP_VERSION} \
    GIT_COMMIT=${GIT_COMMIT}

USER app

EXPOSE 8710 8711
