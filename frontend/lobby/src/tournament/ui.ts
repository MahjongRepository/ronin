import { LANGUAGE_NAMES } from "@ronin/shared/locale";
import { SettingsGroup, SwitchRow } from "@ronin/shared/settings-rows";
import { type TemplateResult, html, nothing, render } from "lit-html";
import { keyed } from "lit-html/directives/keyed.js";
import { live } from "lit-html/directives/live.js";

import { type ChatEntry, scrollChatToLatest } from "@/chat";
import { FOUR_PLAYER } from "@/game-modes";
import { type GamesListActions, gamesListTemplate, shownGamesText } from "@/history/games-list-ui";
import { type GamesListState } from "@/history/state";
import { LOCALES, type Locale, formatList, pageLocale, t } from "@/i18n";
import { loadFailedTemplate } from "@/list-loading";
import { gameLoaderTemplate } from "@/session";
import {
    tableControlsTemplate,
    tableSettingsTemplate,
    tableSummaryTemplate,
} from "@/table-settings-ui";
import { selectTabByKey } from "@/tablist";
import { announcementTemplate } from "@/tournament/announcement-ui";
import { describeTournamentError } from "@/tournament/errors";
import {
    type FrameHeader,
    type Part,
    chatContentTemplate,
    chatFoldTemplate,
    connectingTemplate,
    finishedTemplate,
    frameTemplate,
    nameLoadingTemplate,
    onlineTemplate,
    panelsTemplate,
    pastGamesLoadingTemplate,
    pastGamesTemplate,
    sideTemplate,
    startGamesTemplate,
    summaryTemplate,
    tabsFor,
    tournamentGamesTemplate,
} from "@/tournament/frame-ui";
import { ownStatsTemplate } from "@/tournament/own-stats-ui";
import { type ResultsActions, resultsTemplate } from "@/tournament/results-ui";
import {
    type OwnerSection,
    PAGE_ERROR,
    type SettingsDrafts,
    type SettingsForm,
    type TournamentConfig,
    type TournamentSettings,
    type TournamentState,
    hasStarted,
    hasUnsaved,
    isConnectionLost,
    isFinished,
    isLive,
} from "@/tournament/state";
import { type TournamentTab } from "@/tournament/tabs";
import { EARLIEST_START, LATEST_START, readStartInput, startInputValue } from "@/tournaments/start";

