import { html, nothing, render } from "lit-html";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
    LATEST_GAP,
    animations,
    discardDraw,
    draw,
    drawn,
    finishAll,
    getAnimationFrames,
    getBox,
    hiddenTiles,
    host,
    movingHand,
    opponentDrew,
    paintsGap,
    setUpBoardMotion,
    show,
    table,
    targetOf,
    tearDownBoardMotion,
} from "#tests/fixtures/board-motion";
import { LYING_Y_SHARE } from "@/entities/table/lib/board-constants";
import { BOARD_MOTION, planTileMotion } from "@/entities/table/lib/board-motion";
import { HELD_PANEL_DELAY_MS, panelFade } from "@/entities/table/lib/table-panel";
import { type BoardMotionCue } from "@/entities/table/model/board-types";
import { type TableState } from "@/entities/table/model/types";
import { BoardMotionPlayer } from "@/entities/table/ui/board-motion-player";
import { snapshotTiles } from "@/entities/table/ui/board-motion-snapshot";
import { GameBoard } from "@/entities/table/ui/game-board";
import { Discards, Hand, type HandTile } from "@/entities/tile";

beforeEach(setUpBoardMotion);

afterEach(tearDownBoardMotion);

function renderRiichiFlight(discarded: boolean): void {
    const held: HandTile = {
        face: "2m",
        show: "face",
        state: "selectable",
        tileId: 4,
    };
    const tiles: readonly HandTile[] = discarded
        ? [held]
        : [{ face: "1m", show: "face", state: "selectable", tileId: 0 }, held];
    render(
        html`<div class="board-local" data-area="bottom-hand">
        ${Hand({ standing: true, tiles })}
      </div>
      <div data-area="bottom-discards">
        ${Discards(discarded ? [{ face: "1m", riichi: true, tileId: 0 }] : [])}
      </div>`,
        host,
    );
}

function measureFlightTile(this: HTMLElement): DOMRect {
    if (!this.classList.contains("tile")) {
        return getBox(this);
    }
    if (this.closest("[data-area='bottom-hand']") !== null) {
        return new DOMRect(100, 600, 48, 64);
    }
    const gap = paintsGap(this) ? LATEST_GAP : 0;
    return new DOMRect(100 + gap, 300 + gap, 48, 36 * LYING_Y_SHARE);
}

function startRiichiFlight(): BoardMotionPlayer {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(measureFlightTile);
    renderRiichiFlight(false);
    const before = snapshotTiles(host);
    renderRiichiFlight(true);
    const after = snapshotTiles(host);
    const player = new BoardMotionPlayer(host);
    player.play(planTileMotion(before, after), before, after);
    return player;
}

async function showPanel(kind: "result" | "game_end", held: boolean): Promise<void> {
    render(
        GameBoard({
            debug: false,
            overlay: html`<p>${kind === "game_end" ? "Standings" : "Win result"}</p>`,
            overlayHoldMs: held ? HELD_PANEL_DELAY_MS : null,
            panelFade: panelFade(kind, "step"),
            state: null,
        }),
        host,
    );
    await Promise.resolve();
}

async function showNoPanel(
    mode: BoardMotionCue["mode"],
    { animationsOn = true }: { readonly animationsOn?: boolean } = {},
): Promise<void> {
    render(
        GameBoard({
            animationsOn,
            debug: false,
            panelFade: panelFade(undefined, mode),
            state: null,
        }),
        host,
    );
    await Promise.resolve();
}

function leavingPanel(): HTMLElement | null {
    return host.querySelector<HTMLElement>(".board-overlay--leaving");
}

