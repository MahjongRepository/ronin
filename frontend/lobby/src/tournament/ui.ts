import { type TemplateResult, html, nothing, render } from "lit-html";

import { type ChatEntry, chatComposerTemplate, chatLogTemplate, scrollChatToLatest } from "@/chat";
import { currentGamesTemplate } from "@/current-games";
import { FOUR_PLAYER } from "@/game-modes";
import { type GamesListActions, gamesListTemplate, shownGamesText } from "@/history/games-list-ui";
import { type GamesListState } from "@/history/state";
import { type MessageKey, formatDate, formatList, t } from "@/i18n";
import { listLoadingTemplate } from "@/list-loading";
import { type TableSettings } from "@/table-settings";
import {
    tableControlsTemplate,
    tableSettingsTemplate,
    tableSummaryTemplate,
} from "@/table-settings-ui";
import { selectTabByKey } from "@/tablist";
import { describeTournamentError } from "@/tournament/errors";
import {
    PAGE_ERROR,
    TOURNAMENT_TABS,
    type TournamentConfig,
    type TournamentState,
    type TournamentTab,
    isConnectionLost,
    isFinished,
    isLive,
} from "@/tournament/state";

interface TournamentActions extends GamesListActions {
    readonly changeTable: (change: Partial<TableSettings>) => void;
    readonly deleteTournament: () => void;
    readonly finishTournament: () => void;
    readonly refreshPastGames: () => void;
    readonly renameTournament: (name: string) => void;
    readonly selectTab: (tab: TournamentTab) => void;
    readonly sendChat: (text: string) => boolean;
    readonly setChatOpen: (open: boolean) => void;
}

interface TournamentPage {
    readonly actions: TournamentActions;
    readonly config: TournamentConfig | null;
    readonly container: HTMLElement;
    readonly state: TournamentState;
    readonly tournamentId: string;
}

interface RecoveryLink {
    href: string;
    label: string;
}

const RELOADABLE_PAGE_ERRORS: ReadonlySet<string> = new Set([
    PAGE_ERROR.GAME_START_INVALID,
    PAGE_ERROR.PAGE_SETUP_FAILED,
]);

function backToLobbyLink(): RecoveryLink {
    return { href: "/", label: t("common.back_to_lobby") };
}

function reloadLink(): RecoveryLink {
    return { href: window.location.pathname, label: t("common.reload") };
}

function alertTemplate(
    tone: "error" | "warning",
    text: string,
    links: readonly RecoveryLink[],
): TemplateResult {
    return html`
        <div class="lobby-alert ${tone === "warning" ? "warning" : ""}" role="alert">
            <p>${text}</p>
            <p class="lobby-alert-actions">
                ${links.map((link) => html`<a href=${link.href}>${link.label}</a>`)}
            </p>
        </div>
    `;
}

function noticeTemplate(state: TournamentState): TemplateResult | typeof nothing {
    if (state.pageError) {
        const links = RELOADABLE_PAGE_ERRORS.has(state.pageError)
            ? [reloadLink(), backToLobbyLink()]
            : [backToLobbyLink()];
        return alertTemplate("error", describeTournamentError(state.pageError), links);
    }
    if (isConnectionLost(state)) {
        return alertTemplate("warning", t("tournament.connection_lost"), [
            reloadLink(),
            backToLobbyLink(),
        ]);
    }
    return nothing;
}

function startGameTemplate(config: TournamentConfig | null): TemplateResult | typeof nothing {
    if (!config?.isOwner) {
        return nothing;
    }
    return html`<button type="button" class="tournament-start-game" disabled>
        ${t("tournament.owner.start_game")}
    </button>`;
}

function pastGamesFailedTemplate(retry: () => void): TemplateResult {
    return html`<div class="lobby-empty lobby-empty--boxed" role="alert">
        <p class="lobby-empty-title">${t("tournament.past.load_failed")}</p>
        <p class="lobby-empty-hint">
            <button type="button" class="lobby-empty-retry" @click=${retry}>
                ${t("current_games.retry")}
            </button>
        </p>
    </div>`;
}

