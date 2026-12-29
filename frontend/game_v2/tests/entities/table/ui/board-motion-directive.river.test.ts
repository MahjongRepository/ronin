import { html, nothing, render } from "lit-html";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
    LATEST_GAP,
    animations,
    bottomOnly,
    discardDraw,
    draw,
    drawn,
    finishAll,
    getAnimationFrames,
    getBox,
    hiddenTiles,
    host,
    opponentDrew,
    recordAnimations,
    setUpBoardMotion,
    show,
    table,
    targetOf,
    tearDownBoardMotion,
} from "#tests/fixtures/board-motion";
import { BOARD_MOTION, planTileMotion } from "@/entities/table/lib/board-motion";
import { SEAT_TURNS, type SeatPosition } from "@/entities/table/model/board-types";
import { type TableState } from "@/entities/table/model/types";
import { BoardMotionPlayer } from "@/entities/table/ui/board-motion-player";
import { snapshotPlaces, snapshotTiles } from "@/entities/table/ui/board-motion-snapshot";
import { Discards, Hand } from "@/entities/tile";

beforeEach(setUpBoardMotion);

afterEach(tearDownBoardMotion);

function flightCentres(): readonly (readonly string[])[] {
    return [...host.querySelectorAll<HTMLElement>(".board-motion__tile")].map((image) => [
        image.style.left,
        image.style.top,
    ]);
}

function renderLatestRiver(tileIds: readonly number[], seat: SeatPosition = "bottom"): void {
    const tiles = tileIds.map((tileId) => ({ face: "3m", last: tileId === 8, tileId }) as const);
    render(
        html`<div data-area=${`${seat}-hand`}>
        ${Hand({ tiles: [{ face: "1m", show: "face", tileId: 0 }] })}
      </div>
      <div data-area=${`${seat}-discards`}>
        ${Discards(tiles, "run-on", SEAT_TURNS[seat])}
      </div>`,
        host,
    );
}

interface SlotReturn {
    readonly path: readonly (readonly number[])[];
    readonly end: unknown;
    readonly delay: number | undefined;
    readonly duration: unknown;
    readonly easings: readonly unknown[];
}

function returnOf(animation: Animation | undefined): SlotReturn {
    const frames = animation ? getAnimationFrames(animation) : [];
    const timing = animation?.effect?.getTiming();
    return {
        delay: timing?.delay,
        duration: timing?.duration,
        easings: frames.map((frame) => frame.easing),
        end: frames.at(-1)?.transform,
        path: frames.slice(0, -1).map((frame) => translationOf(frame.transform)),
    };
}

function gapReturn(): SlotReturn {
    return {
        delay: 0,
        duration: BOARD_MOTION.leadIn + BOARD_MOTION.gapReturn,
        easings: ["linear", BOARD_MOTION.settleEasing, "linear"],
        end: "translate(0px, 0px)",
        path: [
            [LATEST_GAP, LATEST_GAP],
            [LATEST_GAP, LATEST_GAP],
        ],
    };
}

function withRight(state: TableState, changes: Partial<TableState["players"][number]>): TableState {
    return {
        ...state,
        players: state.players.map((player) =>
            player.seat === 1 ? { ...player, ...changes } : player,
        ),
    };
}

function rightDiscardPlan(
    before: TableState,
    after: TableState,
    mode: "step" | "observe" | "replay",
): ReturnType<typeof planTileMotion> {
    draw(before, { mode, sequence: 0 }, { animationsOn: false, view: bottomOnly });
    const tiles = snapshotTiles(host);
    draw(after, { mode, sequence: 1 }, { animationsOn: false, view: bottomOnly });
    return planTileMotion(tiles, snapshotPlaces(host), mode);
}