describe("match result motion", () => {
    it("fades standings after a winning result without restarting the copied panel's opening delay", async () => {
        await showPanel("result", true);
        await showPanel("game_end", false);
        await showPanel("result", false);
        const leaving = leavingPanel();
        expect(leaving).not.toBeNull();
        expect(leaving?.textContent?.trim()).toBe("Standings");
        expect(leaving?.classList.contains("board-overlay--held")).toBe(false);
        const staying = host.querySelector(".board-overlay:not(.board-overlay--leaving)");
        expect(staying?.classList.contains("board-overlay--held")).toBe(true);
        expect(animations).toHaveLength(1);
        finishAll();
        expect(leavingPanel()).toBeNull();
    });

    it("fades a round's result over the next deal in a played or watched game, taking no input", async () => {
        for (const mode of ["step", "observe"] as const) {
            await showPanel("result", false);
            await showNoPanel(mode);
            expect(leavingPanel()?.textContent?.trim()).toBe("Win result");
            expect(leavingPanel()?.inert).toBe(true);
            finishAll();
            expect(leavingPanel()).toBeNull();
        }
    });

    it("drops a round's result at once on a reconnect, a replay's step, with animations off or before it ever showed", async () => {
        const leaves = [
            { held: false, mode: "reset" },
            { held: false, mode: "replay" },
            { animationsOn: false, held: false, mode: "step" },
            { held: true, mode: "step" },
        ] as const;
        for (const { held, mode, ...options } of leaves) {
            await showPanel("result", held);
            await showNoPanel(mode, options);
            expect(leavingPanel()).toBeNull();
        }
    });

    it("cuts a fade under way short on a reconnect or as the animations are switched off, not on the next move", async () => {
        const cuts = [
            { animationsOn: true, mode: "reset" },
            { animationsOn: false, mode: "step" },
        ] as const;
        for (const { animationsOn, mode } of cuts) {
            await showPanel("result", false);
            await showNoPanel("step");
            await showNoPanel("step");
            expect(leavingPanel()).not.toBeNull();
            await showNoPanel(mode, { animationsOn });
            expect(leavingPanel()).toBeNull();
        }
    });
});

describe("board motion", () => {
    it("keeps a rearranging hand tile visible and clickable through its native button", () => {
        const { onTile, player, target } = movingHand();
        expect(target.id).toBe("0");
        expect(hiddenTiles()).toBe(0);
        expect(host.querySelector(".board-motion")).toBeNull();
        target.element.closest("button")?.click();
        expect(onTile).toHaveBeenCalledExactlyOnceWith(0);
        player.cancel();
        expect(target.element.closest("button")?.style.pointerEvents).toBe("");
        expect(animations.every((animation) => animation.playState === "idle")).toBe(true);
    });

    it.each([
        { name: "the game's first deal", previous: table(false), round: 0 },
        { name: "a later round's deal", previous: drawn(table(true)), round: 1 },
    ])(
        "holds the dealer's first draw rendered in the same task as $name for the deal hold",
        async ({ previous, round }) => {
            await show(previous, { mode: "reset", sequence: 0 });
            const dealt = { ...table(true), roundNumber: round };
            draw(dealt, { mode: "step", sequence: 1 });
            await show(drawn(dealt), {
                mode: "step",
                sequence: 2,
            });
            const [hold] = animations;
            expect(targetOf(hold)).toBe(
                host.querySelector("[data-area='bottom-hand'] .hand-drawn-gap > .tile"),
            );
            expect(hold?.effect?.getTiming().duration).toBe(
                BOARD_MOTION.dealHold + BOARD_MOTION.drawCue,
            );
        },
    );

    it("clears old flights and shows a new round immediately even when it reuses tile ids", async () => {
        const dealt = table(true);
        await show(drawn(dealt), { mode: "reset", sequence: 0 });
        await show(discardDraw(dealt), { mode: "step", sequence: 1 });
        expect(hiddenTiles()).toBe(1);
        await show({ ...dealt, roundNumber: dealt.roundNumber + 1 }, { mode: "step", sequence: 2 });
        expect(hiddenTiles()).toBe(0);
        expect(animations.map((animation) => animation.playState)).toEqual(["idle"]);
    });

    it.each([
        { mode: "step", nextState: "paused" },
        { mode: "replay", nextState: "idle" },
    ] as const)(
        "keeps a discard flight through redraws and handles the next $mode update",
        async ({ mode, nextState }) => {
            const dealt = table(true);
            await show(drawn(dealt), { mode, sequence: 0 });
            const after = discardDraw(dealt);
            await show(after, { mode, sequence: 1 });
            expect(animations.length).toBe(1);
            await show(after, { mode, sequence: 1 });
            expect(animations.every((animation) => animation.playState === "paused")).toBe(true);
            await show({ ...after, doraIndicators: [24] }, { mode, sequence: 2 });
            expect(animations.map((animation) => animation.playState)).toEqual([nextState]);
            expect(hiddenTiles()).toBe(mode === "replay" ? 0 : 1);
        },
    );

    it("plays a queued discard once when a redraw with no cue change follows it in the same task", async () => {
        const dealt = table(true);
        await show(drawn(dealt), { mode: "reset", sequence: 0 });
        draw(discardDraw(dealt), { mode: "step", sequence: 1 });
        await show(discardDraw(dealt), { mode: "step", sequence: 1 });
        expect(animations.map((animation) => animation.playState)).toEqual(["paused"]);
        expect(hiddenTiles()).toBe(1);
    });

    it("snaps a reconnect without replaying it and restores every hidden tile", async () => {
        const dealt = table(true);
        await show(drawn(dealt), { mode: "reset", sequence: 0 });
        await show(discardDraw(dealt), { mode: "step", sequence: 1 });
        expect(hiddenTiles()).toBe(1);
        await show(discardDraw(dealt), { mode: "reset", sequence: 2 });
        expect(animations.map((animation) => animation.playState)).toEqual(["idle"]);
        expect(hiddenTiles()).toBe(0);
    });

    it("cancels a flight on replay jumps or viewpoint changes and starts no new flights", async () => {
        const dealt = table(true);
        await show(drawn(dealt), { mode: "step", sequence: 0 });
        await show(discardDraw(dealt), { mode: "step", sequence: 1 });
        expect(animations.length).toBe(1);
        draw(drawn(dealt), { mode: "step", sequence: 8 });
        await show(
            discardDraw(dealt),
            { mode: "step", sequence: 9 },
            { view: { bottomSeat: 1, reveal: "all" } },
        );
        expect(animations).toHaveLength(1);
        expect(hiddenTiles()).toBe(0);
    });

    it("cancels every flight when its board unmounts", async () => {
        await show(drawn(table(true)), { mode: "reset", sequence: 0 });
        await show(discardDraw(table(true)), { mode: "step", sequence: 1 });
        expect(animations.length).toBe(1);
        render(nothing, host);
        expect(animations.every((animation) => animation.playState === "idle")).toBe(true);
        expect(host.querySelector(".board-motion")).toBeNull();
    });
});