function pastGamesBodyTemplate(
    list: GamesListState,
    actions: TournamentActions,
): TemplateResult | typeof nothing {
    const { loadFailed, page } = list;
    if (page === null) {
        return loadFailed ? nothing : listLoadingTemplate("cards", 4);
    }
    if (page.games.length === 0) {
        if (loadFailed) {
            return nothing;
        }
        return html`<div class="lobby-empty lobby-empty--boxed">
            <p class="lobby-empty-title">${t("tournament.past.empty")}</p>
        </div>`;
    }
    return gamesListTemplate(list, page, actions);
}

function pastGamesTemplate({ actions, state }: TournamentPage): TemplateResult {
    const { loadFailed, page } = state.pastGames;
    return html`<section class="lobby-section tournament-past" aria-labelledby="tournament-past-title">
        <div class="lobby-section-header">
            <h2 id="tournament-past-title">${t("tournament.past.title")}</h2>
            ${
                page === null || page.games.length === 0
                    ? nothing
                    : html`<small class="lobby-table-count">${shownGamesText(page)}</small>`
            }
        </div>
        ${loadFailed ? pastGamesFailedTemplate(actions.refreshPastGames) : nothing}
        ${pastGamesBodyTemplate(state.pastGames, actions)}
    </section>`;
}

function onlineTemplate(state: TournamentState): TemplateResult {
    const names = formatList(state.players);
    return html`<details class="tournament-fold tournament-online">
        <summary>
            <span class="tournament-fold-title">${t("tournament.online_title")}</span>
            <span class="tournament-fold-count">${state.players.length}</span>
            <span class="tournament-fold-peek" aria-hidden="true">${names}</span>
        </summary>
        <p class="tournament-roster">${names}</p>
    </details>`;
}

function chatPeekTemplate(
    entry: Extract<ChatEntry, { kind: "player" }> | undefined,
): TemplateResult | typeof nothing {
    if (entry === undefined) {
        return nothing;
    }
    return html`<span class="tournament-fold-peek"
        ><b>${entry.sender}</b> ${entry.text}</span
    >`;
}

function chatTemplate(page: TournamentPage): TemplateResult {
    const { actions, config, state } = page;
    function toggle(event: Event): void {
        if (event.currentTarget instanceof HTMLDetailsElement) {
            actions.setChatOpen(event.currentTarget.open);
        }
    }
    const humanLines = state.chatMessages.filter((entry) => entry.kind === "player");
    return html`<details class="tournament-fold tournament-chat" ?open=${state.chatOpen} @toggle=${toggle}>
        <summary>
            <span class="tournament-fold-title">${t("tournament.chat_title")}</span>
            ${
                state.chatUnread === 0
                    ? nothing
                    : html`<span class="tournament-unread">${t("tournament.chat.unread", { count: state.chatUnread })}</span>`
            }
            ${state.chatOpen ? nothing : chatPeekTemplate(humanLines.at(-1))}
        </summary>
        ${chatLogTemplate(state.chatMessages)}
        ${chatComposerTemplate({ chatMaxLength: config?.chatMaxLength ?? 0, enabled: isLive(state), send: actions.sendChat })}
    </details>`;
}

function sideTemplate(page: TournamentPage): TemplateResult {
    return html`<div class="tournament-side">
        ${isConnectionLost(page.state) ? nothing : onlineTemplate(page.state)}
        ${chatTemplate(page)}
    </div>`;
}

function finishedTemplate(finishedAt: Date): TemplateResult {
    return html`<span class="tournament-finished">
        ${t("tournament.finished_on", { date: formatDate(finishedAt) })}
    </span>`;
}

