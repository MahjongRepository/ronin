import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
    type ShowOptions,
    animations,
    bottomOnly,
    discardDraw,
    draw,
    drawn,
    finishAll,
    getAnimationFrames,
    getBox,
    host,
    opponentDrew,
    seams,
    setUpBoardMotion,
    show,
    table,
    targetOf,
    tearDownBoardMotion,
} from "#tests/fixtures/board-motion";
import { BOARD_MOTION } from "@/entities/table/lib/board-motion";
import { type TableState } from "@/entities/table/model/types";
import { type CallGather, followCallGathers } from "@/entities/table/ui/call-gather";
import { FOUR_PLAYER } from "@/shared/game-mode";

beforeEach(setUpBoardMotion);

afterEach(() => {
    tearDownBoardMotion();
    vi.unstubAllGlobals();
});

async function showHeldDraw(): Promise<TableState> {
    const view = { view: bottomOnly };
    const dealt = table(true);
    await show(drawn(dealt), { mode: "reset", sequence: 0 }, view);
    await show(discardDraw(dealt), { mode: "step", sequence: 1 }, view);
    const after = opponentDrew(discardDraw(dealt));
    await show(after, { mode: "step", sequence: 2 }, view);
    return after;
}

function heldTile(): Element | null {
    return host.querySelector("[data-area='right-hand'] .hand-drawn-gap > .tile");
}

function indicatorShift(animation: Animation | undefined): Record<string, unknown> {
    const [start] = animation === undefined ? [] : getAnimationFrames(animation);
    return {
        left: start?.left,
        target: targetOf(animation),
        top: start?.top,
        transform: start?.transform,
        translate: start?.translate,
    };
}

function measureShiftedIndicator(this: HTMLElement): DOMRect {
    if (!this.matches(".board-dora__tile > .tile")) {
        return getBox(this);
    }
    return new DOMRect(this.classList.contains("tile-back") ? 500 : 510, 100, 30, 40);
}

function waitsLeft(left: number): ShowOptions {
    return {
        view: bottomOnly,
        waits: [{ isFuriten: false, position: "bottom", tiles: [{ face: "3p", left }] }],
    };
}

function shownCounts(): string[] {
    const figures = host.querySelectorAll<HTMLElement>(
        ".board-center__count--wall .board-center__figure, .board-waits__left",
    );
    return [...figures]
        .filter((figure) => !figure.hidden)
        .map((figure) =>
            figure.classList.contains("board-center__figure--running-out")
                ? `${figure.textContent} warned`
                : (figure.textContent ?? ""),
        );
}

