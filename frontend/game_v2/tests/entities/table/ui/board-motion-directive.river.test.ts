import { html, nothing, render } from "lit-html";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
    LATEST_GAP,
    animations,
    bottomOnly,
    discardDraw,
    drawn,
    finishAll,
    getAnimationFrames,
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
import { BoardMotionPlayer } from "@/entities/table/ui/board-motion-player";
import { snapshotTiles } from "@/entities/table/ui/board-motion-snapshot";
import { Discards, Hand } from "@/entities/tile";

beforeEach(setUpBoardMotion);

afterEach(tearDownBoardMotion);

function flightCentres(): readonly (readonly string[])[] {
    return [...host.querySelectorAll<HTMLElement>(".board-motion__tile")].map((image) => [
        image.style.left,
        image.style.top,
    ]);
}

function renderLatestRiver(tileIds: readonly number[]): void {
    render(
        html`<div data-area="bottom-hand">
        ${Hand({ tiles: [{ face: "1m", show: "face", tileId: 0 }] })}
      </div>
      <div data-area="bottom-discards">
        ${Discards(tileIds.map((tileId) => ({ face: "3m", last: tileId === 8, tileId })))}
      </div>`,
        host,
    );
}

function returnOf(animation: Animation | undefined): readonly unknown[] {
    const frames = animation ? getAnimationFrames(animation) : [];
    const timing = animation?.effect?.getTiming();
    return [
        frames.slice(0, -1).map((frame) => translationOf(frame.transform)),
        frames.at(-1)?.transform,
        timing?.delay,
        timing?.duration,
        frames.map((frame) => frame.easing),
    ];
}

function gapReturn(): readonly unknown[] {
    return [
        [
            [LATEST_GAP, LATEST_GAP],
            [LATEST_GAP, LATEST_GAP],
        ],
        "translate(0px, 0px)",
        0,
        BOARD_MOTION.leadIn + BOARD_MOTION.gapReturn,
        ["linear", BOARD_MOTION.settleEasing, "linear"],
    ];
}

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
        expect([
            animations.length,
            flight.map((animation) => animation.playState),
            returnOf(animations[flight.length]),
            animations.at(-1)?.effect?.getTiming().duration,
            flightCentres(),
            hiddenTiles(),
        ]).toEqual([
            flight.length + 2,
            flight.map(() => "paused"),
            gapReturn(),
            BOARD_MOTION.landing + BOARD_MOTION.drawHold - 50,
            [[`${115 + LATEST_GAP}px`, `${320 + LATEST_GAP}px`]],
            1,
        ]);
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

async function cancelledReturnStates(): Promise<readonly (AnimationPlayState | undefined)[]> {
    await startPendingReturn(3);
    const pending = riverSlotAnimations().at(-1);
    const waiting = pending?.playState;
    render(nothing, host);
    vi.advanceTimersByTime(PENDING_RETURN_MS + 1);
    return [waiting, pending?.playState];
}

describe("delayed slot release", () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        recordAnimations((element) => !inBottomRiver(element));
    });

    it("holds a delayed return paused at its start until its deadline, starts the same animation through a redraw at the timeline's time of release, and never releases one cancelled", async () => {
        const redraw = await startPendingReturn(0);
        const [pending] = riverSlotAnimations();
        const waiting = [
            pending?.effect?.getTiming().delay,
            pending?.currentTime,
            pending?.playState,
        ];
        vi.advanceTimersByTime(PENDING_RETURN_MS - 1);
        await redraw();
        const beforeDeadline = pending?.playState;
        vi.spyOn(pending!, "play").mockImplementation(() => {});
        vi.mocked(performance.now).mockReturnValue(1050 + PENDING_RETURN_MS);
        vi.advanceTimersByTime(1);
        expect([
            waiting,
            beforeDeadline,
            riverSlotAnimations(),
            [pending?.startTime, document.timeline.currentTime],
            await cancelledReturnStates(),
        ]).toEqual([
            [0, 0, "paused"],
            "paused",
            [pending],
            [1050 + PENDING_RETURN_MS, 1050 + PENDING_RETURN_MS],
            ["paused", "idle"],
        ]);
    });
});

function translationOf(transform: unknown): readonly number[] {
    const match = /translate\((?<x>[^,]+)px, (?<y>[^)]+)px\)/u.exec(String(transform));
    return [Number(match?.groups?.x), Number(match?.groups?.y)];
}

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