function connectingTemplate(state: TournamentState): TemplateResult | typeof nothing {
    if (state.finishedAt !== null) {
        return finishedTemplate(state.finishedAt);
    }
    if (state.pageError) {
        return nothing;
    }
    const connecting = !isLive(state) && !isConnectionLost(state);
    return html`<span class="connection-status tournament-connecting ${connecting ? "" : "is-idle"}" role="status">
        <span class="connection-status-text">
            <span class="connection-status-label">${connecting ? t("tournament.connecting") : nothing}</span>
            <span class="connection-status-sizer" aria-hidden="true">${t("tournament.connecting")}</span>
        </span>
    </span>`;
}

function panelsTemplate(page: TournamentPage): TemplateResult | typeof nothing {
    const { config, state } = page;
    if (isFinished(state)) {
        return pastGamesTemplate(page);
    }
    if (!state.joined && isConnectionLost(state)) {
        return nothing;
    }
    return html`
        ${currentGamesTemplate(
            state.joined ? state.games : null,
            "tournament-games-title",
            null,
            startGameTemplate(config),
        )}
        ${state.joined ? sideTemplate(page) : nothing}
        ${pastGamesTemplate(page)}
    `;
}

const TAB_LABELS: Record<TournamentTab, MessageKey> = {
    settings: "tournament.tab.settings",
    tournament: "tournament.tab.tournament",
};

function tabsTemplate(page: TournamentPage): TemplateResult | typeof nothing {
    const { actions, config, state } = page;
    if (config === null || !config.isOwner || state.pageError) {
        return nothing;
    }
    return html`
        <div class="lobby-tabs" role="tablist" @keydown=${selectTabByKey}>
            ${TOURNAMENT_TABS.map(
                (tab) => html`
                    <button type="button" role="tab" id="tournament-tab-${tab}"
                            aria-controls=${tab === "settings" && tab !== state.tab ? nothing : `tournament-tabpanel-${tab}`}
                            aria-selected=${tab === state.tab ? "true" : "false"}
                            tabindex=${tab === state.tab ? "0" : "-1"}
                            @click=${() => actions.selectTab(tab)}>
                        ${t(TAB_LABELS[tab])}
                    </button>
                `,
            )}
        </div>
    `;
}

function isEntering(state: TournamentState): boolean {
    return (
        !state.joined && !isFinished(state) && state.pageError === null && !isConnectionLost(state)
    );
}

function nameTemplate(state: TournamentState): TemplateResult | string {
    if (state.name !== null) {
        return state.name;
    }
    if (state.pageError === null) {
        return html`<span class="list-loading-bar tournament-name-loading" aria-hidden="true"></span>`;
    }
    return t("tournament.fallback_name");
}

function headerTemplate(page: TournamentPage): TemplateResult {
    const { state } = page;
    return html`
        <section class="lobby-section">
            <div class="lobby-section-header tournament-header">
                <h2 class="tournament-name">${nameTemplate(state)}</h2>
                ${connectingTemplate(state)}
            </div>
            ${
                state.pageError || isFinished(state)
                    ? nothing
                    : html`<div class="tournament-summary">${tableSummaryTemplate(state.table, FOUR_PLAYER, null)}</div>`
            }
            ${tabsTemplate(page)}
        </section>
    `;
}

function renameFormTemplate(page: TournamentPage, config: TournamentConfig): TemplateResult {
    const { actions, state } = page;
    function submitRename(event: SubmitEvent): void {
        event.preventDefault();
        const form = event.currentTarget;
        const input = form instanceof HTMLFormElement ? form.elements.namedItem("name") : null;
        if (input instanceof HTMLInputElement) {
            actions.renameTournament(input.value);
        }
    }
    return html`
        <label for="tournament-rename-name">${t("tournaments.name_label")}</label>
        <form class="lobby-tournament-form" @submit=${submitRename}>
            <input type="text" id="tournament-rename-name" name="name" .value=${state.name ?? config.name} required maxlength=${config.nameMaxLength} autocomplete="off" />
            <button type="submit" ?disabled=${state.ownerBusy}>${t("tournament.owner.rename")}</button>
        </form>
    `;
}

