ARG ALPINE_VERSION=3.25
ARG NODE_VERSION=26.15.0
ARG GO_VERSION

# =============================================================================
# Stage 1: Build frontend assets
# =============================================================================
FROM node:${NODE_VERSION}-alpine AS lobby-builder

WORKDIR /app/frontend/lobby

COPY frontend/lobby/package.json frontend/lobby/package-lock.json frontend/lobby/.npmrc ./
RUN npm ci

COPY frontend/lobby/ ./
COPY frontend/tsconfig.base.json /app/frontend/tsconfig.base.json
COPY frontend/shared/src /app/frontend/shared/src
COPY frontend/shared/build-plugins /app/frontend/shared/build-plugins

ARG APP_VERSION=dev
ARG GIT_COMMIT=unknown
ENV APP_VERSION=${APP_VERSION} GIT_COMMIT=${GIT_COMMIT} NODE_ENV=production

RUN npm run build

FROM node:${NODE_VERSION}-alpine AS game-v2-builder

WORKDIR /app/frontend/game_v2

COPY frontend/game_v2/package.json frontend/game_v2/package-lock.json frontend/game_v2/.npmrc ./
RUN npm ci

COPY frontend/game_v2/ ./
COPY frontend/tsconfig.base.json /app/frontend/tsconfig.base.json
COPY frontend/shared/src /app/frontend/shared/src
COPY frontend/shared/build-plugins /app/frontend/shared/build-plugins

ARG APP_VERSION=dev
ARG GIT_COMMIT=unknown
ENV APP_VERSION=${APP_VERSION} GIT_COMMIT=${GIT_COMMIT} NODE_ENV=production

RUN npm run build

FROM golang:${GO_VERSION}-alpine${ALPINE_VERSION} AS game-builder
ARG GO_VERSION

WORKDIR /src

COPY mise.toml /tmp/mise.toml
RUN grep -qx "go = \"${GO_VERSION}\"" /tmp/mise.toml || { echo "GO_VERSION ${GO_VERSION} is not the Go pinned in mise.toml" >&2; exit 1; }

COPY backend/go.mod backend/go.sum ./
RUN --mount=type=cache,target=/go/pkg/mod go mod download

COPY backend/ ./
RUN --mount=type=cache,target=/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 go build -trimpath -ldflags='-s -w' -o /out/ ./game/cmd/gameserver ./game/cmd/stats-rebuild ./game/cmd/rename-bots \
        ./lobby/cmd/lobby ./lobby/cmd/lobby-admin

FROM alpine:${ALPINE_VERSION} AS game

RUN addgroup -g 1000 app && adduser -u 1000 -G app -s /bin/sh -D app

WORKDIR /app

COPY --from=game-builder /out/gameserver /app/gameserver
COPY backend/THIRD-PARTY-NOTICES.md /app/THIRD-PARTY-NOTICES.md

RUN mkdir -p /app/data/replays /app/data/db && chown -R app:app /app/data

ARG APP_VERSION=dev
ARG GIT_COMMIT=unknown

ENV APP_VERSION=${APP_VERSION} \
    GIT_COMMIT=${GIT_COMMIT}

USER app

EXPOSE 8712

ENTRYPOINT ["/app/gameserver"]
CMD ["-addr", "0.0.0.0:8712"]

FROM alpine:${ALPINE_VERSION} AS runtime

RUN apk add --no-cache ca-certificates tzdata

WORKDIR /app

RUN addgroup -g 1000 app && adduser -u 1000 -G app -s /bin/sh -D app

COPY --from=game-builder /out/gameserver /out/stats-rebuild /out/rename-bots \
    /out/lobby /out/lobby-admin /app/
COPY backend/THIRD-PARTY-NOTICES.md /app/THIRD-PARTY-NOTICES.md

COPY --from=lobby-builder /app/frontend/lobby/dist /app/frontend/lobby/dist
COPY --from=game-v2-builder /app/frontend/game_v2/dist /app/frontend/game_v2/dist
COPY frontend/lobby/public /app/frontend/lobby/public

RUN mkdir -p /app/data/logs /app/data/replays /app/data/db && \
    chown -R app:app /app/data

ARG APP_VERSION=dev
ARG GIT_COMMIT=unknown

ENV APP_VERSION=${APP_VERSION} \
    GIT_COMMIT=${GIT_COMMIT}

USER app

EXPOSE 8710 8711
