import { type TemplateResult, html } from "lit-html";

import { motionSettingStore } from "@/entities/client";
import {
    type BoardNotice,
    NoticeSheet,
    type PanelAction,
    type PlayerState,
    RoundEndDisplay,
    type RoundEndDisplayState,
    type RoundEndTable,
    TablePanelDisplay,
    type TableState,
    createInitialPlayerState,
    createInitialTableState,
    roundEndDisplay,
    tablePanel,
} from "@/entities/table";
import { FOUR_PLAYER } from "@/shared/game-mode";

import { sanmaEndTable, sanmaResultTable } from "./storybook-board-sanma";
import {
    type BoardStoryHandlers,
    type BoardStoryState,
    isSanmaStory,
} from "./storybook-board-story";
import { storyAchievements } from "./storybook-board-unlocks";
import { STORYBOOK_INDEX } from "./storybook-nav";
import { realisticDoubleRon, withMaxIndicators } from "./storybook-result-mocks";
import { resultStoryTable } from "./storybook-results";

/** The story's long notice, kept in the page's `?notice=long`: a message the client could not read, worded as the live board words it. */
const LONG_NOTICE_TEXT =
    "The game server sent a message this page could not read. The table may be wrong until it is updated. Play goes on.";

const END_PLAYERS: readonly PlayerState[] = [
    createInitialPlayerState({ isAiPlayer: false, name: "You", score: 39_500, seat: 0 }),
    createInitialPlayerState({ isAiPlayer: true, name: "Bot South", score: 12_000, seat: 1 }),
    createInitialPlayerState({ isAiPlayer: true, name: "Bot West", score: 29_100, seat: 2 }),
    createInitialPlayerState({ isAiPlayer: true, name: "Bot North", score: 19_400, seat: 3 }),
];

/** A short East-only game's end, ranked as the server ranks it with uma and oka, a riichi stick left to the winner. */
const END_TABLE: TableState = {
    ...createInitialTableState(),
    dealerSeat: 3,
    gameEndResult: {
        standings: [
            { finalScore: 49.5, place: 1, score: 39_500, seat: 0 },
            { finalScore: 9.1, place: 2, score: 29_100, seat: 2 },
            { finalScore: -20.6, place: 3, score: 19_400, seat: 3 },
            { finalScore: -38, place: 4, score: 12_000, seat: 1 },
        ],
        winnerSeat: 0,
    },
    phase: "game_ended",
    players: END_PLAYERS,
};

/** A game under rules that split ties, two seats sharing first place and its uma. */
const END_TABLE_TIED: TableState = {
    ...END_TABLE,
    gameEndResult: {
        standings: [
            { finalScore: 20, place: 1, score: 40_000, seat: 0 },
            { finalScore: 20, place: 1, score: 40_000, seat: 2 },
            { finalScore: -11, place: 3, score: 24_000, seat: 3 },
            { finalScore: -29, place: 4, score: 16_000, seat: 1 },
        ],
        winnerSeat: 0,
    },
};

function gameEndActions(): readonly PanelAction[] {
    return [
        { href: STORYBOOK_INDEX, kind: "link", label: "Replay" },
        { href: STORYBOOK_INDEX, kind: "link", label: "OK", primary: true },
    ];
}

/**
 * A mock of the live game's result controls, in their markup: the next winner's name through a double ron's early
 * pages, then OK with a fixed countdown, and once OK is pressed the seat waiting for the others.
 */
