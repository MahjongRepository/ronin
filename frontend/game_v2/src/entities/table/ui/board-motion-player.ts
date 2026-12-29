import {
    BOARD_MOTION,
    type MotionRect,
    type TileMotion,
    flightCourse,
    gatherLength,
    holdLeft,
    isSetAside,
    resizeLeft,
    stickCourse,
    stickRest,
} from "@/entities/table/lib/board-motion";
import { type SeatPosition } from "@/entities/table/model/board-types";
import { DRAWN_SLOT_CLASS } from "@/entities/tile";

import {
    type TilePose,
    type TileSnapshot,
    flightImage,
    locateTiles,
} from "./board-motion-snapshot";
import { type CallGather, announceCallGather } from "./call-gather";
import { ControlsHold } from "./controls-hold";
import { CountHold } from "./count-hold";
import { TileHoldPlayer } from "./tile-hold-player";
import { type ReflowScene, TileReflowPlayer } from "./tile-reflow-player";
import { TileRevealPlayer } from "./tile-reveal-player";

interface Flight {
    readonly fromPose: TilePose;
    readonly toPose: TilePose;
    readonly from: MotionRect;
    readonly to: MotionRect;
    readonly board: MotionRect;
    readonly motion: TileMotion;
}

interface Scene extends ReflowScene {
    readonly before: ReadonlyMap<string, TileSnapshot>;
    readonly box: MotionRect;
    readonly images: ReadonlyMap<string, HTMLElement>;
    readonly sliding: ReadonlySet<SeatPosition>;
}

function createFlight(motion: TileMotion, scene: Scene, target: TileSnapshot): Flight | null {
    const source = motion.source === null ? undefined : scene.before.get(motion.source);
    if (source === undefined) {
        return null;
    }
    return {
        board: scene.box,
        from: target.latest ? source.rect : source.painted,
        fromPose: source.pose,
        motion,
        to: target.painted,
        toPose: target.pose,
    };
}

function flightFrames(flight: Flight, region: TileSnapshot["region"]): Keyframe[] {
    const { from, fromPose, to, toPose } = flight;
    const resized = toPose.width > 0 ? fromPose.width / toPose.width - 1 : 0;
    const deltaX = from.left + from.width / 2 - to.left - to.width / 2;
    const deltaY = from.top + from.height / 2 - to.top - to.height / 2;
    return flightCourse(flight.motion, region).map(({ easing, offset, travelled }) => ({
        easing,
        offset,
        scale: 1 + resized * resizeLeft(travelled),
        translate: `${deltaX * (1 - travelled)}px ${deltaY * (1 - travelled)}px`,
    }));
}

function flightImages(
    plan: readonly TileMotion[],
    targets: ReadonlyMap<string, TileSnapshot>,
): ReadonlyMap<string, HTMLElement> {
    return new Map(
        plan.flatMap(({ kind, target }) => {
            const tile = kind === "flight" ? targets.get(target) : undefined;
            return tile === undefined ? [] : [[target, flightImage(tile)] as const];
        }),
    );
}

function placeImage({ board, to }: Flight, image: HTMLElement): void {
    Object.assign(image.style, {
        left: `${to.left + to.width / 2 - board.left}px`,
        top: `${to.top + to.height / 2 - board.top}px`,
    });
    image.style.setProperty("--motion-across", `${to.width}px`);
    image.style.setProperty("--motion-down", `${to.height}px`);
}

function stickFrames(stick: HTMLElement, rest: number): Keyframe[] {
    const rise = stick.offsetHeight * BOARD_MOTION.stickDropHeights;
    return stickCourse(rest).map(({ easing, offset, travelled }) => ({
        easing,
        offset,
        opacity: travelled,
        translate: `0 ${-rise * (1 - travelled)}px`,
    }));
}

function hasSamePose(from: TilePose, to: TilePose): boolean {
    return (
        Math.abs(from.width - to.width) < 0.5 &&
        Math.abs(from.height - to.height) < 0.5 &&
        (from.angle - to.angle) % 360 === 0 &&
        from.standing === to.standing &&
        from.lying === to.lying
    );
}

function handsClosingNow(plan: readonly TileMotion[], { after }: Scene): ReadonlySet<SeatPosition> {
    return new Set(
        plan.flatMap(({ delay, kind, target }) => {
            const seat = after.get(target)?.seat;
            return kind === "close" && delay === 0 && seat !== undefined ? [seat] : [];
        }),
    );
}

interface RunningTile {
    readonly rect: MotionRect;
    readonly animation: Animation;
    target: HTMLElement;
}

interface RunningSprite {
    readonly key: string;
    readonly region: TileSnapshot["region"];
    readonly animation: Animation;
    readonly image: HTMLElement;
}