describe("hidden opponent discard", () => {
    it("moves the same tiles for a tedashi off the hand's centre and a tsumogiri whether the seat's tiles are known or not", () => {
        const dealt = table(true);
        const known = dealt.players[1].tiles;
        const drawnId = 120;
        for (const [tileId, isTsumogiri] of [
            [known[2], false],
            [drawnId, true],
        ] as const) {
            const river = {
                discards: [{ isRiichi: false, isTsumogiri, tileId }],
                drawnConcealed: false,
                drawnTileId: null,
            };
            const live = rightDiscardPlan(
                withRight(dealt, { concealedCount: 14, drawnConcealed: true, tiles: [] }),
                withRight(
                    { ...dealt, lastDiscardSeat: 1 },
                    { ...river, concealedCount: 13, tiles: [] },
                ),
                "step",
            );
            const watchedBefore = withRight(dealt, {
                drawnTileId: drawnId,
                tiles: [...known, drawnId],
            });
            const watchedAfter = withRight(
                { ...dealt, lastDiscardSeat: 1 },
                { ...river, tiles: [...known, drawnId].filter((id) => id !== tileId) },
            );
            expect(live.some((motion) => motion.kind === "close")).toBe(!isTsumogiri);
            expect(rightDiscardPlan(watchedBefore, watchedAfter, "observe")).toEqual(live);
            expect(rightDiscardPlan(watchedBefore, watchedAfter, "replay")).toEqual(live);
        }
    });
});

describe("latest discard gap", () => {
    it("moves a discard that stays the latest by its grid displacement alone, its gap left to the stylesheet", () => {
        renderLatestRiver([4, 8]);
        const before = snapshotTiles(host);
        renderLatestRiver([8]);
        const after = snapshotTiles(host);
        const player = new BoardMotionPlayer(host);
        player.play(planTileMotion(before, after), before, after);
        expect(
            animations.map((animation) =>
                translationOf(getAnimationFrames(animation)[0].transform),
            ),
        ).toEqual([[32, 0]]);
        player.cancel();
    });

    it("moves every opponent's discard along the screen's axes, as no river's slots lie turned", () => {
        for (const seat of ["left", "right", "top"] as const) {
            animations.length = 0;
            renderLatestRiver([4, 8], seat);
            const before = snapshotTiles(host);
            renderLatestRiver([8], seat);
            const after = snapshotTiles(host);
            const player = new BoardMotionPlayer(host);
            player.play(planTileMotion(before, after), before, after);
            const [start] = getAnimationFrames(animations.at(-1)!);

            expect(translationOf(start.transform)).toEqual([32, 0]);
            expect(after.at(-1)?.element.style.getPropertyValue("--body-turn")).toBe("0deg");
            player.cancel();
        }
    });

    it("keeps a riichi discard's one flight and gap target when the next draw clears the mark mid-flight, and holds the draw past the return's beat", async () => {
        const now = vi.spyOn(performance, "now").mockReturnValue(1000);
        const view = { view: bottomOnly };
        const dealt = table(true);
        await show(drawn(dealt), { mode: "reset", sequence: 0 }, view);
        const riichi = discardDraw(dealt, true);
        await show(riichi, { mode: "step", sequence: 1 }, view);
        const flight = [...animations];
        now.mockReturnValue(1050);
        await show(opponentDrew(riichi), { mode: "step", sequence: 2 }, view);
        expect(animations).toHaveLength(flight.length + 2);
        expect(flight.map((animation) => animation.playState)).toEqual(flight.map(() => "paused"));
        expect(returnOf(animations[flight.length])).toEqual(gapReturn());
        expect(animations.at(-1)?.effect?.getTiming().duration).toBe(
            BOARD_MOTION.landing + BOARD_MOTION.drawHold - 50,
        );
        expect(flightCentres()).toEqual([[`${115 + LATEST_GAP}px`, `${320 + LATEST_GAP}px`]]);
        expect(hiddenTiles()).toBe(1);
    });
});

const PENDING_RETURN_MS = BOARD_MOTION.landing + BOARD_MOTION.returnHold - BOARD_MOTION.leadIn - 50;

function inBottomRiver(element: HTMLElement): boolean {
    return element.closest("[data-area='bottom-discards']") !== null;
}

function riverSlotAnimations(): Animation[] {
    return animations.filter((animation) => {
        const target = targetOf(animation);
        return target instanceof HTMLElement && inBottomRiver(target);
    });
}