function tableTemplate({ actions, state }: TournamentPage): TemplateResult | typeof nothing {
    if (isFinished(state)) {
        return nothing;
    }
    return html`
        <section class="tournament-table" aria-labelledby="tournament-table-title">
            <h3 id="tournament-table-title">${t("table_settings.title")}</h3>
            ${
                state.table === null
                    ? tableSettingsTemplate(null)
                    : tableControlsTemplate(state.table, {
                          change: actions.changeTable,
                          enabled: isLive(state),
                          presets: null,
                      })
            }
        </section>
    `;
}

function deleteTemplate(page: TournamentPage): TemplateResult {
    const { actions, state } = page;
    function submitDelete(event: SubmitEvent): void {
        event.preventDefault();
        actions.deleteTournament();
    }
    return html`
        <details class="tournament-delete">
            <summary>${t("tournament.owner.delete.open")}</summary>
            <form @submit=${submitDelete}>
                <p>${t("tournament.owner.delete.warning")}</p>
                <button type="submit" ?disabled=${state.ownerBusy}>${t("tournament.owner.delete.confirm")}</button>
            </form>
        </details>
    `;
}

function finishTemplate(page: TournamentPage): TemplateResult | typeof nothing {
    const { actions, state } = page;
    if (isFinished(state)) {
        return nothing;
    }
    function submitFinish(event: SubmitEvent): void {
        event.preventDefault();
        actions.finishTournament();
    }
    return html`
        <details class="tournament-finish">
            <summary>${t("tournament.owner.finish.open")}</summary>
            <form @submit=${submitFinish}>
                <p>${t("tournament.owner.finish.warning")}</p>
                <button type="submit" ?disabled=${state.ownerBusy}>${t("tournament.owner.finish.confirm")}</button>
            </form>
        </details>
    `;
}

function settingsTemplate(page: TournamentPage, config: TournamentConfig): TemplateResult {
    const { state } = page;
    return html`
        <section class="lobby-section tournament-settings" id="tournament-tabpanel-settings" role="tabpanel" aria-labelledby="tournament-tab-settings">
            ${
                state.ownerError === null
                    ? nothing
                    : html`<div class="lobby-alert" role="alert"><p>${t(state.ownerError)}</p></div>`
            }
            ${noticeTemplate(state)}
            ${renameFormTemplate(page, config)} ${tableTemplate(page)} ${finishTemplate(page)} ${deleteTemplate(page)}
        </section>
    `;
}

function tournamentPanelTemplate(page: TournamentPage, shown: boolean): TemplateResult {
    const { state } = page;
    return html`
        <div class="tournament ${shown ? "" : "inactive"}" id="tournament-tabpanel-tournament" role=${page.config?.isOwner ? "tabpanel" : nothing} aria-labelledby=${page.config?.isOwner ? "tournament-tab-tournament" : nothing}>
            ${noticeTemplate(state)}
            ${state.pageError ? nothing : panelsTemplate(page)}
        </div>
    `;
}

function bodyTemplate(page: TournamentPage): TemplateResult {
    const { config, state } = page;
    const settings =
        state.tab === "settings" && config?.isOwner && !state.pageError
            ? settingsTemplate(page, config)
            : null;
    return html`${settings} ${tournamentPanelTemplate(page, settings === null)}`;
}

function renderTournament(page: TournamentPage): void {
    const { container, state } = page;
    document.title = t("page.title.with_page", {
        page: state.name ?? t("tournament.fallback_name"),
    });
    render(
        html`<div class="tournament-page ${isEntering(state) ? "tournament-page--entering" : ""}">
            ${headerTemplate(page)}
            ${bodyTemplate(page)}
        </div>`,
        container,
    );
    scrollChatToLatest(container, state.chatMessages.length);
}

export { renderTournament };
export type { TournamentActions, TournamentPage };
