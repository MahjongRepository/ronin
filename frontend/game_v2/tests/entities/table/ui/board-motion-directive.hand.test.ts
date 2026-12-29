import { html, nothing, render } from "lit-html";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
    animations,
    discardDraw,
    draw,
    drawn,
    getAnimationFrames,
    hiddenTiles,
    host,
    movingHand,
    perspective,
    renderHand,
    setUpBoardMotion,
    show,
    table,
    tearDownBoardMotion,
    tileBoxReads,
} from "#tests/fixtures/board-motion";
import { tableStateToDisplayState } from "@/entities/table/lib/board-mapper";
import { BOARD_MOTION, planTileMotion } from "@/entities/table/lib/board-motion";
import {
    type BoardMotionCue,
    type BoardPerspective,
    SEAT_TURNS,
} from "@/entities/table/model/board-types";
import { type TableState } from "@/entities/table/model/types";
import { animateBoard } from "@/entities/table/ui/board-motion-directive";
import { BoardMotionPlayer } from "@/entities/table/ui/board-motion-player";
import { type TileSnapshot, snapshotTiles } from "@/entities/table/ui/board-motion-snapshot";
import { Hand, type HandTile } from "@/entities/tile";

beforeEach(setUpBoardMotion);

afterEach(tearDownBoardMotion);

async function showMovingHand(
    tiles: readonly HandTile[],
    sequence: number,
    mode: BoardMotionCue["mode"] = "step",
): Promise<void> {
    const state = tableStateToDisplayState(table(true), perspective);
    render(
        html`<div
      class="game-board"
      ${animateBoard(state, { cue: { mode, sequence }, preview: undefined }, true)}
    >
      <div data-area="bottom-hand">${Hand({ tiles })}</div>
    </div>`,
        host,
    );
    await Promise.resolve();
}

function getMovingFace(): HTMLElement {
    const face = host.querySelector<HTMLElement>(".hand-tile[data-tile-id='4'] > .tile");
    if (face === null) {
        throw new Error("Expected a moving tile");
    }
    return face;
}

async function startRevealingHand(): Promise<{
    state: TableState;
    view: BoardPerspective;
}> {
    const view = { bottomSeat: 0, reveal: "bottom" } as const;
    const dealt = table(true);
    await show(dealt, { mode: "reset", sequence: 0 }, { view });
    const state = { ...dealt, revealedSeats: [1] };
    await show(state, { mode: "step", sequence: 1 }, { view });
    return { state, view };
}

describe("moving hand feedback", () => {
    it("updates disabled and selected feedback without restarting a tile's movement", async () => {
        const tiles = [
            { face: "1m", show: "face", state: "waiting", tileId: 0 },
            { face: "2m", show: "face", state: "waiting", tileId: 4 },
        ] as const satisfies readonly HandTile[];
        host.insertAdjacentHTML(
            "beforeend",
            `<style>
            .hand-tile--disabled .tile { filter: grayscale(1) brightness(0.82); }
            .hand-tile--selected .tile { outline: 3px solid red; outline-offset: 2px; }
        </style>`,
        );
        await showMovingHand(tiles, 0);
        await showMovingHand(tiles.toReversed(), 1);
        const moving = getMovingFace();
        for (const animation of animations) {
            animation.currentTime = 60;
        }
        await showMovingHand(
            tiles.toReversed().map((tile) => ({ ...tile, state: "disabled" })),
            1,
        );
        expect(getComputedStyle(moving).filter).toBe("grayscale(1) brightness(0.82)");
        await showMovingHand(
            tiles.toReversed().map((tile) => ({ ...tile, state: "selected" })),
            1,
        );
        expect(getMovingFace()).toBe(moving);
        expect(getComputedStyle(moving).filter).toBe("");
        expect(getComputedStyle(moving).outline).toBe("red solid 3px");
        expect(getComputedStyle(moving).outlineOffset).toBe("2px");
        expect(animations.map((animation) => animation.currentTime)).toEqual([60, 60]);
        expect(hiddenTiles()).toBe(0);
        expect(host.querySelector(".board-motion")).toBeNull();
    });
});