async function startPendingReturn(sequence: number): Promise<() => Promise<void>> {
    const now = vi.spyOn(performance, "now").mockReturnValue(1000);
    const view = { view: bottomOnly };
    const riichi = discardDraw(table(true), true);
    await show(drawn(table(true)), { mode: "reset", sequence }, view);
    await show(riichi, { mode: "step", sequence: sequence + 1 }, view);
    now.mockReturnValue(1050);
    const cue = { mode: "step", sequence: sequence + 2 } as const;
    await show(opponentDrew(riichi), cue, view);
    return () => show(opponentDrew(riichi), cue, view);
}

describe("delayed slot release", () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        recordAnimations((element) => !inBottomRiver(element));
    });

    it("holds a delayed return paused at its start until its deadline, starts the same animation through a redraw at the timeline's time of release, and never releases one cancelled", async () => {
        const redraw = await startPendingReturn(0);
        const [pending] = riverSlotAnimations();
        expect(pending?.effect?.getTiming().delay).toBe(0);
        expect(pending?.currentTime).toBe(0);
        expect(pending?.playState).toBe("paused");
        vi.advanceTimersByTime(PENDING_RETURN_MS - 1);
        await redraw();
        expect(pending?.playState).toBe("paused");
        vi.spyOn(pending!, "play").mockImplementation(() => {});
        vi.mocked(performance.now).mockReturnValue(1050 + PENDING_RETURN_MS);
        vi.advanceTimersByTime(1);
        expect(riverSlotAnimations()).toEqual([pending]);
        expect(pending?.startTime).toBe(1050 + PENDING_RETURN_MS);
        expect(document.timeline.currentTime).toBe(1050 + PENDING_RETURN_MS);

        await startPendingReturn(3);
        const cancelled = riverSlotAnimations().at(-1);
        expect(cancelled?.playState).toBe("paused");
        render(nothing, host);
        vi.advanceTimersByTime(PENDING_RETURN_MS + 1);
        expect(cancelled?.playState).toBe("idle");
    });
});

function translationOf(transform: unknown): readonly number[] {
    const match = /translate\((?<x>[^,]+)px, (?<y>[^)]+)px\)/u.exec(String(transform));
    return [Number(match?.groups?.x), Number(match?.groups?.y)];
}

describe("discard flight size", () => {
    it("leaves the hand at the hand tile's size and is the river tile's before it lands", async () => {
        vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(
            function measureLargeHand(this: HTMLElement) {
                const box = getBox(this);
                return this.closest("[data-area='bottom-hand']") === null
                    ? box
                    : new DOMRect(box.x, box.y, box.width * 2, box.height * 2);
            },
        );
        const dealt = table(true);
        await show(drawn(dealt), { mode: "reset", sequence: 0 });
        await show(discardDraw(dealt), { mode: "step", sequence: 1 });
        const flight = animations.find((animation) =>
            targetOf(animation)?.matches(".board-motion__tile"),
        );
        const scales = getAnimationFrames(flight!).map((frame) => Number(frame.scale));

        expect(scales[0]).toBe(2);
        expect(scales.at(-1)).toBe(1);
        expect(scales).toEqual(scales.toSorted((one, other) => other - one));
    });
});

describe("settling river depth", () => {
    it("slides the latest discard home from its gap at once when its mark ends after the return's beat", async () => {
        const now = vi.spyOn(performance, "now").mockReturnValue(1000);
        const dealt = table(true);
        await show(drawn(dealt), { mode: "reset", sequence: 0 });
        const discarded = discardDraw(dealt);
        await show(discarded, { mode: "step", sequence: 1 });
        finishAll();
        now.mockReturnValue(1000 + BOARD_MOTION.landing + BOARD_MOTION.returnHold + 500);
        await show(opponentDrew(discarded), { mode: "step", sequence: 2 });
        const slot = host.querySelector(".discard-tile[data-tile-id='120']");
        expect(returnOf(animations.findLast((animation) => targetOf(animation) === slot))).toEqual(
            gapReturn(),
        );
    });
});
