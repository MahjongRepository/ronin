import { html, nothing, render } from "lit-html";
import { type Mock, expect, vi } from "vitest";

import { tableStateToDisplayState } from "@/entities/table/lib/board-mapper";
import { planTileMotion } from "@/entities/table/lib/board-motion";
import {
    type BoardMotionCue,
    type BoardMotionPreview,
    type BoardPerspective,
    type BoardWaits,
    type SeatPosition,
} from "@/entities/table/model/board-types";
import {
    createInitialPlayerState,
    createInitialTableState,
} from "@/entities/table/model/initial-state";
import { type TableState } from "@/entities/table/model/types";
import { BoardMotionPlayer } from "@/entities/table/ui/board-motion-player";
import { type TileSnapshot, snapshotTiles } from "@/entities/table/ui/board-motion-snapshot";
import { GameBoard } from "@/entities/table/ui/game-board";
import { Hand, type HandTile } from "@/entities/tile";

// eslint-disable-next-line import/no-mutable-exports -- Each test mounts a fresh host that its file reads through the live binding.
export let host = document.createElement("div");
// eslint-disable-next-line import/no-mutable-exports -- Each test records into a fresh list that its file reads through the live binding.
export let animations: Animation[] = [];
export const seams: Animation[] = [];
const { animate: nativeAnimate } = HTMLElement.prototype;
export const perspective: BoardPerspective = { bottomSeat: 0, reveal: "all" };

export function table(dealt: boolean): TableState {
    return {
        ...createInitialTableState(),
        gameId: "motion",
        players: [0, 1, 2, 3].map((seat) => ({
            ...createInitialPlayerState({
                isAiPlayer: false,
                name: `Seat ${seat}`,
                score: 25_000,
                seat,
            }),
            tiles: dealt ? Array.from({ length: 13 }, (_unused, index) => seat * 32 + index) : [],
        })),
    };
}

export function drawn(state: TableState): TableState {
    return {
        ...state,
        players: state.players.map((player) =>
            player.seat === 0
                ? { ...player, drawnTileId: 120, tiles: [...player.tiles, 120] }
                : player,
        ),
    };
}

export function discardDraw(state: TableState, riichi = false): TableState {
    return {
        ...state,
        lastDiscardSeat: 0,
        players: state.players.map((player) =>
            player.seat === 0
                ? {
                      ...player,
                      discards: [{ isRiichi: riichi, isTsumogiri: true, tileId: 120 }],
                  }
                : player,
        ),
    };
}

export function opponentDrew(state: TableState, seat = 1): TableState {
    return {
        ...state,
        lastDiscardSeat: null,
        players: state.players.map((player) =>
            player.seat === seat
                ? {
                      ...player,
                      concealedCount: player.concealedCount + 1,
                      drawnConcealed: true,
                  }
                : player,
        ),
    };
}

export const bottomOnly: BoardPerspective = { bottomSeat: 0, reveal: "bottom" };

export interface ShowOptions {
    readonly view?: BoardPerspective;
    readonly animationsOn?: boolean;
    readonly preview?: BoardMotionPreview;
    readonly waits?: readonly BoardWaits[];
    readonly openWaitId?: number;
}

export function draw(
    state: TableState,
    cue: BoardMotionCue,
    { animationsOn = true, openWaitId, preview, view = perspective, waits }: ShowOptions = {},
): void {
    render(
        GameBoard({
            actions:
                openWaitId === undefined
                    ? undefined
                    : html`<div class="decision-controls" data-tile-hold=${openWaitId}></div>`,
            animationsOn,
            debug: false,
            motion: cue,
            motionPreview: preview,
            state: tableStateToDisplayState(state, view),
            waits,
        }),
        host,
    );
}

export const LATEST_GAP = 7;

export function paintsGap(tile: HTMLElement): boolean {
    const slot = tile.parentElement;
    return (
        slot?.classList.contains("discard-tile--last") === true &&
        slot.style.getPropertyValue("translate") !== "none"
    );
}