function sameRect(first: MotionRect, second: MotionRect): boolean {
    return (
        Math.abs(first.left - second.left) < 0.5 &&
        Math.abs(first.top - second.top) < 0.5 &&
        Math.abs(first.width - second.width) < 0.5 &&
        Math.abs(first.height - second.height) < 0.5
    );
}

/** The slot each hidden destination marked as landing, kept so a tile a render swaps out still clears its slot. */
const landingSlots = new WeakMap<HTMLElement, HTMLElement>();

function showDestination(target: HTMLElement): void {
    target.style.removeProperty("visibility");
    (landingSlots.get(target) ?? target.parentElement)?.removeAttribute("data-landing");
    landingSlots.delete(target);
}

function hideDestination(target: HTMLElement): void {
    target.style.visibility = "hidden";
    const slot = target.parentElement;
    if (slot !== null) {
        slot.setAttribute("data-landing", "");
        landingSlots.set(target, slot);
    }
}

export class BoardMotionPlayer {
    private readonly board: HTMLElement;
    private layer: HTMLElement | null = null;
    private readonly hold = new TileHoldPlayer();
    private readonly counts = new CountHold();
    private readonly controls = new ControlsHold();
    private readonly reflow = new TileReflowPlayer();
    private readonly reveal = new TileRevealPlayer();
    private readonly sprites = new Set<RunningSprite>();
    private readonly running = new Map<string, RunningTile>();
    private readonly sticks = new Map<Animation, { readonly rest: number }>();
    private discardLandingAt: number | null = null;
    private gatheredAt: number | null = null;
    private gather: CallGather | null = null;

    constructor(board: HTMLElement) {
        this.board = board;
    }

    play(
        plan: readonly TileMotion[],
        before: readonly TileSnapshot[],
        after: readonly TileSnapshot[],
        countsShown: ReadonlyMap<string, HTMLElement> | null = null,
    ): void {
        const box = this.board.getBoundingClientRect();
        if (box.width === 0 || box.height === 0) {
            this.cancel();
            return;
        }
        const scene = { ...this.sceneOf(plan, before, after), box };
        this.hold.cancel();
        this.counts.cancel();
        this.reconcile(scene.after, plan);
        this.reflow.reconcile(scene.after, plan);
        this.reveal.reconcile(scene.after, plan);
        this.followGather(plan, after);
        const drawShowsIn = this.playPlan(plan, scene);
        if (countsShown !== null) {
            this.counts.play(this.board, countsShown, drawShowsIn);
        }
    }

    private followGather(plan: readonly TileMotion[], after: readonly TileSnapshot[]): void {
        const settlesIn = gatherLength(plan, after);
        if (settlesIn === 0) {
            return;
        }
        const regions = new Map(after.map(({ key, region }) => [key, region]));
        const laid = plan.filter(
            ({ kind, target }) => kind === "flight" && isSetAside(regions.get(target)),
        );
        this.settleGather({
            clacks: laid.some(({ target }) => regions.get(target) === "norths"),
            landsIn: Math.max(...laid.map(({ duration }) => duration)),
            settlesIn,
        });
    }

    private settleGather(gather: CallGather): void {
        this.gather = gather;
        this.gatheredAt = performance.now() + gather.settlesIn;
        announceCallGather(this.board, gather);
    }

    laySticks(positions: readonly SeatPosition[]): void {
        for (const position of positions) {
            const stick = this.board.querySelector<HTMLElement>(
                `.board-center__seat--${position} > .board-center__riichi`,
            );
            if (stick !== null) {
                this.layStick(stick);
            }
        }
    }

    private layStick(stick: HTMLElement): void {
        const rest = stickRest(this.remainingHold(0));
        const animation = stick.animate(stickFrames(stick, rest), {
            duration: BOARD_MOTION.stickDrop + rest,
            easing: "linear",
            fill: "both",
        });
        this.sticks.set(animation, { rest });
        animation.onfinish = () => {
            this.sticks.delete(animation);
            animation.cancel();
        };
    }

    private sceneOf(
        plan: readonly TileMotion[],
        before: readonly TileSnapshot[],
        after: readonly TileSnapshot[],
    ): Omit<Scene, "box"> {
        const targets = new Map(after.map((tile) => [tile.key, tile]));
        return {
            after: targets,
            before: this.currentSources(before),
            images: flightImages(plan, targets),
            releases: new Map(),
            sliding: this.reflow.slidingHands(),
        };
    }