function StoryResultControls(
    display: RoundEndDisplayState,
    confirmed: boolean,
    handlers: BoardStoryHandlers,
): TemplateResult {
    const next =
        display.page < display.pageCount - 1 ? display.pageNames[display.page + 1] : undefined;
    const waiting = confirmed && next === undefined;
    const time = html`<span class="round-end-result__countdown"
        ><span class="round-end-result__seconds">13</span>s left</span
    >`;
    const label =
        next === undefined
            ? "OK"
            : html`<span class="round-end-result__page-name">${next}</span><span aria-hidden="true">&rsaquo;</span>`;
    return html`<span class="round-end-result__controls">
        <button
            type="button"
            class=${waiting ? "round-end-result__confirm round-end-result__ghost" : "round-end-result__confirm"}
            aria-hidden=${waiting ? "true" : "false"}
            ?disabled=${waiting}
            @click=${() => (next === undefined ? handlers.confirmResult() : handlers.showPage(display.page + 1))}
        >
            <span class="round-end-result__confirm-label">${label}</span>${time}
        </button>
        <span
            class=${waiting ? "round-end-result__wait" : "round-end-result__wait round-end-result__ghost"}
            aria-hidden=${waiting ? "false" : "true"}
        >
            <span class="round-end-result__waiting">Waiting for others</span>${time}
        </span>
    </span>`;
}

function endTable({ endTied, story }: BoardStoryState): TableState {
    if (isSanmaStory(story)) {
        return sanmaEndTable(story);
    }
    return endTied ? END_TABLE_TIED : END_TABLE;
}

export function buildOverlay(
    story: BoardStoryState,
    handlers: BoardStoryHandlers,
): TemplateResult | undefined {
    const { overlay } = story;
    if (overlay === "round_end") {
        const display = roundEndDisplay(storyResultTable(story), {
            bottomSeat: story.viewerSeat,
            page: story.page,
            viewer: null,
        });
        return RoundEndDisplay({
            animationsOn: motionSettingStore().load().animations,
            controls: StoryResultControls(display, story.resultConfirmed, handlers),
            display,
            onPage: handlers.showPage,
            staged: story.resultHeld,
        });
    }
    if (overlay !== "game_end") {
        return undefined;
    }
    const panel = tablePanel(endTable(story), {
        bottomSeat: 0,
        overGameEnd: false,
        page: 0,
        resultPresentation: "settled",
        viewerFuriten: false,
        viewerSeat: 0,
    });
    return panel === null
        ? undefined
        : TablePanelDisplay(panel, {
              endActions: gameEndActions(),
              endGains: {
                  rank: null,
                  unlocks: {
                      allHref: STORYBOOK_INDEX,
                      unlocked: storyAchievements(story.unlocked),
                  },
              },
          });
}

/**
 * A result story's table: its fixture's round end at East 1 with no honba, but the double ron's hand-written South 2
 * whose scores read like a real game's; `maxIndicators` shows the most indicators a hand can.
 */
export function storyResultTable({
    maxIndicators,
    result,
    story,
}: Pick<BoardStoryState, "maxIndicators" | "result" | "story">): RoundEndTable {
    if (isSanmaStory(story)) {
        return sanmaResultTable(story);
    }
    const table =
        result === "double_ron"
            ? realisticDoubleRon()
            : {
                  ...resultStoryTable(result),
                  firstDealerSeat: 0,
                  honbaSticks: 0,
                  inStep: true,
                  mode: FOUR_PLAYER,
                  roundInWind: 1,
                  roundWind: 0,
                  ruleChanges: {},
              };
    return maxIndicators ? { ...table, result: withMaxIndicators(table.result) } : table;
}

/** The story's notices: its long notice, which opens whole in its sheet; none without `?notice=long`. */
export function storyNotices(
    story: BoardStoryState,
    handlers: BoardStoryHandlers,
): BoardNotice[] | undefined {
    if (!story.notice) {
        return undefined;
    }
    return [
        {
            id: "long",
            onShowAll: () => handlers.openNotice(true),
            text: LONG_NOTICE_TEXT,
            tone: "error",
        },
    ];
}

/** The long notice opened whole over the board, which the board's caller makes inert beneath it. */
export function noticeSheetOverlay(
    notices: readonly BoardNotice[] | undefined,
    handlers: BoardStoryHandlers,
): TemplateResult | undefined {
    const [notice] = notices ?? [];
    if (notice?.id === undefined) {
        return undefined;
    }
    return NoticeSheet({
        note: html`<p class="notice-sheet__note">Play goes on beneath this sheet.</p>`,
        notices: [notice],
        onClose: () => handlers.openNotice(false),
        openerId: notice.id,
    });
}