describe("opponent draw hold", () => {
    it("keeps the wall count, its warning and the waits' copies left until the held draw shows", async () => {
        const dealt = { ...table(true), tilesRemaining: 11 };
        await show(drawn(dealt), { mode: "reset", sequence: 0 }, waitsLeft(3));
        await show(discardDraw(dealt), { mode: "step", sequence: 1 }, waitsLeft(3));
        const drew = { ...opponentDrew(discardDraw(dealt)), tilesRemaining: 10 };
        await show(drew, { mode: "step", sequence: 2 }, waitsLeft(2));
        expect(shownCounts()).toEqual(["3", "11"]);
        const [tileHold, ...countHolds] = animations.slice(-3);
        const drawShowsIn = tileHold?.effect?.getTiming().duration;
        expect(targetOf(tileHold)).toBe(heldTile());
        expect(countHolds.map((hold) => hold.effect?.getTiming().duration)).toEqual([
            drawShowsIn,
            drawShowsIn,
        ]);
        countHolds[0]?.finish();
        expect(shownCounts()).toEqual(["2", "10 warned"]);
    });

    it("holds a round's opening draw shown after its deal for the deal hold", async () => {
        const dealt = table(true);
        await show(dealt, { mode: "reset", sequence: 0 }, { view: bottomOnly });
        await show(opponentDrew(dealt), { mode: "step", sequence: 1 }, { view: bottomOnly });
        const hold = animations.at(-1);
        expect(animations).toHaveLength(1);
        expect(targetOf(hold)).toBe(heldTile());
        expect(hold?.effect?.getTiming().duration).toBe(BOARD_MOTION.dealHold);
    });

    it("counts the wall before the dealer's first draw until it shows, on a deal that brings the draw with it", async () => {
        const played = { ...drawn(table(true)), tilesRemaining: 23 };
        const dealt = { ...drawn(table(true)), roundNumber: 1, tilesRemaining: 69 };
        await show(played, { mode: "observe", sequence: 0 });
        await show(dealt, { mode: "observe", sequence: 1 });
        expect(shownCounts()).toEqual(["70"]);
        finishAll();
        expect(shownCounts()).toEqual(["69"]);
    });

    it("holds an opponent's draw after a discard through a redraw, ends the hold at the next cue and slides a moved indicator", async () => {
        vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
            measureShiftedIndicator,
        );
        const after = await showHeldDraw();
        const hold = animations.at(-1);
        expect(animations).toHaveLength(3);
        expect(targetOf(hold)).toBe(heldTile());
        await show(after, { mode: "step", sequence: 2 }, { view: bottomOnly });
        expect(hold?.playState).toBe("paused");
        expect(targetOf(hold)).toBe(heldTile());
        await show(
            { ...after, doraIndicators: [24] },
            { mode: "step", sequence: 3 },
            { view: bottomOnly },
        );
        expect(animations).toHaveLength(4);
        expect(hold?.playState).toBe("idle");
        expect(indicatorShift(animations.at(-1))).toEqual({
            left: undefined,
            target: host.querySelector(".board-dora__tile"),
            top: undefined,
            transform: "translate(-10px, 0px) scale(1)",
            translate: undefined,
        });
    });

    it("holds an opponent's draw committed with the discard until the discard lands and the pause passes", async () => {
        vi.spyOn(performance, "now").mockReturnValue(1000);
        const view = { view: bottomOnly };
        const dealt = table(true);
        await show(drawn(dealt), { mode: "reset", sequence: 0 }, view);
        draw(discardDraw(dealt), { mode: "step", sequence: 1 }, view);
        await show(opponentDrew(discardDraw(dealt)), { mode: "step", sequence: 2 }, view);
        const hold = animations.at(-1);
        expect(animations).toHaveLength(2);
        expect(hold?.effect?.getTiming().duration).toBe(
            BOARD_MOTION.landing + BOARD_MOTION.drawHold,
        );
    });
});

describe("decision controls hold", () => {
    const turn: ShowOptions = { openWaitId: 1, view: bottomOnly };

    function controlsHolds(): Animation[] {
        return animations.filter((animation) => targetOf(animation)?.matches(".decision-controls"));
    }

    function opponentDiscarded(): TableState {
        return leftSeatDiscarded(table(true));
    }

    beforeEach(() => {
        vi.spyOn(performance, "now").mockReturnValue(1000);
    });

    it("shows a turn's controls with its drawn tile, and never hides them again", async () => {
        await show(table(true), { mode: "reset", sequence: 0 }, { view: bottomOnly });
        await show(opponentDiscarded(), { mode: "step", sequence: 1 }, { view: bottomOnly });
        const drew = drawn(opponentDiscarded());
        await show(drew, { mode: "step", sequence: 2 }, turn);
        const [hold] = controlsHolds();
        expect(hold?.effect?.getTiming().duration).toBe(
            BOARD_MOTION.landing + BOARD_MOTION.drawHold,
        );
        hold?.finish();
        await show(drew, { mode: "step", sequence: 2 }, turn);
        expect(controlsHolds()).toHaveLength(1);
        expect(hold?.playState).toBe("idle");
    });

    it("shows a call's controls as the discard they claim lands, though the offer comes after its flight began", async () => {
        await show(table(true), { mode: "reset", sequence: 0 }, { view: bottomOnly });
        await show(opponentDiscarded(), { mode: "step", sequence: 1 }, { view: bottomOnly });
        await show(opponentDiscarded(), { mode: "step", sequence: 1 }, turn);
        expect(controlsHolds().map((hold) => hold.effect?.getTiming().duration)).toEqual([
            BOARD_MOTION.landing,
        ]);
    });

    it("holds an offer again when a refusal reopens it before its tile landed", async () => {
        const discarded = { mode: "step", sequence: 1 } as const;
        await show(table(true), { mode: "reset", sequence: 0 }, { view: bottomOnly });
        await show(opponentDiscarded(), discarded, turn);
        await show(opponentDiscarded(), discarded, { view: bottomOnly });
        await show(opponentDiscarded(), discarded, turn);
        expect(controlsHolds().map(({ playState }) => playState)).toEqual(["idle", "paused"]);
    });

    it("shows them at once with animations off", async () => {
        const still = { animationsOn: false, view: bottomOnly };
        await show(table(true), { mode: "reset", sequence: 0 }, still);
        await show(opponentDiscarded(), { mode: "step", sequence: 1 }, still);
        await show(
            drawn(opponentDiscarded()),
            { mode: "step", sequence: 2 },
            { ...turn, ...still },
        );
        expect(controlsHolds()).toEqual([]);
    });
});

