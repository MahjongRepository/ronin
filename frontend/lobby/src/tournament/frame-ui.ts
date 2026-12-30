import { type TemplateResult, html, nothing, render } from "lit-html";

import { chatLogTemplate } from "@/chat";
import { type CurrentGame, currentGamesTemplate } from "@/current-games";
import { FOUR_PLAYER } from "@/game-modes";
import { type MessageKey, formatDate, t } from "@/i18n";
import { listLoadingTemplate } from "@/list-loading";
import { tableSummaryTemplate } from "@/table-settings-ui";
import { selectTabByKey } from "@/tablist";
import { TOURNAMENT_TABS, type TournamentTab } from "@/tournament/tabs";
import { type KnownTournament, knownTournament } from "@/tournaments/listed";

type Part = TemplateResult | typeof nothing;

interface TabsAudience {
    readonly isFinished: boolean;
    readonly isOwner: boolean;
}

interface TabBar {
    /** Null while the tournament is unknown, which holds the tabs. */
    readonly select: ((tab: TournamentTab) => void) | null;
    readonly shown: TournamentTab;
    readonly tabs: readonly TournamentTab[];
}

interface FrameHeader {
    readonly name: TemplateResult | string;
    readonly status: Part;
    readonly summary: Part;
    readonly tabs: TabBar;
}

interface FramePanel {
    readonly announcement: Part;
    readonly content: Part;
    readonly isShown: boolean;
    readonly notice: Part;
}

interface Frame {
    readonly header: FrameHeader;
    readonly otherPanel: Part;
    readonly panel: FramePanel;
}

interface ChatFold {
    readonly content: Part;
    readonly isOpen: boolean;
    readonly summary: Part;
    readonly toggle: (isOpen: boolean) => void;
}

interface Side {
    readonly chat: TemplateResult;
    readonly isPending: boolean;
    readonly online: Part;
}

interface PastGames {
    readonly body: Part;
    readonly count: Part;
    readonly notice: Part;
}

interface Panels {
    readonly currentGames: TemplateResult;
    readonly pastGames: TemplateResult;
    readonly side: TemplateResult;
}

const WIDE_CHAT = "(width > 768px)";

const TAB_LABELS: Record<TournamentTab, MessageKey> = {
    results: "tournament.tab.results",
    settings: "tournament.tab.settings",
    stats: "tournament.tab.stats",
    tournament: "tournament.tab.tournament",
};

function isChatFirstOpen(): boolean {
    return window.matchMedia(WIDE_CHAT).matches;
}

function nameLoadingTemplate(): TemplateResult {
    return html`<span class="list-loading-bar tournament-name-loading" aria-hidden="true"></span>`;
}

function connectingTemplate(isConnecting: boolean): TemplateResult {
    return html`<span class="connection-status tournament-connecting ${isConnecting ? "" : "is-idle"}" role="status">
        <span class="connection-status-text">
            <span class="connection-status-label">${isConnecting ? t("tournament.connecting") : nothing}</span>
            <span class="connection-status-sizer" aria-hidden="true">${t("tournament.connecting")}</span>
        </span>
    </span>`;
}

function finishedTemplate(finishedAt: Date): TemplateResult {
    return html`<span class="tournament-finished">
        ${t("tournament.finished_on", { date: formatDate(finishedAt) })}
    </span>`;
}

function tabsFor({ isFinished, isOwner }: TabsAudience): readonly TournamentTab[] {
    return isOwner || !isFinished
        ? TOURNAMENT_TABS
        : TOURNAMENT_TABS.filter((tab) => tab !== "settings");
}

function summaryTemplate(line: TemplateResult): TemplateResult {
    return html`<div class="tournament-summary">${line}</div>`;
}

function tabsTemplate({ select, shown, tabs }: TabBar): Part {
    if (tabs.length === 0) {
        return nothing;
    }
    return html`
        <div class="lobby-tabs" role="tablist" @keydown=${selectTabByKey}>
            ${tabs.map(
                (tab) => html`
                    <button type="button" role="tab" id="tournament-tab-${tab}"
                            aria-controls=${tab !== "tournament" && tab !== shown ? nothing : `tournament-tabpanel-${tab}`}
                            aria-selected=${tab === shown ? "true" : "false"}
                            tabindex=${tab === shown ? "0" : "-1"}
                            ?disabled=${select === null}
                            @click=${() => select?.(tab)}>
                        ${t(TAB_LABELS[tab])}
                    </button>
                `,
            )}
        </div>
    `;
}

function tournamentGamesTemplate(
    games: readonly CurrentGame[] | null,
    startGames: Part,
): TemplateResult {
    return currentGamesTemplate(games, "tournament-games-title", {
        emptyHint: t("tournament.current.empty_hint"),
        headerAction: startGames,
    });
}

function onlineTemplate(count: number | null, names: string): TemplateResult {
    return html`<details class="tournament-fold tournament-online">
        <summary>
            <span class="tournament-fold-title">${t("tournament.online_title")}</span>
            <span class="tournament-fold-count">${count}</span>
            <span class="tournament-fold-peek" aria-hidden="true">${names}</span>
        </summary>
        <p class="tournament-roster">${names}</p>
    </details>`;
}