export function getBox(element: HTMLElement): DOMRect {
    if (element.classList.contains("game-board")) {
        return DOMRect.fromRect({ height: 800, width: 1200 });
    }
    const area = element.closest<HTMLElement>("[data-area]")?.dataset.area ?? "";
    const siblings = element.parentElement?.parentElement?.querySelectorAll("[data-tile-id]") ?? [];
    const index = [...siblings].indexOf(element.parentElement!);
    const gap = paintsGap(element) ? LATEST_GAP : 0;
    return new DOMRect(100 + index * 32 + gap, (area.endsWith("hand") ? 600 : 300) + gap, 30, 40);
}

export async function show(
    state: TableState,
    cue: BoardMotionCue,
    options: ShowOptions = {},
): Promise<void> {
    draw(state, cue, options);
    await Promise.resolve();
}

export function finishAll(): void {
    for (const animation of animations) {
        animation.finish();
    }
}

export function getAnimationFrames(animation: Animation): ComputedKeyframe[] {
    if (!(animation.effect instanceof KeyframeEffect)) {
        throw new Error("Expected a keyframe animation");
    }
    return animation.effect.getKeyframes();
}

export function hiddenTiles(): number {
    return host.querySelectorAll(".tile[style*='hidden']").length;
}

export function tileBoxReads(): number {
    return vi
        .mocked(HTMLElement.prototype.getBoundingClientRect)
        .mock.contexts.filter(
            (element) => element instanceof HTMLElement && element.matches(".tile"),
        ).length;
}

export function renderHand(
    tiles: readonly HandTile[],
    onTile: (id: number) => void,
    seat: SeatPosition = "bottom",
): void {
    render(html`<div data-area=${`${seat}-hand`}>${Hand({ onTile, tiles })}</div>`, host);
}

export function movingHand(seat: SeatPosition = "bottom"): {
    readonly onTile: Mock<(id: number) => void>;
    readonly player: BoardMotionPlayer;
    readonly target: TileSnapshot;
} {
    const onTile = vi.fn<(id: number) => void>();
    const tiles: HandTile[] = [
        { face: "1m", show: "face", state: "selectable", tileId: 0 },
        { face: "2m", show: "face", state: "selectable", tileId: 4 },
    ];
    renderHand(tiles, onTile, seat);
    const before = snapshotTiles(host);
    renderHand(tiles.toReversed(), onTile, seat);
    const after = snapshotTiles(host);
    const player = new BoardMotionPlayer(host);
    player.play(planTileMotion(before, after), before, after);
    return { onTile, player, target: after[1] };
}

export function recordAnimations(pauses: (element: HTMLElement) => boolean): void {
    vi.spyOn(HTMLElement.prototype, "animate").mockImplementation(function animateRecorded(
        this: HTMLElement,
        frames,
        options,
    ) {
        const animation = nativeAnimate.call(this, frames, options);
        void animation.finished.catch((error: unknown) => {
            expect(error).toMatchObject({ name: "AbortError" });
        });
        if (pauses(this)) {
            animation.pause();
        }
        animations.push(animation);
        return animation;
    });
}

function recordSeams(): void {
    vi.spyOn(SVGElement.prototype, "animate").mockImplementation(function animateSeam(
        this: SVGElement,
        frames,
        options,
    ) {
        const seam = nativeAnimate.call(this as unknown as HTMLElement, frames, options);
        void seam.finished.catch((error: unknown) => {
            expect(error).toMatchObject({ name: "AbortError" });
        });
        seams.push(seam);
        return seam;
    });
}

export function setUpBoardMotion(): void {
    host = document.createElement("div");
    document.body.append(host);
    animations = [];
    seams.length = 0;
    recordAnimations(() => true);
    recordSeams();
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
        function measureTile(this: HTMLElement) {
            return getBox(this);
        },
    );
}

export function tearDownBoardMotion(): void {
    render(nothing, host);
    host.remove();
    vi.restoreAllMocks();
    vi.useRealTimers();
}

export function targetOf(animation: Animation | undefined): Element | null | undefined {
    return animation?.effect instanceof KeyframeEffect ? animation.effect.target : undefined;
}