function anonymousOpponent(state: TableState): TableState {
    return {
        ...state,
        players: state.players.map((player) =>
            player.seat === 1 ? { ...player, concealedCount: 13, tiles: [] } : player,
        ),
    };
}

function opponentTedashi(state: TableState): TableState {
    return {
        ...state,
        lastDiscardSeat: 1,
        players: state.players.map((player) =>
            player.seat === 1
                ? {
                      ...player,
                      concealedCount: player.concealedCount - 1,
                      discards: [
                          ...player.discards,
                          { isRiichi: false, isTsumogiri: false, tileId: 121 },
                      ],
                      drawnConcealed: false,
                  }
                : player,
        ),
    };
}

function movesOpponentHandSlot(animation: Animation): boolean {
    const target = targetOf(animation);
    return target?.matches("[data-area='right-hand'] [data-tile-id]") === true;
}

function opponentSlots(mark: "closing" | "parted"): readonly HTMLElement[] {
    return [...host.querySelectorAll<HTMLElement>(`[data-area='right-hand'] .hand-tile--${mark}`)];
}

async function showOpponentTedashi(animationsOn = true): Promise<TableState> {
    const view = { animationsOn, view: bottomOnly };
    const dealt = anonymousOpponent(table(true));
    await show(dealt, { mode: "reset", sequence: 0 }, view);
    await show(opponentDrew(dealt), { mode: "step", sequence: 1 }, view);
    const discarded = opponentTedashi(opponentDrew(dealt));
    await show(discarded, { mode: "step", sequence: 2 }, view);
    return discarded;
}

