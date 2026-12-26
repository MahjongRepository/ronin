export PATH := $(shell mise bin-paths node go golangci-lint 2>/dev/null | tr '\n' ':')$(PATH)
unexport GOROOT GOBIN

FRONTEND_APPS := lobby game_v2

.PHONY: test run-local-server lint check-i18n setup-worktree link-thoughts test-worktrees install-frontend typecheck-frontend format-frontend lint-frontend test-frontend format-go lint-go test-go vuln-go run-all-checks run-games run-tournament generate-fixtures fixtures-check profile profile-compare update-pgo profile-games measure-wall rebuild-stats prune-solo-games maintenance-on maintenance-off maintenance-status run-game-docker stop-game-docker

test: test-go

run-local-server:
	@DOCKER=$(DOCKER) bash ./bin/run-local-server.sh

lint: lint-go check-i18n

check-i18n:
	go -C backend run ./cmd/check-i18n

setup-worktree: link-thoughts install-frontend

link-thoughts:
	@shared="$$(dirname "$$(git rev-parse --path-format=absolute --git-common-dir)")/thoughts" && mkdir -p "$$shared" && \
		{ [ -e thoughts ] || ln -s "$$shared" thoughts; } && \
		{ [ thoughts -ef "$$shared" ] || { echo "thoughts/ here is a separate folder: move its entries by name into $$shared, then rmdir thoughts"; exit 1; }; }

test-worktrees:
	python3 bin/test_worktrees.py

install-frontend:
	for app in $(FRONTEND_APPS); do (cd frontend/$$app && npm ci) || exit 1; done
	cd frontend/game_v2 && npx playwright install chromium webkit

typecheck-frontend:
	for app in $(FRONTEND_APPS); do (cd frontend/$$app && npm run typecheck) || exit 1; done

format-frontend:
	for app in $(FRONTEND_APPS); do (cd frontend/$$app && npm run fmt) || exit 1; done

lint-frontend:
	for app in $(FRONTEND_APPS); do (cd frontend/$$app && npm run lint) || exit 1; done

test-frontend:
	for app in $(FRONTEND_APPS); do (cd frontend/$$app && npm run test) || exit 1; done

format-go:
	cd backend && golangci-lint fmt

lint-go:
	cd backend && go mod tidy -diff && golangci-lint run

test-go:
	cd backend && go test -race -timeout=2m $$(go list ./... | grep -vE '/game/(internal/engine|seam)(/|$$)')
	cd backend && go test -shuffle=on -timeout=2m ./...

vuln-go:
	cd backend && go run golang.org/x/vuln/cmd/govulncheck@v1.10.0 ./...

run-all-checks:
	@bash ./bin/run-all-checks.sh|| true

generate-fixtures:
	cd backend && go run ./game/cmd/fixtures

fixtures-check:
	cd backend && go run ./game/cmd/fixtures -check

profile:
	@BENCH=$(BENCH) bash ./bin/profile-benchmarks.sh

profile-compare:
	@BENCH=$(BENCH) bash ./bin/profile-compare.sh $(BASE)

run-games:
	@TABLES=$(TABLES) MODE=$(MODE) NET=$(NET) DOCKER=$(DOCKER) bash ./bin/run-bots-games.sh $(GAMES)

run-tournament:
	@bash ./bin/run-tournament.sh

update-pgo:
	@bash ./bin/update-pgo.sh $(PGO_PROFILES)

profile-games:
	@PROFILE=1 TABLES=12 MODE= bash ./bin/run-bots-games.sh 48

measure-wall:
	@bin_dir=$$(mktemp -d) && trap 'rm -rf "$$bin_dir"' EXIT && \
		go build -C backend -o "$$bin_dir/measurewall" ./game/cmd/measurewall && \
		cd backend && "$$bin_dir/measurewall" $(MEASURE_ARGS)

rebuild-stats:
	@bin_dir=$$(mktemp -d) && trap 'rm -rf "$$bin_dir"' EXIT && \
		go build -C backend -o "$$bin_dir/stats-rebuild" ./game/cmd/stats-rebuild && \
		. ./bin/worktree-settings.sh && . ./bin/local-settings.sh && "$$bin_dir/stats-rebuild" $(REBUILD_ARGS)

prune-solo-games:
	@bin_dir=$$(mktemp -d) && trap 'rm -rf "$$bin_dir"' EXIT && \
		go build -C backend -o "$$bin_dir/prune-solo-games" ./game/cmd/prune-solo-games && \
		. ./bin/worktree-settings.sh && . ./bin/local-settings.sh && "$$bin_dir/prune-solo-games" $(PRUNE_ARGS)

maintenance-on maintenance-off maintenance-status: maintenance-%:
	@bin_dir=$$(mktemp -d) && trap 'rm -rf "$$bin_dir"' EXIT && \
		go build -C backend -o "$$bin_dir/lobby-admin" ./lobby/cmd/lobby-admin && \
		set -a && { [ ! -f .env.local ] || . ./.env.local; } && set +a && . ./bin/worktree-settings.sh && . ./bin/local-settings.sh && \
		"$$bin_dir/lobby-admin" maintenance $*

GAME_COMPOSE = . ./bin/worktree-settings.sh && set -a && . ./.env.local && set +a && \
	GO_VERSION=$$(sed -n 's/^go = "\(.*\)"$$/\1/p' mise.toml) \
	APP_VERSION=$$(cat VERSION) \
	GIT_COMMIT=$$(git rev-parse --short=7 HEAD) \
	GAME_UID=$$(id -u) GAME_GID=$$(id -g) \
	docker compose -p "$$GAME_PROJECT" -f backend/docker-compose.local.yml

run-game-docker:
	mkdir -p var/game-replays
	$(GAME_COMPOSE) up --build --detach --wait

stop-game-docker:
	$(GAME_COMPOSE) down --rmi local

-include Makefile.local