function riichiAccepted(state: TableState, seats: readonly number[]): TableState {
    return {
        ...state,
        players: state.players.map((player) =>
            seats.includes(player.seat) ? { ...player, isRiichi: true } : player,
        ),
    };
}

function stickDrops(): (Element | null | undefined)[] {
    return animations
        .map((animation) => targetOf(animation))
        .filter((target) => target?.matches(".board-center__riichi") === true);
}

describe("riichi stick", () => {
    it("drops the accepting seat's stick in on the acceptance step alone, never a standing one, its declaration discard or a reconnect", async () => {
        const dealt = riichiAccepted(table(true), [2]);
        await show(drawn(dealt), { mode: "reset", sequence: 0 });
        const declared = discardDraw(dealt, true);
        await show(declared, { mode: "step", sequence: 1 });
        expect(stickDrops()).toEqual([]);
        await show(riichiAccepted(declared, [0]), { mode: "step", sequence: 2 });
        expect(stickDrops()).toEqual([
            host.querySelector(".board-center__seat--bottom > .board-center__riichi"),
        ]);
        await show(riichiAccepted(declared, [0, 1]), { mode: "reset", sequence: 3 });
        expect(stickDrops()).toHaveLength(1);
        for (const animation of animations) {
            expect(animation.playState).toBe("idle");
        }
    });

    it("keeps a stick accepted with its declaration discard out of sight until that tile has landed", async () => {
        vi.spyOn(performance, "now").mockReturnValue(1000);
        const dealt = table(true);
        await show(drawn(dealt), { mode: "replay", sequence: 0 });
        const accepted = riichiAccepted(discardDraw(dealt, true), [0]);
        await show(accepted, { mode: "replay", sequence: 1 });
        const drop = animations.find(
            (animation) => targetOf(animation)?.matches(".board-center__riichi") === true,
        );
        const appears = getAnimationFrames(drop!).findLast(({ opacity }) => Number(opacity) === 0);
        const length = Number(drop?.effect?.getTiming().duration);
        expect((appears?.offset ?? 0) * length).toBeCloseTo(BOARD_MOTION.landing);
    });

    it.each([false, true])(
        "drops a watched seat's stick once when its acceptance joins the stop already shown, the next draw following in the same task: %s",
        async (drawFollows) => {
            const dealt = table(true);
            await show(drawn(dealt), { mode: "observe", sequence: 0 });
            const declared = discardDraw(dealt, true);
            await show(declared, { mode: "observe", sequence: 1 });
            expect(stickDrops()).toEqual([]);
            const accepted = riichiAccepted(declared, [0]);
            draw(accepted, { mode: "observe", sequence: 1 });
            await show(drawFollows ? opponentDrew(accepted) : accepted, {
                mode: "observe",
                sequence: drawFollows ? 2 : 1,
            });
            expect(stickDrops()).toEqual([
                host.querySelector(".board-center__seat--bottom > .board-center__riichi"),
            ]);
        },
    );
});

