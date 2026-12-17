import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
    animations,
    bottomOnly,
    discardDraw,
    draw,
    drawn,
    getAnimationFrames,
    hiddenTiles,
    host,
    opponentDrew,
    setUpBoardMotion,
    show,
    table,
    targetOf,
    tearDownBoardMotion,
} from "#tests/fixtures/board-motion";
import { BOARD_MOTION } from "@/entities/table/lib/board-motion";
import { type BoardMotionCue } from "@/entities/table/model/board-types";
import { type TableState } from "@/entities/table/model/types";

beforeEach(setUpBoardMotion);

afterEach(tearDownBoardMotion);

const SENT_WAIT = 5;
const TEDASHI_TILE = 5;
const RESET: BoardMotionCue = { mode: "reset", sequence: 0 };
const ANSWERED: BoardMotionCue = { mode: "step", sequence: 1 };
const PREVIEWED = { preview: { id: SENT_WAIT, outcome: "none" } } as const;
const ADOPTED = { preview: { id: null, outcome: "adopted" } } as const;
const REPLACED = { preview: { id: null, outcome: "replaced" } } as const;
const CLOSE_RELEASE_MS = BOARD_MOTION.landing + BOARD_MOTION.returnHold - BOARD_MOTION.leadIn;

function ownTedashi(state: TableState): TableState {
    return {
        ...state,
        lastDiscardSeat: 0,
        players: state.players.map((player) =>
            player.seat === 0
                ? {
                      ...player,
                      discards: [{ isRiichi: false, isTsumogiri: false, tileId: TEDASHI_TILE }],
                      drawnTileId: null,
                      tiles: player.tiles.filter((tileId) => tileId !== TEDASHI_TILE),
                  }
                : player,
        ),
    };
}

function inBottomHand(animation: Animation): boolean {
    const target = targetOf(animation);
    return target instanceof HTMLElement && target.closest("[data-area='bottom-hand']") !== null;
}

function flightAnimation(): Animation | undefined {
    return animations.find((animation) =>
        targetOf(animation)?.classList.contains("board-motion__tile"),
    );
}

async function sendTedashi(): Promise<{
    closes: Animation[];
    flight: Element | null;
    sent: TableState;
}> {
    const sent = ownTedashi(drawn(table(true)));
    await show(drawn(table(true)), RESET);
    await show(sent, RESET, PREVIEWED);
    return {
        closes: animations.filter(inBottomHand),
        flight: host.querySelector(".board-motion__tile"),
        sent,
    };
}

async function landPreviewedTsumogiri(): Promise<TableState> {
    const view = { view: bottomOnly };
    const sent = discardDraw(table(true));
    await show(drawn(table(true)), RESET, view);
    await show(sent, RESET, { ...PREVIEWED, ...view });
    flightAnimation()?.finish();
    return sent;
}

function releaseAt(time: number): void {
    vi.spyOn(document.timeline, "currentTime", "get").mockReturnValue(time);
}

const RELEASED_AT = 9500;

function startsAfter(ms: number): readonly (CSSNumberish | null)[] {
    releaseAt(RELEASED_AT);
    vi.advanceTimersByTime(ms);
    return animations.filter(inBottomHand).map((animation) => animation.startTime);
}

function runningMotion(): Record<string, number> {
    return {
        flyingCopies: host.querySelectorAll(".board-motion__tile").length,
        hiddenTiles: hiddenTiles(),
        running: animations.filter((animation) => animation.playState !== "idle").length,
        timers: vi.getTimerCount(),
    };
}

const NO_MOTION = { flyingCopies: 0, hiddenTiles: 0, running: 0, timers: 0 };

describe("own discard preview", () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        releaseAt(9000);
    });

    it("launches once from the hand when the answer comes after a redraw, before the preview's flush", async () => {
        const dealt = table(true);
        await show(drawn(dealt), RESET);
        draw(discardDraw(dealt), RESET, PREVIEWED);
        draw(discardDraw(dealt), RESET, PREVIEWED);
        await show(discardDraw(dealt), ANSWERED, ADOPTED);
        const flight = flightAnimation();
        expect(animations).toHaveLength(1);
        expect(getAnimationFrames(flight!)[0].translate).toBe("409px 293px");
        expect(hiddenTiles()).toBe(1);
    });

    it("keeps the flying copy, its hidden slot and the hand's close deadline when the matching answer comes mid-flight", async () => {
        const { closes, flight, sent } = await sendTedashi();
        const started = animations.length;
        vi.advanceTimersByTime(100);
        await show(sent, ANSWERED, ADOPTED);
        expect(host.querySelector(".board-motion__tile")).toBe(flight);
        expect(animations).toHaveLength(started);
        const waiting = startsAfter(CLOSE_RELEASE_MS - 101);
        expect(waiting).toEqual(Array.from(closes, () => 9000));
        const released = startsAfter(1);
        expect(released).toEqual(Array.from(closes, () => RELEASED_AT));
        expect(hiddenTiles()).toBe(1);
    });

    it("leaves the hand's close running when the matching answer comes inside it", async () => {
        const { closes, sent } = await sendTedashi();
        flightAnimation()?.finish();
        releaseAt(9500);
        vi.advanceTimersByTime(CLOSE_RELEASE_MS + 50);
        const started = animations.length;
        await show(sent, ANSWERED, ADOPTED);
        expect(animations).toHaveLength(started);
        expect(closes).toHaveLength(8);
        for (const close of closes) {
            expect(close.playState).toBe("paused");
            expect(close.startTime).toBe(9500);
        }
    });

    it("starts nothing when the matching answer comes after the landing, and holds the next draw from the preview's landing", async () => {
        const now = vi.spyOn(performance, "now").mockReturnValue(1000);
        const view = { view: bottomOnly };
        const sent = await landPreviewedTsumogiri();
        now.mockReturnValue(1300);
        await show(sent, ANSWERED, { ...ADOPTED, ...view });
        expect(animations).toHaveLength(1);
        expect(hiddenTiles()).toBe(0);
        await show(opponentDrew(sent), { mode: "step", sequence: 2 }, view);
        expect(animations.at(-1)?.effect?.getTiming().duration).toBe(
            BOARD_MOTION.landing + BOARD_MOTION.drawHold - 300,
        );
    });

    it("puts a refused tile back in the hand at once, with no copy left flying and no close to come", async () => {
        await sendTedashi();
        await show(drawn(table(true)), RESET, REPLACED);
        expect(
            host.querySelectorAll(`[data-area='bottom-hand'] [data-tile-id='${TEDASHI_TILE}']`),
        ).toHaveLength(1);
        expect(runningMotion()).toEqual(NO_MOTION);
    });

    it("snaps to another tile the answer discards, with no motion running", async () => {
        await sendTedashi();
        await show(discardDraw(table(true)), ANSWERED, REPLACED);
        expect(runningMotion()).toEqual(NO_MOTION);
    });
});