    /** Play the plan; returns how long until its held draws show, 0 when none is hidden. */
    private playPlan(plan: readonly TileMotion[], scene: Scene): number {
        const returnDelay = this.remainingHold(BOARD_MOTION.returnHold);
        for (const seat of handsClosingNow(plan, scene)) {
            this.reflow.releaseHand(seat);
        }
        for (const motion of plan.filter(({ kind }) => kind !== "hold" && kind !== "reveal")) {
            this.playTile(
                motion.kind === "return"
                    ? { ...motion, delay: returnDelay }
                    : this.finishSlide(motion, scene),
                scene,
            );
        }
        const settlesIn = this.remainingHold(BOARD_MOTION.drawHold);
        for (const motion of plan.filter(({ kind }) => kind === "reveal")) {
            this.playTile({ ...motion, delay: motion.delay + settlesIn }, scene);
        }
        return Math.max(
            0,
            ...plan
                .filter(({ kind }) => kind === "hold")
                .map((motion) => this.playHold(motion, scene)),
        );
    }

    private finishSlide(motion: TileMotion, { after, sliding }: Scene): TileMotion {
        const seat = after.get(motion.target)?.seat;
        return motion.kind === "close" && seat !== undefined && sliding.has(seat)
            ? { ...motion, delay: 0 }
            : motion;
    }

    private remainingHold(afterLanding: number): number {
        return holdLeft(this.discardLandingAt, afterLanding, performance.now());
    }

    private currentSources(before: readonly TileSnapshot[]): ReadonlyMap<string, TileSnapshot> {
        return new Map(
            before.map((tile) => [
                tile.key,
                this.running.has(tile.key) ? tile : this.reflow.source(tile),
            ]),
        );
    }

    private reconcile(after: ReadonlyMap<string, TileSnapshot>, plan: readonly TileMotion[]): void {
        const changing = new Set(
            plan.filter(({ kind }) => kind !== "return").map((motion) => motion.target),
        );
        for (const active of this.running.values()) {
            showDestination(active.target);
        }
        for (const [key, active] of this.running) {
            const next = after.get(key);
            if (next === undefined || changing.has(key) || !sameRect(active.rect, next.rect)) {
                this.landTile(key);
            } else {
                active.target = next.element;
                hideDestination(next.element);
            }
        }
    }

    private landTile(key: string): void {
        this.running.delete(key);
        for (const sprite of this.sprites) {
            if (sprite.key === key) {
                sprite.animation.onfinish = null;
                sprite.animation.cancel();
                sprite.image.remove();
                this.sprites.delete(sprite);
            }
        }
        this.removeIdleLayer();
    }

    private removeIdleLayer(): void {
        if (this.sprites.size === 0) {
            this.layer?.remove();
            this.layer = null;
        }
    }

    private createLayer(): HTMLElement {
        if (this.layer !== null) {
            return this.layer;
        }
        const layer = document.createElement("div");
        layer.className = "board-motion";
        layer.setAttribute("aria-hidden", "true");
        this.board.append(layer);
        this.layer = layer;
        return layer;
    }

    private playTile(motion: TileMotion, scene: Scene): void {
        const target = scene.after.get(motion.target);
        if (target === undefined) {
            return;
        }
        if (motion.kind === "reveal") {
            this.playReveal(motion, scene, target);
            return;
        }
        const flight = createFlight(motion, scene, target);
        if (flight !== null) {
            this.playMove(flight, target, scene);
        }
    }

    private playHold(motion: TileMotion, scene: Scene): number {
        const target = scene.after.get(motion.target);
        if (target === undefined) {
            return 0;
        }
        const ms = Math.max(
            motion.delay,
            this.remainingHold(BOARD_MOTION.drawHold),
            holdLeft(this.gatheredAt, 0, performance.now()),
        );
        if (ms > 0 || motion.duration > 0) {
            this.hold.play(motion.target, target.element, { cue: motion.duration, ms });
        }
        return ms;
    }

    private playMove(flight: Flight, target: TileSnapshot, scene: Scene): void {
        const image = scene.images.get(flight.motion.target);
        if (image !== undefined) {
            this.playFlight(flight, target, image);
            return;
        }
        if (
            target.region === "hand" ||
            ((target.region === "melds" || target.region === "dora") &&
                (flight.fromPose.angle - flight.toPose.angle) % 360 === 0) ||
            (target.region === "discards" && hasSamePose(flight.fromPose, flight.toPose))
        ) {
            this.reflow.play(flight.motion, flight.from, scene);
        }
    }

    private playReveal(motion: TileMotion, scene: Scene, target: TileSnapshot): void {
        const source = motion.source === null ? undefined : scene.before.get(motion.source);
        if (source !== undefined) {
            this.reveal.play(motion, source, target);
        }
    }