describe("shared tile depth", () => {
    it("stages a revealed hand inside its native slots and keeps its timing through redraws, which measure no tile", async () => {
        const { state, view } = await startRevealingHand();
        expect(animations).toHaveLength(13);
        expect(host.querySelectorAll(".hand-tile > .board-reveal-back")).toHaveLength(13);
        expect(host.querySelector(".board-motion")).toBeNull();
        animations[0].finish();
        animations[5].currentTime = 90;
        vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockClear();
        await show(state, { mode: "step", sequence: 1 }, { view });
        expect(animations).toHaveLength(13);
        expect(animations[5].currentTime).toBe(90);
        expect(host.querySelectorAll(".hand-tile > .board-reveal-back")).toHaveLength(12);
        expect(tileBoxReads()).toBe(0);
        render(nothing, host);
        expect(animations.map((animation) => animation.playState)).toEqual(Array(13).fill("idle"));
    });

    it("covers a hand revealed in the same task as an earlier update with the backs it showed before both", async () => {
        const view = { bottomSeat: 0, reveal: "bottom" } as const;
        const dealt = table(true);
        await show(dealt, { mode: "reset", sequence: 0 }, { view });
        draw(drawn(dealt), { mode: "step", sequence: 1 }, { view });
        await show(
            { ...drawn(dealt), revealedSeats: [1] },
            { mode: "step", sequence: 2 },
            { view },
        );
        const backs = [...host.querySelectorAll(".hand-tile > .board-reveal-back")];
        expect(backs).toHaveLength(13);
        for (const back of backs) {
            expect(back.classList).toContain("tile-back");
        }
    });
});

describe("hands shown at the round's end", () => {
    it.each([false, true])(
        "stay face down until the last discard has settled, the result coming in the same task: %s",
        async (sameTask) => {
            vi.spyOn(performance, "now").mockReturnValue(1000);
            const view = { bottomSeat: 0, reveal: "bottom" } as const;
            const dealt = table(true);
            await show(drawn(dealt), { mode: "reset", sequence: 0 }, { view });
            const discarded = discardDraw(dealt);
            await (sameTask ? draw : show)(discarded, { mode: "step", sequence: 1 }, { view });
            await show(
                { ...discarded, revealedSeats: [1] },
                { mode: "step", sequence: 2 },
                { view },
            );
            const coveredFor = animations
                .filter((animation) => getAnimationFrames(animation)[0]?.visibility === "hidden")
                .map((animation) => Number(animation.effect?.getTiming().duration));
            expect(coveredFor).toHaveLength(13);
            expect(Math.min(...coveredFor)).toBeGreaterThan(
                BOARD_MOTION.landing + BOARD_MOTION.returnHold,
            );
        },
    );
});

describe("side hand depth", () => {
    it.each(["left", "right"] as const)(
        "moves the %s hand in its rotated frame on translate alone, leaving the lift's transform free",
        (seat) => {
            const { player } = movingHand(seat);
            const frames = getAnimationFrames(animations[0]);
            const [start, end] = [frames[0]!, frames.at(-1)!];
            expect(animations).toHaveLength(2);
            expect(hiddenTiles()).toBe(0);
            expect(host.querySelector(".board-motion")).toBeNull();
            expect([start.left, start.top, start.transform]).toEqual([
                undefined,
                undefined,
                undefined,
            ]);
            const [across, down] = String(start.translate).split(" ").map(Number.parseFloat);
            expect([across, down]).toEqual([
                expect.closeTo(0),
                expect.closeTo(seat === "left" ? -32 : 32),
            ]);
            expect(end.translate).toBe("0px 0px");
            player.cancel();
        },
    );
});

describe("own hand sort", () => {
    it("slides a closing slot along the row alone when the hover over its reused button lifted its destination", () => {
        const tiles = [0, 4, 8, 12].map((tileId): HandTile => ({
            face: "1m",
            show: "face",
            state: "selectable",
            tileId,
        }));
        renderHand(tiles, vi.fn());
        const before = snapshotTiles(host);
        renderHand(
            tiles.filter(({ tileId }) => tileId !== 4),
            vi.fn(),
        );
        const after = snapshotTiles(host).map((tile, index) =>
            index === 1
                ? {
                      ...tile,
                      rect: {
                          height: tile.rect.height,
                          left: tile.rect.left,
                          top: tile.rect.top - 10,
                          width: tile.rect.width,
                      },
                  }
                : tile,
        );
        const player = new BoardMotionPlayer(host);
        player.play(planTileMotion(before, after), before, after);
        expect(
            animations.map((animation) => String(getAnimationFrames(animation)[0].translate)),
        ).toEqual(["32px 0px", "32px 0px"]);
        player.cancel();
    });
});

