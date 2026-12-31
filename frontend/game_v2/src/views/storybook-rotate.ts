import { type TemplateResult, html, nothing, render } from "lit-html";

import {
    type DecisionCountdown,
    type LeaveControls,
    RotatePanel,
    type RotatePanelView,
    failureDisplay,
} from "@/entities/client";
import { type SessionState, describePlayerSessionStatus } from "@/entities/session";
import { t } from "@/shared/i18n";

import { STORYBOOK_INDEX } from "./storybook-nav";

const HANDOFF = {
    claimId: "story",
    gameTicket: "story",
    seatVersion: 0,
    wsUrl: "ws://story",
} as const;
const PLAYING: SessionState = {
    gameId: "story",
    gameStarted: true,
    handoff: HANDOFF,
    heldFrom: 0,
    hurriedAt: null,
    status: "playing",
};

const RECONNECTING: SessionState = {
    ...PLAYING,
    attempts: { session: 0, transport: 1 },
    dueAt: 0,
    identity: { kind: "reconnect", lostSeat: true },
    status: "awaiting_retry",
};

const RETRIES_SPENT: SessionState = {
    gameId: "story",
    reason: { gameStarted: true, kind: "retries_exhausted", retry: "transport" },
    status: "ended",
};

/**
 * The rotate panel's stories: a seat waiting on others, one owing the game's start its confirm and one that sent it, one
 * whose decision counts down, one owing a round result's confirm, the edge cases, the question leaving mid-game asks, and an end that stopped the session on the page.
 */
const ROTATE_STORIES = [
    "waiting",
    "start",
    "start_sent",
    "tap_to_play",
    "countdown",
    "result",
    "untimed",
    "expired",
    "reconnecting",
    "leave",
    "ended",
] as const;

type RotateStory = (typeof ROTATE_STORIES)[number];

const DEFAULT_STORY: RotateStory = "waiting";

const ASKS_TO_LEAVE: LeaveControls = { command: { kind: "ask_leave" }, confirming: false };

function storyProps(
    session: SessionState,
    countdown: DecisionCountdown | null,
    leave: LeaveControls = ASKS_TO_LEAVE,
): RotatePanelView {
    return {
        failure: failureDisplay(session),
        gameRuns: true,
        leave,
        offersLandscape: false,
        opening: null,
        owedCountdown: countdown,
        status: describePlayerSessionStatus(session),
        testPlay: false,
    };
}

const STORY_PROPS: Readonly<Record<RotateStory, RotatePanelView>> = {
    countdown: storyProps(PLAYING, {
        clock: { bankSeconds: 17, baseSeconds: 0, inBank: true },
        kind: "running",
        move: "turn",
        secondsLeft: 17,
    }),
    ended: storyProps(RETRIES_SPENT, null),
    expired: storyProps(PLAYING, { kind: "expired", move: "call" }),
    leave: storyProps(PLAYING, null, { ...ASKS_TO_LEAVE, confirming: true }),
    reconnecting: storyProps(RECONNECTING, null),
    result: storyProps(PLAYING, {
        clock: null,
        kind: "running",
        move: "result",
        secondsLeft: 8,
    }),
    start: {
        ...storyProps(PLAYING, { clock: null, kind: "running", move: "start", secondsLeft: 8 }),
        opening: {
            action: {
                command: { intent: { type: "confirm_opening" }, kind: "intent" },
                label: t("common.ok"),
                pressed: null,
                tiles: [],
            },
            secondsLeft: 8,
            waiting: false,
        },
    },
    start_sent: {
        ...storyProps(PLAYING, null),
        opening: { action: null, secondsLeft: 6, waiting: true },
    },
    tap_to_play: { ...storyProps(PLAYING, null), offersLandscape: true },
    untimed: storyProps(PLAYING, { kind: "untimed", move: "turn" }),
    waiting: storyProps(PLAYING, null),
};

function parseStory(search: string): RotateStory {
    const param = new URLSearchParams(search).get("state");
    return ROTATE_STORIES.find((key) => key === param) ?? DEFAULT_STORY;
}

/** Keep the story in the query, beside whatever else the page was opened with. */
function syncStoryParam(story: RotateStory): void {
    const url = new URL(window.location.href);
    if (story === DEFAULT_STORY) {
        url.searchParams.delete("state");
    } else {
        url.searchParams.set("state", story);
    }
    history.replaceState(null, "", url);
}

function rotateStorybookTemplate(
    current: RotateStory,
    show: (story: RotateStory) => void,
): TemplateResult {
    return html`
        <div class="rotate-storybook">
            ${RotatePanel(STORY_PROPS[current], () => {})}
            <nav class="rotate-storybook__stories">
                <a class="board-storybook__btn" href="${STORYBOOK_INDEX}">Back</a>
                ${ROTATE_STORIES.map(
                    (key) => html`<button
                        class="board-storybook__btn ${key === current ? "board-storybook__btn--active" : ""}"
                        @click=${() => show(key)}
                    >${key}</button>`,
                )}
            </nav>
        </div>
    `;
}

/**
 * Mount the rotate panel's storybook: the panel the live game shows in a portrait viewport, always shown here, in the
 * story the page's `?state=` names.
 */
export function mountStorybookRotate(host: HTMLElement): () => void {
    function show(story: RotateStory): void {
        syncStoryParam(story);
        render(rotateStorybookTemplate(story, show), host);
    }

    show(parseStory(window.location.search));
    return () => render(nothing, host);
}