describe("opponent tedashi hole", () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        vi.spyOn(performance, "now").mockReturnValue(1000);
    });

    it("keeps the hole through another seat's draw and closes it at once when the discarder draws again", async () => {
        const view = { view: bottomOnly };
        const discarded = await showOpponentTedashi();
        const closes = animations.filter(movesOpponentHandSlot);
        expect(closes.length).toBeGreaterThan(1);
        expect(getAnimationFrames(closes[0]!).map((frame) => frame.easing)).toEqual([
            "linear",
            BOARD_MOTION.settleEasing,
            "linear",
        ]);
        expect(vi.getTimerCount()).toBe(1);
        const nextDrew = opponentDrew(discarded, 2);
        await show(nextDrew, { mode: "step", sequence: 3 }, view);
        expect(closes.filter((animation) => animation.playState === "idle")).toEqual([]);
        expect(vi.getTimerCount()).toBe(2);
        await show(opponentDrew(nextDrew), { mode: "step", sequence: 4 }, view);
        for (const close of closes) {
            expect(close.playState).toBe("idle");
        }
        expect(
            animations.filter(
                (animation) => animation.playState !== "idle" && movesOpponentHandSlot(animation),
            ),
        ).toEqual([]);
        expect(vi.getTimerCount()).toBe(1);
    });

    it("draws the contact line in on the closing slide's own clock, whole as the tiles land", async () => {
        await showOpponentTedashi();
        const parted = opponentSlots("parted");
        expect(parted.length).toBeGreaterThan(0);
        vi.advanceTimersByTime(
            BOARD_MOTION.landing + BOARD_MOTION.holeHold - BOARD_MOTION.leadIn - 1,
        );
        expect(opponentSlots("closing")).toEqual([]);
        vi.advanceTimersByTime(1);
        expect(opponentSlots("closing")).toEqual(parted);
        const closes = animations.filter(movesOpponentHandSlot);
        expect(seams).toHaveLength(parted.length);
        for (const seam of seams) {
            expect(seam.startTime).toBe(closes[0]?.startTime);
            expect(seam.effect?.getTiming().duration).toBe(closes[0]?.effect?.getTiming().duration);
            expect(getAnimationFrames(seam).at(-1)).toMatchObject({ offset: 1, opacity: "1" });
        }
        for (const close of closes) {
            close.finish();
        }
        await Promise.resolve();
        expect(opponentSlots("closing")).toEqual([]);
        expect(seams.map(({ playState }) => playState)).toEqual(seams.map(() => "idle"));
    });

    it("keeps the hole for the same beat with animations off and shuts it at once, never sliding", async () => {
        await showOpponentTedashi(false);
        const closes = animations.filter(movesOpponentHandSlot);
        expect(closes.length).toBeGreaterThan(1);
        for (const close of closes) {
            const frames = getAnimationFrames(close);
            expect(frames.at(-2)?.translate).toBe(frames[0]?.translate);
            expect(frames.at(-2)?.offset).toBe(1);
        }
        vi.advanceTimersByTime(
            BOARD_MOTION.landing + BOARD_MOTION.holeHold - BOARD_MOTION.leadIn - 1,
        );
        expect(vi.getTimerCount()).toBe(1);
        vi.advanceTimersByTime(1);
        expect(vi.getTimerCount()).toBe(0);
        expect(host.querySelector(".hand-tile--closing")).toBeNull();
    });
});

function leftSeatDiscarded(dealt: TableState): TableState {
    return {
        ...dealt,
        lastDiscardSeat: 3,
        players: dealt.players.map((player) =>
            player.seat === 3
                ? {
                      ...player,
                      discards: [{ isRiichi: false, isTsumogiri: false, tileId: 100 }],
                      tiles: player.tiles.filter((tileId) => tileId !== 100),
                  }
                : player,
        ),
    };
}

function cueOf(animation: Animation | undefined): Record<string, unknown> {
    const frames = animation ? getAnimationFrames(animation) : [];
    return {
        duration: animation?.effect?.getTiming().duration,
        frames: frames.map((frame) => [frame.visibility, frame.translate, frame.easing]),
        target: targetOf(animation),
    };
}

function northSetAside(state: TableState, north = 120): TableState {
    return {
        ...state,
        players: state.players.map((player) =>
            player.seat === 0
                ? {
                      ...player,
                      drawnTileId: null,
                      norths: [north],
                      tiles: player.tiles.filter((tileId) => tileId !== north),
                  }
                : player,
        ),
    };
}

function replacementDrawn(state: TableState): TableState {
    return {
        ...state,
        players: state.players.map((player) =>
            player.seat === 0
                ? { ...player, drawnTileId: 132, tiles: [...player.tiles, 132] }
                : player,
        ),
    };
}

function closedKan(state: TableState, tileIds: readonly number[] = [0, 1, 2, 3]): TableState {
    return {
        ...state,
        players: state.players.map((player) =>
            player.seat === 0
                ? {
                      ...player,
                      melds: [
                          {
                              calledTileId: null,
                              callerSeat: 0,
                              fromSeat: null,
                              meldType: "closed_kan",
                              tileIds,
                          },
                      ],
                      tiles: player.tiles.filter((tileId) => !tileIds.includes(tileId)),
                  }
                : player,
        ),
    };
}