interface TournamentActions extends GamesListActions, ResultsActions {
    readonly askDelete: () => void;
    readonly askFinish: () => void;
    readonly edit: (change: Partial<SettingsDrafts>) => void;
    readonly refreshOwnStats: () => void;
    readonly refreshPastGames: () => void;
    readonly save: (form: SettingsForm) => void;
    readonly openRound: () => void;
    readonly selectDescriptionLocale: (locale: Locale) => void;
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

const DESCRIPTION_LOCALES: readonly Locale[] = [
    "ru",
    ...LOCALES.filter((locale) => locale !== "ru"),
];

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

function pastGamesBodyTemplate(
    list: GamesListState,
    actions: TournamentActions,
): TemplateResult | typeof nothing {
    const { loadFailed, page } = list;
    if (page === null) {
        return loadFailed ? nothing : pastGamesLoadingTemplate();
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

function pastGamesSection({ actions, state }: TournamentPage): TemplateResult {
    const { loadFailed, page } = state.pastGames;
    return pastGamesTemplate({
        body: pastGamesBodyTemplate(state.pastGames, actions),
        count:
            page === null || page.games.length === 0
                ? nothing
                : html`<small class="lobby-table-count">${shownGamesText(page)}</small>`,
        notice: loadFailed
            ? loadFailedTemplate("tournament.past.load_failed", actions.refreshPastGames)
            : nothing,
    });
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
    const canWrite = config?.isOwner === true || state.settings?.players_can_chat === true;
    const humanLines = state.chatMessages.filter((entry) => entry.kind === "player");
    return chatFoldTemplate({
        content: chatContentTemplate({
            canWrite,
            chatMaxLength: config?.chatMaxLength ?? 0,
            enabled: canWrite && isLive(state),
            entries: state.chatMessages,
            readOnlyNote: t("tournament.error.chat_owner_only"),
            send: actions.sendChat,
        }),
        isOpen: state.chatOpen,
        summary: html`${
            state.chatOpen && config?.isOwner && state.settings?.players_can_chat === false
                ? html`<span class="tournament-chat-mode">${t("tournament.chat.only_you")}</span>`
                : nothing
        }
        ${
            state.chatUnread === 0
                ? nothing
                : html`<span class="tournament-unread">${t("tournament.chat.unread", { count: state.chatUnread })}</span>`
        }
        ${state.chatOpen ? nothing : chatPeekTemplate(humanLines.at(-1))}`,
        toggle: actions.setChatOpen,
    });
}

function sideSection(page: TournamentPage): TemplateResult {
    const { state } = page;
    return sideTemplate({
        chat: chatTemplate(page),
        isPending: !state.joined,
        online: isConnectionLost(state)
            ? nothing
            : onlineTemplate(state.joined ? state.players.length : null, formatList(state.players)),
    });
}

function statusTemplate(state: TournamentState): Part {
    if (state.finishedAt !== null) {
        return finishedTemplate(state.finishedAt);
    }
    if (state.pageError) {
        return nothing;
    }
    return connectingTemplate(state.joined && !isLive(state) && !isConnectionLost(state));
}

function panelsSection(page: TournamentPage): Part {
    const { state } = page;
    if (isFinished(state)) {
        return pastGamesSection(page);
    }
    if (!state.joined && isConnectionLost(state)) {
        return nothing;
    }
    const startGames =
        page.config?.isOwner === true
            ? startGamesTemplate(isLive(state), page.actions.openRound)
            : nothing;
    return panelsTemplate({
        currentGames: tournamentGamesTemplate({
            games: state.joined ? state.games : null,
            isWaiting: !isConnectionLost(state),
            startGames,
        }),
        pastGames: pastGamesSection(page),
        side: sideSection(page),
    });
}

function tabsOf({ config, state }: TournamentPage): readonly TournamentTab[] {
    if (state.pageError !== null) {
        return [];
    }
    return tabsFor({ isFinished: isFinished(state), isOwner: config?.isOwner === true });
}

function shownTab(page: TournamentPage): TournamentTab {
    const { tab } = page.state;
    return tabsOf(page).includes(tab) ? tab : "tournament";
}

function nameTemplate(state: TournamentState): TemplateResult | string {
    if (state.settings !== null) {
        return state.settings.name;
    }
    if (state.pageError === null) {
        return nameLoadingTemplate();
    }
    return t("tournament.fallback_name");
}

function summarySection(page: TournamentPage): TemplateResult {
    const { actions, config, container, state } = page;
    function open(): void {
        actions.selectTab("settings");
        container.querySelector<HTMLElement>("#tournament-tab-settings")?.focus();
    }
    const link =
        config === null || shownTab(page) === "settings"
            ? null
            : { editable: config.isOwner, open };
    return summaryTemplate(tableSummaryTemplate(state.settings?.table ?? null, FOUR_PLAYER, link));
}

function headerOf(page: TournamentPage): FrameHeader {
    const { actions, config, state } = page;
    return {
        name: nameTemplate(state),
        status: statusTemplate(state),
        summary: state.pageError || isFinished(state) ? nothing : summarySection(page),
        tabs: {
            select: config === null ? null : actions.selectTab,
            shown: shownTab(page),
            tabs: tabsOf(page),
        },
    };
}

function failureTemplate(
    state: TournamentState,
    section: OwnerSection,
): TemplateResult | typeof nothing {
    return state.ownerFailure?.section === section
        ? html`<p class="tournament-form-failure" role="alert">${t(state.ownerFailure.message)}</p>`
        : nothing;
}

function savedTemplate(state: TournamentState, form: SettingsForm, text: string): TemplateResult {
    return html`<span class="tournament-form-saved" role="status">${state.savedForm === form ? text : nothing}</span>`;
}

function profileTemplate(
    { actions, state }: TournamentPage,
    config: TournamentConfig,
    settings: TournamentSettings,
): TemplateResult {
    const {
        name,
        players_can_chat: playersCanChat,
        starts_at: startsAt,
    } = { ...settings, ...state.drafts.profile };
    const canSave = hasUnsaved(state, "profile") && !state.ownerBusy;
    function submit(event: SubmitEvent): void {
        event.preventDefault();
        if (canSave) {
            actions.save("profile");
        }
    }
    function editName(event: Event): void {
        if (event.currentTarget instanceof HTMLInputElement) {
            actions.edit({ profile: { name: event.currentTarget.value } });
        }
    }
    function editStart(event: Event): void {
        if (event.currentTarget instanceof HTMLInputElement) {
            actions.edit({ profile: { starts_at: readStartInput(event.currentTarget.value) } });
        }
    }
    return html`
        <form class="tournament-form" data-form="profile" aria-labelledby="tournament-profile-title" @submit=${submit}>
            <h3 id="tournament-profile-title">${t("tournament.settings.title")}</h3>
            <div class="settings table-settings">
                ${SettingsGroup([
                    html`<div class="settings__row tournament-field-row" data-setting="name">
                        <label class="settings__name" for="tournament-name">${t("tournament.settings.name")}</label>
                        <input type="text" id="tournament-name" name="name" .value=${live(name)} required pattern=".*\\S.*" maxlength=${config.nameMaxLength} autocomplete="off" @input=${editName} />
                    </div>`,
                    isFinished(state)
                        ? nothing
                        : html`<div class="settings__row tournament-field-row" data-setting="start">
                              <label class="settings__name" for="tournament-start">${t("tournament.settings.start")}</label>
                              <input type="datetime-local" id="tournament-start" name="start" .value=${live(startInputValue(startsAt))} min=${EARLIEST_START} max=${LATEST_START} aria-describedby="tournament-start-hint" @input=${editStart} />
                              <span class="settings__hint" id="tournament-start-hint">${t("tournament.settings.start_hint")}</span>
                          </div>`,
                    isFinished(state)
                        ? nothing
                        : SwitchRow(
                              {
                                  hint: t("tournament.settings.chat_hint"),
                                  name: t("tournament.settings.chat"),
                                  setting: "chat",
                              },
                              {
                                  on: playersCanChat,
                                  onToggle: () =>
                                      actions.edit({
                                          profile: { players_can_chat: !playersCanChat },
                                      }),
                              },
                          ),
                ])}
            </div>
            <div class="tournament-form-actions">
                ${savedTemplate(state, "profile", t("tournament.settings.saved"))}
                <button type="submit" aria-disabled=${canSave ? "false" : "true"}>${t("tournament.settings.save")}</button>
                ${failureTemplate(state, "profile")}
            </div>
        </form>
    `;
}

function shownDescriptionLocale({ descriptionLocale }: TournamentState): Locale {
    return descriptionLocale ?? pageLocale();
}

function descriptionTabsTemplate({ actions, state }: TournamentPage): TemplateResult {
    return html`
        <div class="lobby-tabs tournament-description-tabs" role="tablist" aria-labelledby="tournament-description-title" @keydown=${selectTabByKey}>
            ${DESCRIPTION_LOCALES.map((locale) => {
                const isSelected = locale === shownDescriptionLocale(state);
                return html`
                    <button type="button" role="tab" id="tournament-description-tab-${locale}" lang=${locale}
                            aria-controls="tournament-description-panel-${locale}"
                            aria-selected=${isSelected ? "true" : "false"}
                            tabindex=${isSelected ? "0" : "-1"}
                            @click=${() => actions.selectDescriptionLocale(locale)}>
                        ${LANGUAGE_NAMES[locale]}
                    </button>
                `;
            })}
        </div>
    `;
}

function descriptionTemplate(
    page: TournamentPage,
    config: TournamentConfig,
    settings: TournamentSettings,
): TemplateResult | typeof nothing {
    const { actions, state } = page;
    if (isFinished(state)) {
        return nothing;
    }
    const texts = { ...settings.description, ...state.drafts.description };
    const canSave = hasUnsaved(state, "description") && !state.ownerBusy;
    function submit(event: SubmitEvent): void {
        event.preventDefault();
        if (canSave) {
            actions.save("description");
        }
    }
    function edit(locale: Locale, event: Event): void {
        if (event.currentTarget instanceof HTMLTextAreaElement) {
            actions.edit({ description: { [locale]: event.currentTarget.value } });
        }
    }
    return html`
        <form class="tournament-form" data-form="description" aria-labelledby="tournament-description-title" @submit=${submit}>
            <h3 id="tournament-description-title">${t("tournament.settings.description")}</h3>
            <p class="tournament-form-note">
                ${t("tournament.settings.description_hint")}
                ${hasStarted(state) ? html`<strong>${t("tournament.settings.description_unshown")}</strong>` : nothing}
            </p>
            <div class="settings">
                ${SettingsGroup([
                    descriptionTabsTemplate(page),
                    ...DESCRIPTION_LOCALES.map(
                        (locale) => html`
                            <div class="tournament-description-panel" id="tournament-description-panel-${locale}" role="tabpanel" aria-labelledby="tournament-description-tab-${locale}" ?hidden=${locale !== shownDescriptionLocale(state)}>
                                <textarea id="tournament-description-${locale}" lang=${locale} rows="3" maxlength=${config.descriptionMaxLength} aria-labelledby="tournament-description-title tournament-description-tab-${locale}" .value=${live(texts[locale])} @input=${(event: Event) => edit(locale, event)}></textarea>
                            </div>
                        `,
                    ),
                ])}
            </div>
            <div class="tournament-form-actions">
                ${savedTemplate(state, "description", t("tournament.settings.saved"))}
                <button type="submit" aria-disabled=${canSave ? "false" : "true"}>${t("tournament.settings.save_description")}</button>
                ${failureTemplate(state, "description")}
            </div>
        </form>
    `;
}

function tableTemplate(
    { actions, state }: TournamentPage,
    settings: TournamentSettings,
): TemplateResult | typeof nothing {
    if (isFinished(state)) {
        return nothing;
    }
    const isChanged = hasUnsaved(state, "table") && !state.ownerBusy;
    return html`
        <section class="tournament-form" data-form="table" aria-labelledby="tournament-table-title">
            <h3 id="tournament-table-title">${t("table_settings.title")}</h3>
            ${tableControlsTemplate(
                { ...settings.table, ...state.drafts.table },
                {
                    change: (table) => actions.edit({ table }),
                    enabled: true,
                    mode: FOUR_PLAYER,
                    presets: { saved: state.savedTable, saving: null },
                },
            )}
            <div class="tournament-form-actions">
                ${savedTemplate(state, "table", t("tournament.settings.saved_table"))}
                <button type="button" class="tournament-save-table" aria-disabled=${isChanged ? "false" : "true"}
                        @click=${isChanged ? () => actions.save("table") : nothing}>${t("tournament.settings.save_table")}</button>
                ${failureTemplate(state, "table")}
            </div>
        </section>
    `;
}

interface EndingRow {
    readonly ask: () => void;
    readonly button: string;
    readonly hint: string;
    readonly name: string;
    readonly setting: string;
}

function endingRowTemplate(state: TournamentState, row: EndingRow): TemplateResult {
    return html`<div class="settings__row tournament-ending-row" data-setting=${row.setting}>
        <span class="settings__name">${row.name}</span>
        <span class="settings__hint">${row.hint}</span>
        <button type="button" class="secondary tournament-ending-button" ?disabled=${state.ownerBusy} @click=${row.ask}>${row.button}</button>
    </div>`;
}

function endingTemplate({ actions, state }: TournamentPage): TemplateResult {
    return html`
        <section class="tournament-form" data-form="ending" aria-labelledby="tournament-ending-title">
            <h3 id="tournament-ending-title">
                ${isFinished(state) ? t("tournament.owner.delete.confirm") : t("tournament.settings.ending")}
            </h3>
            <div class="settings">
                ${SettingsGroup([
                    isFinished(state)
                        ? nothing
                        : endingRowTemplate(state, {
                              ask: actions.askFinish,
                              button: t("tournament.owner.finish.answer"),
                              hint: t("tournament.owner.finish.hint"),
                              name: t("tournament.owner.finish.confirm"),
                              setting: "finish",
                          }),
                    endingRowTemplate(state, {
                        ask: actions.askDelete,
                        button: t("tournament.owner.delete.answer"),
                        hint: t("tournament.owner.delete.hint"),
                        name: t("tournament.owner.delete.confirm"),
                        setting: "delete",
                    }),
                ])}
            </div>
            ${failureTemplate(state, "ending")}
        </section>
    `;
}

function sharedTableTemplate(settings: TournamentSettings): TemplateResult {
    return html`
        <section class="tournament-form" data-form="table" aria-labelledby="tournament-table-title">
            <h3 id="tournament-table-title">${t("table_settings.title")}</h3>
            ${tableSettingsTemplate(settings.table, FOUR_PLAYER)}
        </section>
    `;
}

function settingsTemplate(
    page: TournamentPage,
    config: TournamentConfig,
    settings: TournamentSettings,
): TemplateResult {
    return html`
        <section class="lobby-section tournament-settings" id="tournament-tabpanel-settings" role="tabpanel" aria-labelledby="tournament-tab-settings">
            ${noticeTemplate(page.state)}
            ${
                config.isOwner
                    ? html`
                          ${profileTemplate(page, config, settings)}
                          ${descriptionTemplate(page, config, settings)}
                          ${tableTemplate(page, settings)}
                          ${endingTemplate(page)}
                      `
                    : sharedTableTemplate(settings)
            }
        </section>
    `;
}

function resultsPanelTemplate({ actions, state }: TournamentPage): TemplateResult {
    return html`
        <section class="lobby-section tournament-results" id="tournament-tabpanel-results" role="tabpanel" aria-labelledby="tournament-tab-results">
            ${noticeTemplate(state)}
            ${resultsTemplate(state.results, actions)}
        </section>
    `;
}

function statsPanelTemplate({ actions, state }: TournamentPage): TemplateResult {
    return html`
        <section class="lobby-section tournament-stats" id="tournament-tabpanel-stats" role="tabpanel" aria-labelledby="tournament-tab-stats">
            ${noticeTemplate(state)}
            ${ownStatsTemplate(state.ownStats, actions.refreshOwnStats)}
        </section>
    `;
}

function otherPanelTemplate(page: TournamentPage): Part {
    const { config, state } = page;
    const tab = shownTab(page);
    if (tab === "results") {
        return resultsPanelTemplate(page);
    }
    if (tab === "stats") {
        return statsPanelTemplate(page);
    }
    return tab === "settings" && config !== null && state.settings !== null
        ? settingsTemplate(page, config, state.settings)
        : nothing;
}

function pageTemplate(page: TournamentPage): TemplateResult {
    const { state } = page;
    if (state.handedOff) {
        return gameLoaderTemplate(state.reopenGame);
    }
    const otherPanel = otherPanelTemplate(page);
    return frameTemplate({
        header: headerOf(page),
        otherPanel,
        panel: {
            announcement: state.pageError ? nothing : announcementTemplate(state),
            content: state.pageError ? nothing : panelsSection(page),
            isShown: otherPanel === nothing,
            notice: noticeTemplate(state),
        },
    });
}

function renderTournament(page: TournamentPage): void {
    const { container, state } = page;
    document.title = t("page.title.with_page", {
        page: state.settings?.name ?? t("tournament.fallback_name"),
    });
    render(keyed(page.tournamentId, pageTemplate(page)), container);
    scrollChatToLatest(container, state.chatMessages.length);
}

export { renderTournament };
export type { TournamentActions, TournamentPage };