    private playFlight(flight: Flight, target: TileSnapshot, image: HTMLElement): void {
        const { motion } = flight;
        hideDestination(target.element);
        placeImage(flight, image);
        image.style.zIndex = target.element.parentElement?.style.zIndex ?? "";
        this.running.set(motion.target, {
            animation: this.playSprite(
                motion,
                image,
                flightFrames(flight, target.region),
                target.region,
            ),
            rect: target.rect,
            target: target.element,
        });
        if (target.region === "discards") {
            this.discardLandingAt = performance.now() + motion.delay + BOARD_MOTION.landing;
        }
    }

    private playSprite(
        motion: TileMotion,
        image: HTMLElement,
        frames: Keyframe[],
        region: TileSnapshot["region"],
    ): Animation {
        this.createLayer().append(image);
        const animation = image.animate(frames, {
            delay: motion.delay,
            duration: motion.duration,
            easing: "linear",
            fill: "both",
        });
        const sprite = { animation, image, key: motion.target, region };
        this.sprites.add(sprite);
        animation.onfinish = () => this.finish(sprite);
        requestAnimationFrame(() => this.restartLateFlight(sprite));
        return animation;
    }

    private restartLateFlight(sprite: RunningSprite): void {
        const elapsed = Number(sprite.animation.currentTime ?? 0);
        if (!this.sprites.has(sprite) || elapsed <= BOARD_MOTION.lateStart) {
            return;
        }
        sprite.animation.startTime = document.timeline.currentTime;
        if (sprite.region === "discards" && this.discardLandingAt !== null) {
            this.discardLandingAt += elapsed;
            this.restartSticksLaidWithin(elapsed);
        }
        if (isSetAside(sprite.region) && this.gather !== null) {
            this.settleGather(this.gather);
            this.hold.extend(this.gather.settlesIn);
            this.counts.extend(this.gather.settlesIn);
        }
        this.controls.follow(this.board, this.tileShowsIn());
    }

    /** How long until the tile a decision is about shows: the viewer's held draw, or the last tile still in flight. */
    private tileShowsIn(): number {
        const draw = this.board.querySelector(`[data-area="bottom-hand"] .${DRAWN_SLOT_CLASS}`);
        const flights = [...this.sprites].map(
            ({ animation }) =>
                Number(animation.effect?.getComputedTiming().endTime ?? 0) -
                Number(animation.currentTime ?? 0),
        );
        return Math.max(0, draw === null ? 0 : this.hold.showsIn(draw), ...flights);
    }

    private restartSticksLaidWithin(elapsed: number): void {
        const landingAt = Number(document.timeline.currentTime ?? 0) + BOARD_MOTION.landing;
        for (const [stick, { rest }] of this.sticks) {
            if (Number(stick.currentTime ?? 0) <= elapsed) {
                stick.startTime = landingAt - rest;
            }
        }
    }

    prepareRender(): void {
        this.hold.prepareRender();
        this.reveal.prepareRender();
        this.reflow.prepareRender();
    }

    finishRender(): void {
        if (this.reflow.suspended || this.reveal.suspended || this.hold.suspended) {
            const after = new Map(locateTiles(this.board).map((tile) => [tile.key, tile]));
            this.reflow.reconcile(after, []);
            this.reveal.reconcile(after, []);
            this.hold.reconcile(after);
        }
        this.controls.follow(this.board, this.tileShowsIn());
    }

    private finish(sprite: RunningSprite): void {
        this.sprites.delete(sprite);
        sprite.animation.cancel();
        sprite.image.remove();
        const active = this.running.get(sprite.key);
        if (active?.animation === sprite.animation) {
            showDestination(active.target);
            this.running.delete(sprite.key);
        }
        this.removeIdleLayer();
    }

    cancel(): void {
        this.hold.cancel();
        this.counts.cancel();
        this.controls.reveal();
        this.discardLandingAt = null;
        this.gather = null;
        if (this.gatheredAt !== null) {
            this.gatheredAt = null;
            announceCallGather(this.board, { clacks: false, landsIn: 0, settlesIn: 0 });
        }
        this.reveal.cancel();
        this.reflow.cancel();
        this.cancelFlights();
        this.cancelSticks();
    }

    private cancelSticks(): void {
        for (const animation of this.sticks.keys()) {
            animation.onfinish = null;
            animation.cancel();
        }
        this.sticks.clear();
    }

    private cancelFlights(): void {
        for (const { animation } of this.sprites) {
            animation.onfinish = null;
            animation.cancel();
        }
        for (const active of this.running.values()) {
            showDestination(active.target);
        }
        this.sprites.clear();
        this.running.clear();
        this.layer?.remove();
        this.layer = null;
    }
}