describe("replacement draw hold", () => {
    it("hides a kan's replacement tile until the meld and the hand have settled, letting the hand's slide run on", async () => {
        const now = vi.spyOn(performance, "now").mockReturnValue(1000);
        const view = { view: bottomOnly };
        const called = closedKan(table(true));
        await show(table(true), { mode: "reset", sequence: 0 }, view);
        await show(called, { mode: "step", sequence: 1 }, view);
        const moving = [...animations];
        const settled = Math.max(
            ...moving.map((animation) => Number(animation.effect?.getTiming().duration)),
        );
        now.mockReturnValue(1150);
        await show(drawn(called), { mode: "step", sequence: 2 }, view);
        expect(settled).toBeGreaterThan(150);
        expect(animations.at(-1)?.effect?.getTiming().duration).toBe(
            settled - 150 + BOARD_MOTION.drawCue,
        );
        expect(moving.filter((animation) => animation.playState === "idle")).toEqual([]);
    });

    const kitaTurn = { ...table(true), mode: { ...FOUR_PLAYER, setsNorthsAside: true } };

    it.each([
        { called: closedKan(table(true)), move: "kan", turn: table(true) },
        { called: northSetAside(kitaTurn, 5), move: "kita", turn: kitaTurn },
    ])(
        "waits out the whole gather again when the $move's first frame comes late",
        async ({ called, move, turn }) => {
            const gathers: CallGather[] = [];
            const stopGathers = followCallGathers(host, (announced) => gathers.push(announced));
            const frames: FrameRequestCallback[] = [];
            vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) =>
                frames.push(frame),
            );
            const now = vi.spyOn(performance, "now").mockReturnValue(1000);
            const view = { view: bottomOnly };
            await show(turn, { mode: "reset", sequence: 0 }, view);
            await show(called, { mode: "step", sequence: 1 }, view);
            const gather = Math.max(
                ...animations.map((animation) => Number(animation.effect?.getTiming().duration)),
            );
            for (const animation of animations) {
                animation.currentTime = 85;
            }
            now.mockReturnValue(1085);
            for (const frame of frames) {
                frame(0);
            }
            now.mockReturnValue(1150);
            await show(drawn(called), { mode: "step", sequence: 2 }, view);
            expect(animations.at(-1)?.effect?.getTiming().duration).toBe(
                1085 + gather - 1150 + BOARD_MOTION.drawCue,
            );
            expect(gathers.at(-1)).toEqual(gathers[0]);
            expect(gathers.length).toBeGreaterThan(1);
            expect(gathers[0]?.clacks).toBe(move === "kita");
            stopGathers();
        },
    );

    it.each([
        { called: closedKan(table(true)), move: "kan", turn: table(true) },
        { called: northSetAside(kitaTurn, 5), move: "kita", turn: kitaTurn },
    ])(
        "keeps a replacement and the wall count already held hidden for the whole gather when the $move's first frame comes late",
        async ({ called: laid, turn }) => {
            const frames: FrameRequestCallback[] = [];
            vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) =>
                frames.push(frame),
            );
            const now = vi.spyOn(performance, "now").mockReturnValue(1000);
            const view = { view: bottomOnly };
            const dealt = { ...turn, tilesRemaining: 11 };
            const called = { ...laid, tilesRemaining: 11 };
            await show(dealt, { mode: "reset", sequence: 0 }, view);
            draw(called, { mode: "step", sequence: 1 }, view);
            await show(
                { ...drawn(called), tilesRemaining: 10 },
                { mode: "step", sequence: 2 },
                view,
            );
            const [tileHold, countHold] = animations.slice(-2);
            const gather = Number(countHold?.effect?.getTiming().duration);
            for (const animation of animations) {
                animation.currentTime = 85;
            }
            now.mockReturnValue(1085);
            for (const frame of frames) {
                frame(0);
            }
            expect([tileHold?.currentTime, countHold?.currentTime]).toEqual([0, 0]);
            expect(gather).toBeGreaterThan(85);
        },
    );

    it("announces a call as settled when the animations turn off during its slide", async () => {
        const settles: number[] = [];
        const stop = followCallGathers(host, ({ settlesIn }) => settles.push(settlesIn));
        const view = { view: bottomOnly };
        const called = closedKan(table(true));
        await show(table(true), { mode: "reset", sequence: 0 }, view);
        await show(called, { mode: "step", sequence: 1 }, view);
        await show(called, { mode: "step", sequence: 1 }, { ...view, animationsOn: false });
        stop();
        expect(settles).toHaveLength(2);
        expect(settles.at(-1)).toBe(0);
    });

    it("lets an opponent's hidden hand slide on through the replacement draw instead of snapping shut", async () => {
        const now = vi.spyOn(performance, "now").mockReturnValue(1000);
        const view = { view: bottomOnly };
        const dealt = anonymousOpponent(table(true));
        const called = {
            ...dealt,
            players: dealt.players.map((player) =>
                player.seat === 1
                    ? {
                          ...player,
                          concealedCount: 10,
                          melds: [
                              {
                                  calledTileId: null,
                                  callerSeat: 1,
                                  fromSeat: null,
                                  meldType: "closed_kan" as const,
                                  tileIds: [32, 33, 34, 35],
                              },
                          ],
                      }
                    : player,
            ),
        };
        await show(opponentDrew(dealt), { mode: "reset", sequence: 0 }, view);
        await show(called, { mode: "step", sequence: 1 }, view);
        const slides = animations.filter(movesOpponentHandSlot);
        expect(slides.length).toBeGreaterThan(1);
        now.mockReturnValue(1150);
        await show(opponentDrew(called), { mode: "step", sequence: 2 }, view);
        expect(slides.filter((animation) => animation.playState === "idle")).toEqual([]);
        expect(targetOf(animations.at(-1))).toBe(heldTile());
    });
});

