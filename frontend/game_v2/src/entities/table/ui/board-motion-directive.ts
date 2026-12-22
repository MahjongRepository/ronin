import { nothing } from "lit-html";
import { AsyncDirective } from "lit-html/async-directive.js";
import { type ElementPart, type PartInfo, PartType, directive } from "lit-html/directive.js";

import { laidSticks, planHandHoles, planTileMotion } from "@/entities/table/lib/board-motion";
import {
    type BoardDisplayState,
    type BoardMotionCue,
    type BoardMotionPreview,
    type BoardNameplate,
} from "@/entities/table/model/board-types";

import { BoardMotionPlayer } from "./board-motion-player";
import { type TileSnapshot, snapshotPlaces, snapshotTiles } from "./board-motion-snapshot";
import { copyHeldCounts, wallCountShowing } from "./count-hold";

interface PendingMotion {
    readonly before: readonly TileSnapshot[];
    readonly enabled: boolean;
    readonly mode: BoardMotionCue["mode"] | undefined;
    readonly plates: readonly BoardNameplate[];
    readonly countsShown: ReadonlyMap<string, HTMLElement> | null;
    readonly opensRound: boolean;
}

interface BoardMotion {
    readonly cue: BoardMotionCue | undefined;
    readonly preview: BoardMotionPreview | undefined;
}

interface PriorRender {
    readonly cue: BoardMotionCue | undefined;
    readonly state: BoardDisplayState | null;
}

class AnimateBoard extends AsyncDirective {
    private board: HTMLElement | null = null;
    private state: BoardDisplayState | null = null;
    private cue: BoardMotionCue | undefined;
    private previewId: number | null = null;
    private queued: PendingMotion | null = null;
    private stickPlates: readonly BoardNameplate[] | null = null;
    private player: BoardMotionPlayer | null = null;
    private observer: ResizeObserver | null = null;
    private size = "";
    private renderVersion = 0;
    private animationsOn = true;

    constructor(info: PartInfo) {
        super(info);
        if (info.type !== PartType.ELEMENT) {
            throw new Error("animateBoard belongs on an element");
        }
    }

    render(
        _state: BoardDisplayState | null,
        _motion: BoardMotion,
        _animationsOn: boolean,
    ): typeof nothing {
        return nothing;
    }

    override update(
        part: ElementPart,
        [state, motion, animationsOn]: [BoardDisplayState | null, BoardMotion, boolean],
    ): typeof nothing {
        if (!(part.element instanceof HTMLElement)) {
            return nothing;
        }
        this.board = part.element;
        this.player ??= new BoardMotionPlayer(part.element);
        this.followSwitch(animationsOn);
        this.player.prepareRender();
        this.updateState(state, motion);
        this.finishRender();
        return nothing;
    }

    private followSwitch(animationsOn: boolean): void {
        if (this.animationsOn && !animationsOn) {
            this.cancel();
        }
        this.animationsOn = animationsOn;
    }

    private finishRender(): void {
        const version = ++this.renderVersion;
        queueMicrotask(() => this.flush(version));
    }

    private flush(version: number): void {
        if (
            version !== this.renderVersion ||
            !this.isConnected ||
            this.board?.isConnected !== true
        ) {
            return;
        }
        const frame = this.queued;
        const plates = this.stickPlates;
        this.queued = null;
        this.stickPlates = null;
        if (frame !== null) {
            this.animate(frame);
        } else if (plates !== null) {
            this.layNewSticks(plates);
        }
        this.player?.finishRender();
    }

    private updateState(state: BoardDisplayState | null, { cue, preview }: BoardMotion): void {
        const prior: PriorRender = { cue: this.cue, state: this.state };
        const priorPreview = this.previewId;
        this.state = state;
        this.cue = cue;
        this.previewId = preview?.id ?? null;
        if (priorPreview !== this.previewId) {
            this.followPreview(prior, priorPreview, preview?.outcome);
            return;
        }
        if (
            prior.state?.motionContext !== state?.motionContext ||
            prior.cue?.sequence !== cue?.sequence ||
            prior.cue?.mode !== cue?.mode
        ) {
            this.schedule(prior, false);
            return;
        }
        this.followStop(prior.state);
    }

    private followStop(previous: BoardDisplayState | null): void {
        const { cue, state } = this;
        if (
            previous === null ||
            state === null ||
            cue === undefined ||
            cue.mode === "reset" ||
            this.stickPlates !== null ||
            previous.motionRound !== state.motionRound
        ) {
            return;
        }
        this.stickPlates = previous.nameplates;
    }

