import { type TemplateResult, html, nothing, render } from "lit-html";
import { keyed } from "lit-html/directives/keyed.js";

import { type ChatEntry, chatComposerTemplate, chatLogTemplate } from "@/chat";
import { type CurrentGame, currentGamesTemplate } from "@/current-games";
import { FOUR_PLAYER } from "@/game-modes";
import { type Locale, type MessageKey, formatDate, formatZonedDateTime, t } from "@/i18n";
import { linkedText } from "@/linked-text";
import { listLoadingTemplate } from "@/list-loading";
import { tableSummaryTemplate } from "@/table-settings-ui";
import { selectTabByKey } from "@/tablist";
import { TOURNAMENT_TABS, type TournamentTab } from "@/tournament/tabs";
import { type KnownTournament, knownTournament } from "@/tournaments/listed";
import { isUpcoming } from "@/tournaments/start";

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

interface ShownDescription {
    readonly locale: Locale;
    readonly text: string;
}

interface TournamentGames {
    readonly games: readonly CurrentGame[] | null;
    /** The page is connected or still opening, so a started game reaches it. */
    readonly isWaiting: boolean;
    readonly startGames: Part;
}

interface ChatContent {
    readonly canWrite: boolean;
    readonly chatMaxLength: number;
    readonly enabled: boolean;
    readonly entries: readonly ChatEntry[];
    readonly readOnlyNote: string;
    readonly send: (text: string) => boolean;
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

const WIDE_CHAT = "not all and (max-width: 768px)";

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

function announcementBoxTemplate(
    startsAt: Date | null,
    description: ShownDescription | null,
): TemplateResult | typeof nothing {
    if (startsAt === null && description === null) {
        return nothing;
    }
    return html`<section class="tournament-announcement">
        ${
            startsAt === null
                ? nothing
                : html`<time datetime=${startsAt.toISOString()}>${t("tournament.starts_on", { date: formatZonedDateTime(startsAt) })}</time>`
        }
        ${
            description === null
                ? nothing
                : html`<p class="tournament-description" lang=${description.locale}>${linkedText(description.text)}</p>`
        }
    </section>`;
}

function startGamesTemplate(canStart: boolean, open: () => void): TemplateResult {
    return html`<button type="button" class="tournament-start-games" ?disabled=${!canStart} @click=${open}>
        ${t("tournament.owner.start_games")}
    </button>`;
}

function tournamentGamesTemplate({
    games,
    isWaiting,
    startGames,
}: TournamentGames): TemplateResult {
    return currentGamesTemplate(games, "tournament-games-title", {
        emptyHint: t(isWaiting ? "tournament.current.empty_hint" : "current_games.empty_hint"),
        headerAction: startGames,
    });
}

function chatContentTemplate(content: ChatContent): TemplateResult {
    const { canWrite, chatMaxLength, enabled, entries, readOnlyNote, send } = content;
    return html`${chatLogTemplate(entries)}
        <div ?hidden=${!canWrite}>${chatComposerTemplate({ chatMaxLength, enabled, send })}</div>
        ${canWrite ? nothing : html`<p class="tournament-chat-note">${readOnlyNote}</p>`}`;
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

function loadingSideTemplate(isOwner: boolean): TemplateResult {
    const chat = chatFoldTemplate({
        content: chatContentTemplate({
            canWrite: isOwner,
            chatMaxLength: 0,
            enabled: false,
            entries: [],
            readOnlyNote: "\u00a0",
            send: () => false,
        }),
        isOpen: isChatFirstOpen(),
        summary: nothing,
        toggle: () => {},
    });
    return sideTemplate({ chat, isPending: true, online: onlineTemplate(null, "") });
}

function loadingPanel(known: KnownTournament | null): FramePanel {
    const finishedAt = known?.finishedAt ?? null;
    const startsAt = known?.startsAt ?? null;
    const isOwner = known?.isOwn === true;
    const body = pastGamesLoadingTemplate();
    const pastGames = pastGamesTemplate({ body, count: nothing, notice: nothing });
    const currentGames = tournamentGamesTemplate({
        games: null,
        isWaiting: true,
        startGames: isOwner ? startGamesTemplate(false, () => {}) : nothing,
    });
    return {
        announcement:
            startsAt !== null && isUpcoming(startsAt, finishedAt)
                ? announcementBoxTemplate(startsAt, null)
                : nothing,
        content:
            finishedAt === null
                ? panelsTemplate({ currentGames, pastGames, side: loadingSideTemplate(isOwner) })
                : pastGames,
        isShown: true,
        notice: nothing,
    };
}

/**
 * The page while its code and its tournament load, from the templates of the loaded page, so that its elements stay
 * and nothing fades in twice.
 */
function renderTournamentLoading(host: HTMLElement, tournamentId: string): void {
    const known = knownTournament(tournamentId);
    document.title = t("page.title.with_page", {
        page: known?.name ?? t("tournament.fallback_name"),
    });
    const page = frameTemplate({
        header: loadingHeader(known),
        otherPanel: nothing,
        panel: loadingPanel(known),
    });
    render(keyed(tournamentId, page), host);
}

export {
    announcementBoxTemplate,
    chatContentTemplate,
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
    startGamesTemplate,
    summaryTemplate,
    tabsFor,
    tournamentGamesTemplate,
};
export type { FrameHeader, Part };