function chatFoldTemplate({ content, isOpen, summary, toggle }: ChatFold): TemplateResult {
    function onToggle(event: Event): void {
        if (event.currentTarget instanceof HTMLDetailsElement) {
            toggle(event.currentTarget.open);
        }
    }
    return html`<details class="tournament-fold tournament-chat" ?open=${isOpen} @toggle=${onToggle}>
        <summary>
            <span class="tournament-fold-title">${t("tournament.chat_title")}</span>
            ${summary}
        </summary>
        ${content}
    </details>`;
}

function sideTemplate({ chat, isPending, online }: Side): TemplateResult {
    return html`<div class="tournament-side" ?inert=${isPending}>${online} ${chat}</div>`;
}

function pastGamesTemplate({ body, count, notice }: PastGames): TemplateResult {
    return html`<section class="lobby-section tournament-past" aria-labelledby="tournament-past-title">
        <div class="lobby-section-header">
            <h2 id="tournament-past-title">${t("tournament.past.title")}</h2>
            ${count}
        </div>
        ${notice} ${body}
    </section>`;
}

function pastGamesLoadingTemplate(): TemplateResult {
    return listLoadingTemplate("cards", 4);
}

function panelsTemplate({ currentGames, pastGames, side }: Panels): TemplateResult {
    return html`${currentGames} ${side} ${pastGames}`;
}

function headerTemplate({ name, status, summary, tabs }: FrameHeader): TemplateResult {
    return html`
        <section class="lobby-section">
            <div class="lobby-section-header tournament-header">
                <h2 class="tournament-name">${name}</h2>
                ${status}
            </div>
            ${summary} ${tabsTemplate(tabs)}
        </section>
    `;
}

function panelTemplate(
    { announcement, content, isShown, notice }: FramePanel,
    isTabbed: boolean,
): TemplateResult {
    return html`
        <div class="tournament ${isShown ? "" : "inactive"}" id="tournament-tabpanel-tournament" role=${isTabbed ? "tabpanel" : nothing} aria-labelledby=${isTabbed ? "tournament-tab-tournament" : nothing}>
            ${notice} ${announcement} ${content}
        </div>
    `;
}

function frameTemplate({ header, otherPanel, panel }: Frame): TemplateResult {
    return html`<div class="tournament-page">
        ${headerTemplate(header)} ${otherPanel}
        ${panelTemplate(panel, header.tabs.tabs.length > 0)}
    </div>`;
}

function loadingHeader(known: KnownTournament | null): FrameHeader {
    const finishedAt = known?.finishedAt ?? null;
    const isFinished = finishedAt !== null;
    const noTable = tableSummaryTemplate(null, FOUR_PLAYER, null);
    return {
        name: known?.name ?? nameLoadingTemplate(),
        status: isFinished ? finishedTemplate(finishedAt) : connectingTemplate(false),
        summary: isFinished ? nothing : summaryTemplate(noTable),
        tabs: {
            select: null,
            shown: "tournament",
            tabs: tabsFor({ isFinished, isOwner: known?.isOwn === true }),
        },
    };
}

function loadingSideTemplate(): TemplateResult {
    const chat = chatFoldTemplate({
        content: html`${chatLogTemplate([])}
            <p class="tournament-chat-note">\u00a0</p>`,
        isOpen: isChatFirstOpen(),
        summary: nothing,
        toggle: () => {},
    });
    return sideTemplate({ chat, isPending: true, online: onlineTemplate(null, "") });
}

function loadingPanelsTemplate(isFinished: boolean): TemplateResult {
    const body = pastGamesLoadingTemplate();
    const pastGames = pastGamesTemplate({ body, count: nothing, notice: nothing });
    if (isFinished) {
        return pastGames;
    }
    return panelsTemplate({
        currentGames: tournamentGamesTemplate(null, nothing),
        pastGames,
        side: loadingSideTemplate(),
    });
}

/**
 * The page while its code and its tournament load, from the templates of the loaded page, so that its elements stay
 * and nothing fades in twice.
 */
function renderTournamentLoading(host: HTMLElement, tournamentId: string): void {
    const known = knownTournament(tournamentId);
    const page = frameTemplate({
        header: loadingHeader(known),
        otherPanel: nothing,
        panel: {
            announcement: nothing,
            content: loadingPanelsTemplate(known !== null && known.finishedAt !== null),
            isShown: true,
            notice: nothing,
        },
    });
    render(page, host);
}

export {
    chatFoldTemplate,
    connectingTemplate,
    finishedTemplate,
    frameTemplate,
    isChatFirstOpen,
    nameLoadingTemplate,
    onlineTemplate,
    panelsTemplate,
    pastGamesLoadingTemplate,
    pastGamesTemplate,
    renderTournamentLoading,
    sideTemplate,
    summaryTemplate,
    tabsFor,
    tournamentGamesTemplate,
};
export type { FrameHeader, Part };