describe("animations switch", () => {
    it("cancels a running flight when the animations turn off and starts none while they stay off", async () => {
        await show(drawn(table(true)), { mode: "reset", sequence: 0 });
        await show(discardDraw(table(true)), { mode: "step", sequence: 1 });

        const off = { animationsOn: false };
        await show(discardDraw(table(true)), { mode: "step", sequence: 1 }, off);
        await show(drawn(table(true)), { mode: "step", sequence: 2 }, off);

        expect(animations.map((animation) => animation.playState)).toEqual(["idle"]);
        expect(hiddenTiles()).toBe(0);
        expect(host.querySelector(".game-board")?.getAttribute("data-motion")).toBe("off");
    });
});

describe("late flight start", () => {
    it.each([
        { elapsed: BOARD_MOTION.lateStart + 60, restarted: true },
        { elapsed: BOARD_MOTION.lateStart, restarted: false },
    ])(
        "restarts a flight from its source when its first frame comes $elapsed ms after it began: $restarted",
        ({ elapsed, restarted }) => {
            const frames: FrameRequestCallback[] = [];
            vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) =>
                frames.push(frame),
            );
            const player = startRiichiFlight();
            const [flight] = animations;
            flight!.currentTime = elapsed;
            vi.spyOn(document.timeline, "currentTime", "get").mockReturnValue(9000);
            for (const frame of frames) {
                frame(0);
            }
            expect(flight!.startTime === 9000).toBe(restarted);
            player.cancel();
            vi.unstubAllGlobals();
        },
    );

    it.each([0, 80, 150])(
        "shows a stick accepted %i ms into a flight whose first frame comes late only as the restarted tile lands, and leaves one already dropping alone",
        async (acceptedAfter) => {
            const now = vi.spyOn(performance, "now").mockReturnValue(1000);
            const dealt = drawn(table(true));
            await show(dealt, { mode: "step", sequence: 0 });
            await show(riichiAccepted(dealt, [2]), { mode: "step", sequence: 1 });
            const [dropping] = animations;
            const frames: FrameRequestCallback[] = [];
            vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) =>
                frames.push(frame),
            );
            const declared = riichiAccepted(discardDraw(table(true), true), [2]);
            await show(declared, { mode: "step", sequence: 2 });
            const flight = animations.find(
                (animation) => targetOf(animation)?.matches(".board-motion__tile") === true,
            );
            now.mockReturnValue(1000 + acceptedAfter);
            await show(riichiAccepted(declared, [0, 2]), { mode: "step", sequence: 3 });
            const laid = animations.findLast(
                (animation) => targetOf(animation)?.matches(".board-center__riichi") === true,
            );
            const elapsed = acceptedAfter + BOARD_MOTION.lateStart + 1;
            flight!.currentTime = elapsed;
            laid!.currentTime = elapsed - acceptedAfter;
            dropping!.currentTime = elapsed + 1;
            const untouched = dropping!.startTime;
            expect(dropping!.playState).toBe("paused");
            vi.spyOn(document.timeline, "currentTime", "get").mockReturnValue(9000);
            for (const frame of frames) {
                frame(0);
            }
            const hidden = getAnimationFrames(laid!).findLast(
                ({ opacity }) => Number(opacity) === 0,
            );
            const rest = (hidden?.offset ?? 0) * Number(laid!.effect?.getTiming().duration);
            expect(flight!.startTime).toBe(9000);
            expect(Number(laid!.startTime) + rest).toBeCloseTo(9000 + BOARD_MOTION.landing);
            expect(dropping!.startTime).toBe(untouched);
            vi.unstubAllGlobals();
        },
    );
});