describe("discard during a call's slide", () => {
    const kan = closedKan(table(true), [4, 5, 6, 7]);
    const kita = northSetAside(
        { ...table(true), mode: { ...FOUR_PLAYER, setsNorthsAside: true } },
        5,
    );

    it.each([
        { called: kan, discard: 9, move: "kan", side: "inside the slide" },
        { called: kan, discard: 1, move: "kan", side: "left of the call's gap" },
        { called: kita, discard: 9, move: "kita", side: "inside the slide" },
        { called: kita, discard: 1, move: "kita", side: "left of the call's gap" },
    ])(
        "moves the whole hand at once when the discard after a $move comes from $side",
        async ({ called, discard }) => {
            vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
            const view = { view: bottomOnly };
            await show({ ...table(true), mode: called.mode }, { mode: "reset", sequence: 0 }, view);
            await show(called, { mode: "step", sequence: 1 }, view);
            const discarded = {
                ...called,
                lastDiscardSeat: 0,
                players: called.players.map((player) =>
                    player.seat === 0
                        ? {
                              ...player,
                              discards: [{ isRiichi: false, isTsumogiri: false, tileId: discard }],
                              tiles: player.tiles.filter((tileId) => tileId !== discard),
                          }
                        : player,
                ),
            };
            const slides = animations.length;
            await show(discarded, { mode: "step", sequence: 2 }, view);
            expect(animations.length).toBeGreaterThan(slides);
            expect(vi.getTimerCount()).toBe(0);
        },
    );
});

describe("call during a discard's wait", () => {
    it("moves the tiles still waiting for the hand's own discard with the call's slide", async () => {
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        const view = { view: bottomOnly };
        const dealt = table(true);
        const discarded = {
            ...dealt,
            lastDiscardSeat: 0,
            players: dealt.players.map((player) =>
                player.seat === 0
                    ? {
                          ...player,
                          discards: [{ isRiichi: false, isTsumogiri: false, tileId: 1 }],
                          tiles: player.tiles.filter((tileId) => tileId !== 1),
                      }
                    : player,
            ),
        };
        await show(dealt, { mode: "reset", sequence: 0 }, view);
        await show(discarded, { mode: "step", sequence: 1 }, view);
        expect(vi.getTimerCount()).toBe(1);
        const waiting = animations.filter((animation) => animation.currentTime === 0);
        vi.spyOn(document.timeline, "currentTime", "get").mockReturnValue(9000);
        await show(closedKan(discarded, [8, 9, 10, 11]), { mode: "step", sequence: 2 }, view);
        expect(vi.getTimerCount()).toBe(0);
        const surviving = waiting.filter((animation) => animation.playState !== "idle");
        expect(surviving.length).toBeGreaterThan(0);
        expect(surviving.filter((animation) => animation.startTime !== 9000)).toEqual([]);
    });
});