    private followPreview(
        prior: PriorRender,
        priorPreview: number | null,
        outcome: BoardMotionPreview["outcome"] | undefined,
    ): void {
        if (priorPreview !== null && outcome !== "adopted") {
            this.queued = null;
            this.cancel();
            return;
        }
        this.schedule(prior, this.previewId !== null);
    }

    private advances(prior: PriorRender, entering: boolean): boolean {
        const { cue } = this;
        if (entering) {
            return true;
        }
        return (
            cue !== undefined &&
            cue.mode !== "reset" &&
            prior.cue !== undefined &&
            cue.sequence === prior.cue.sequence + 1
        );
    }

    private schedule(prior: PriorRender, entering: boolean): void {
        const { board, cue, state } = this;
        const previous = prior.state;
        this.observe();
        const enabled =
            state !== null &&
            previous !== null &&
            this.advances(prior, entering) &&
            previous.motionContext === state.motionContext &&
            this.canAnimate(board);
        const continuesRound = enabled && previous.motionRound === state.motionRound;
        if (!continuesRound || cue?.mode === "replay") {
            this.cancel();
        }
        const priorFrame = this.priorFrame(cue);
        const unlaidPlates = this.stickPlates;
        this.stickPlates = null;
        this.queued = {
            before: this.motionSources(board, continuesRound, priorFrame),
            countsShown:
                continuesRound && this.animationsOn ? this.countsShown(board, priorFrame) : null,
            enabled,
            mode: entering ? "step" : cue?.mode,
            opensRound: !continuesRound || priorFrame?.opensRound === true,
            plates: continuesRound
                ? (priorFrame?.plates ?? unlaidPlates ?? previous.nameplates)
                : (state?.nameplates ?? []),
        };
    }

    private countsShown(
        board: HTMLElement | null,
        priorFrame: PendingMotion | null,
    ): ReadonlyMap<string, HTMLElement> | null {
        if (priorFrame !== null) {
            return priorFrame.countsShown;
        }
        return board === null ? null : copyHeldCounts(board);
    }

    private priorFrame(cue: BoardMotionCue | undefined): PendingMotion | null {
        return cue?.mode !== "replay" && this.queued?.enabled === true ? this.queued : null;
    }

    private motionSources(
        board: HTMLElement | null,
        continuesRound: boolean,
        priorFrame: PendingMotion | null,
    ): readonly TileSnapshot[] {
        if (!continuesRound || board === null) {
            return [];
        }
        if (priorFrame !== null) {
            return priorFrame.before;
        }
        return this.animationsOn ? snapshotTiles(board) : snapshotPlaces(board);
    }

    private animate({
        before,
        countsShown,
        enabled,
        mode,
        opensRound,
        plates,
    }: PendingMotion): void {
        const { board, state } = this;
        if (!enabled || state === null || !this.canAnimate(board)) {
            return;
        }
        const after = snapshotPlaces(board);
        if (!this.animationsOn) {
            this.player?.play(planHandHoles(before, after), before, after);
            return;
        }
        const wallBeforeOpeningDraw = state.center.tilesRemaining + 1;
        this.player?.play(
            planTileMotion(before, after, mode),
            before,
            after,
            opensRound ? wallCountShowing(board, wallBeforeOpeningDraw) : countsShown,
        );
        this.player?.laySticks(laidSticks(plates, state.nameplates));
    }

    private layNewSticks(plates: readonly BoardNameplate[]): void {
        const { board, state } = this;
        if (state !== null && this.animationsOn && this.canAnimate(board)) {
            this.player?.laySticks(laidSticks(plates, state.nameplates));
        }
    }

    private canAnimate(board: HTMLElement | null): board is HTMLElement {
        return board !== null && typeof board.animate === "function";
    }

    private observe(): void {
        if (
            this.observer !== null ||
            this.board === null ||
            typeof ResizeObserver === "undefined"
        ) {
            return;
        }
        const box = this.board.getBoundingClientRect();
        this.size = `${box.width}:${box.height}`;
        this.observer = new ResizeObserver((entries) => {
            const rect = entries.at(-1)?.contentRect;
            if (rect === undefined) {
                return;
            }
            const next = `${rect.width}:${rect.height}`;
            if (this.size !== next) {
                this.size = next;
                this.cancel();
            }
        });
        this.observer.observe(this.board);
    }

    private readonly cancel = (): void => {
        this.player?.cancel();
    };

    protected override disconnected(): void {
        this.queued = null;
        this.stickPlates = null;
        this.cancel();
        this.observer?.disconnect();
        this.observer = null;
        this.cue = undefined;
        this.previewId = null;
    }
}

export const animateBoard = directive(AnimateBoard);