describe("open hand sort", () => {
    it.each([
        ["bottom", "mark", 1, 0],
        ["top", "own order", -1, 0],
        ["left", "slide", 0, 1],
        ["right", "own order", 0, -1],
    ] as const)(
        "keeps the %s hand's drawn tile over the row it sorts through, by its %s, and never raises a tile closing the discard's gap over its resting neighbour",
        (seat, raisedBy, rightward, downward) => {
            const tiles = [0, 4, 12].map((tileId): HandTile => ({
                face: "2m",
                show: "face",
                tileId,
            }));
            const drawnTile: HandTile = { face: "1m", show: "face", tileId: 8 };
            const turn = SEAT_TURNS[seat];
            function renderSeat(hand: Parameters<typeof Hand>[0]): readonly TileSnapshot[] {
                render(
                    html`<div data-area=${`${seat}-hand`}>${Hand({ ...hand, turn })}</div>`,
                    host,
                );
                return snapshotTiles(host).map((tile, index) => {
                    const { height, width } = tile.rect;
                    const rect = {
                        height,
                        left: index * width * rightward,
                        top: index * height * downward,
                        width,
                    };
                    return { ...tile, painted: rect, rect };
                });
            }
            const before = renderSeat({ drawnTile, tiles });
            const after = renderSeat({ tiles: [tiles[1]!, drawnTile, tiles[2]!] });
            const player = new BoardMotionPlayer(host);
            player.play(planTileMotion(before, after), before, after);

            const marked = [...host.querySelectorAll<HTMLElement>(".hand-tile--crossing")];
            const raisedSlides = animations.flatMap((animation) => {
                const levels = getAnimationFrames(animation).flatMap(({ zIndex }) =>
                    zIndex === undefined ? [] : [zIndex],
                );
                return levels.length === 0 ? [] : [levels];
            });
            expect(marked.map((slot) => slot.dataset.tileId)).toEqual(
                raisedBy === "mark" ? ["8"] : [],
            );
            expect(raisedSlides).toEqual(raisedBy === "slide" ? [["1", "1", "0"]] : []);
            player.cancel();
            expect(host.querySelector(".hand-tile--crossing")).toBeNull();
        },
    );
});

describe("replay motion", () => {
    const tiles = [
        { face: "1m", show: "face", tileId: 0 },
        { face: "2m", show: "face", tileId: 4 },
        { face: "3m", show: "face", tileId: 8 },
    ] as const satisfies readonly HandTile[];

    it("settles the previous hand before measuring the next move", async () => {
        await showMovingHand(tiles, 0, "replay");
        await showMovingHand(tiles.toReversed(), 1, "replay");
        expect(animations).toHaveLength(2);
        expect(host.querySelectorAll(".hand-tile--parted")).toHaveLength(2);
        await showMovingHand(tiles, 2, "replay");
        expect(animations.map((animation) => animation.playState)).toEqual([
            "idle",
            "idle",
            "paused",
            "paused",
        ]);
        expect(getAnimationFrames(animations[2])[0].translate).toBe("64px 0px");
        expect(hiddenTiles()).toBe(0);
        expect(host.querySelector(".board-motion")).toBeNull();
        for (const animation of animations) {
            animation.finish();
        }
        await Promise.resolve();
        expect(host.querySelectorAll(".hand-tile--parted")).toHaveLength(0);
    });

    it("unmarks its parted slots on cancel though a moving slot's tile was replaced", async () => {
        await showMovingHand(tiles, 0, "replay");
        await showMovingHand(tiles.toReversed(), 1, "replay");
        const slot = host.querySelector(".hand-tile:last-child");
        slot?.querySelector(".tile")?.replaceWith(document.createElement("span"));
        expect(slot?.classList.contains("hand-tile--parted")).toBe(true);
        render(nothing, host);
        expect(slot?.classList.contains("hand-tile--parted")).toBe(false);
    });

    it("animates only the newest move when replay steps share a render task", async () => {
        await showMovingHand(tiles, 0, "replay");
        const pending = showMovingHand(tiles.toReversed(), 1, "replay");
        await showMovingHand([tiles[1], tiles[2], tiles[0]], 2, "replay");
        await pending;
        expect(animations).toHaveLength(2);
        expect(getAnimationFrames(animations[0])[0].translate).toBe("32px 0px");
    });
});