describe("own draw hold", () => {
    const QUADRATIC_OUT = "cubic-bezier(0.333, 0.667, 0.667, 1)";
    const raised = `0 ${-100 * BOARD_MOTION.drawCueDrop}%`;

    it("hides the viewer's draw committed with the left seat's discard until it lands and the draw hold passes, a step and never a blend into view, then settles it from just above its slot", async () => {
        vi.spyOn(performance, "now").mockReturnValue(1000);
        const view = { view: bottomOnly };
        const discarded = leftSeatDiscarded(table(true));
        await show(table(true), { mode: "reset", sequence: 0 }, view);
        draw(discarded, { mode: "step", sequence: 1 }, view);
        await show(drawn(discarded), { mode: "step", sequence: 2 }, view);
        expect(cueOf(animations.at(-1))).toEqual({
            duration: BOARD_MOTION.landing + BOARD_MOTION.drawHold + BOARD_MOTION.drawCue,
            frames: [
                ["hidden", raised, "step-end"],
                ["visible", raised, QUADRATIC_OUT],
                ["visible", "0 0", "linear"],
            ],
            target: host.querySelector("[data-area='bottom-hand'] .hand-drawn-gap > .tile"),
        });
    });

    it("hides a replacement draw only until the North set aside and the hand have settled, unless a discard just before still holds draws", async () => {
        vi.spyOn(performance, "now").mockReturnValue(1000);
        const view = { view: bottomOnly };
        const mode = { ...FOUR_PLAYER, setsNorthsAside: true };
        const turn = { ...drawn(table(true)), mode };
        await show(turn, { mode: "reset", sequence: 0 }, view);
        await show(northSetAside(turn), { mode: "step", sequence: 1 }, view);
        const settled = Math.max(
            ...animations.map((animation) => Number(animation.effect?.getTiming().duration)),
        );
        await show(replacementDrawn(northSetAside(turn)), { mode: "step", sequence: 2 }, view);
        expect(settled).toBeLessThanOrEqual(BOARD_MOTION.maxTravel);
        expect(animations.at(-1)?.effect?.getTiming().duration).toBe(
            settled + BOARD_MOTION.drawCue,
        );

        const discarded = leftSeatDiscarded(turn);
        await show(turn, { mode: "reset", sequence: 3 }, view);
        await show(discarded, { mode: "step", sequence: 4 }, view);
        await show(northSetAside(discarded), { mode: "step", sequence: 5 }, view);
        await show(replacementDrawn(northSetAside(discarded)), { mode: "step", sequence: 6 }, view);
        expect(animations.at(-1)?.effect?.getTiming().duration).toBe(
            BOARD_MOTION.landing + BOARD_MOTION.drawHold + BOARD_MOTION.drawCue,
        );
    });

    it("shows the viewer's draw at once when it comes after the draw hold has passed, resting raised before it settles", async () => {
        const now = vi.spyOn(performance, "now").mockReturnValue(1000);
        const view = { view: bottomOnly };
        const discarded = leftSeatDiscarded(table(true));
        await show(table(true), { mode: "reset", sequence: 0 }, view);
        await show(discarded, { mode: "step", sequence: 1 }, view);
        now.mockReturnValue(1000 + BOARD_MOTION.landing + BOARD_MOTION.drawHold + 1);
        await show(drawn(discarded), { mode: "step", sequence: 2 }, view);
        expect(cueOf(animations.at(-1))).toEqual({
            duration: BOARD_MOTION.leadIn + BOARD_MOTION.drawCue,
            frames: [
                ["visible", raised, "linear"],
                ["visible", raised, QUADRATIC_OUT],
                ["visible", "0 0", "linear"],
            ],
            target: host.querySelector("[data-area='bottom-hand'] .hand-drawn-gap > .tile"),
        });
    });
});
