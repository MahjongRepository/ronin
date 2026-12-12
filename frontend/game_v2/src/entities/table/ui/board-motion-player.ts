import { BOARD_MOTION, type MotionRect, type TileMotion } from "@/entities/table/lib/board-motion";

import {
    type TilePose,
    type TileSnapshot,
    flightImage,
    snapshotPlaces,
} from "./board-motion-snapshot";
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

const FLIGHT_ACCELERATION = 0.35;
const FLIGHT_BRAKE = 0.15;
const FLIGHT_CRUISE = 1 - FLIGHT_ACCELERATION - FLIGHT_BRAKE;
const FLIGHT_SPEED = 1 / (FLIGHT_ACCELERATION / 2 + FLIGHT_CRUISE + FLIGHT_BRAKE / 2);

function flightPose({ from, to }: Flight, travelled: number): Keyframe {
    const deltaX = from.left + from.width / 2 - to.left - to.width / 2;
    const deltaY = from.top + from.height / 2 - to.top - to.height / 2;
    return { translate: `${deltaX * (1 - travelled)}px ${deltaY * (1 - travelled)}px` };
}

function riverFrames(flight: Flight): Keyframe[] {
    const accelerated = (FLIGHT_SPEED * FLIGHT_ACCELERATION) / 2;
    const cruised = accelerated + FLIGHT_SPEED * FLIGHT_CRUISE;
    return [
        { ...flightPose(flight, 0), easing: "cubic-bezier(0.333, 0, 0.667, 0.333)", offset: 0 },
        { ...flightPose(flight, accelerated), easing: "linear", offset: FLIGHT_ACCELERATION },
        {
            ...flightPose(flight, cruised),
            easing: "cubic-bezier(0.333, 0.667, 0.667, 1)",
            offset: 1 - FLIGHT_BRAKE,
        },
        { ...flightPose(flight, 1), offset: 1 },
    ];
}

function flightFrames(flight: Flight, intoRiver: boolean): Keyframe[] {
    return intoRiver ? riverFrames(flight) : [flightPose(flight, 0), flightPose(flight, 1)];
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

function hasSamePose(from: TilePose, to: TilePose): boolean {
    return (
        Math.abs(from.width - to.width) < 0.5 &&
        Math.abs(from.height - to.height) < 0.5 &&
        (from.angle - to.angle) % 360 === 0 &&
        from.standing === to.standing &&
        from.lying === to.lying
    );
}

interface RunningTile {
    readonly rect: MotionRect;
    readonly animation: Animation;
    target: HTMLElement;
}

interface RunningSprite {
    readonly key: string;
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
    private readonly reflow = new TileReflowPlayer();
    private readonly reveal = new TileRevealPlayer();
    private readonly sprites = new Set<RunningSprite>();
    private readonly running = new Map<string, RunningTile>();
    private discardLandingAt: number | null = null;

    constructor(board: HTMLElement) {
        this.board = board;
    }

    play(
        plan: readonly TileMotion[],
        before: readonly TileSnapshot[],
        after: readonly TileSnapshot[],
    ): void {
        const box = this.board.getBoundingClientRect();
        if (box.width === 0 || box.height === 0) {
            this.cancel();
            return;
        }
        const scene = { ...this.sceneOf(plan, before, after), box };
        this.hold.cancel();
        this.reconcile(scene.after, plan);
        this.reflow.reconcile(scene.after, plan);
        this.reveal.reconcile(scene.after, plan);
        this.playPlan(plan, scene);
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
        };
    }

    private playPlan(plan: readonly TileMotion[], scene: Scene): void {
        const returnDelay = this.remainingHold(BOARD_MOTION.returnHold);
        for (const motion of plan.filter(({ kind }) => kind !== "hold")) {
            this.playTile(
                motion.kind === "return" ? { ...motion, delay: returnDelay } : motion,
                scene,
            );
        }
        for (const motion of plan.filter(({ kind }) => kind === "hold")) {
            this.playHold(motion, scene);
        }
    }

    private remainingHold(afterLanding: number): number {
        return this.discardLandingAt === null
            ? 0
            : Math.max(0, this.discardLandingAt + afterLanding - performance.now());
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

    private playHold(motion: TileMotion, scene: Scene): void {
        const target = scene.after.get(motion.target);
        if (target === undefined) {
            return;
        }
        const ms = Math.max(motion.delay, this.remainingHold(BOARD_MOTION.drawHold));
        if (ms > 0) {
            this.hold.play(motion.target, target.element, ms);
        }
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
        const intoRiver = target.region === "discards";
        this.running.set(motion.target, {
            animation: this.playSprite(motion, image, flightFrames(flight, intoRiver)),
            rect: target.rect,
            target: target.element,
        });
        if (intoRiver) {
            this.discardLandingAt = performance.now() + motion.delay + BOARD_MOTION.landing;
        }
    }

    private playSprite(motion: TileMotion, image: HTMLElement, frames: Keyframe[]): Animation {
        this.createLayer().append(image);
        const animation = image.animate(frames, {
            delay: motion.delay,
            duration: motion.duration,
            easing: "linear",
            fill: "both",
        });
        const sprite = { animation, image, key: motion.target };
        this.sprites.add(sprite);
        animation.onfinish = () => this.finish(sprite);
        return animation;
    }

    prepareRender(): void {
        this.hold.prepareRender();
        this.reveal.prepareRender();
        this.reflow.prepareRender();
    }

    finishRender(): void {
        if (this.reflow.suspended || this.reveal.suspended || this.hold.suspended) {
            const after = new Map(snapshotPlaces(this.board).map((tile) => [tile.key, tile]));
            this.reflow.reconcile(after, []);
            this.reveal.reconcile(after, []);
            this.hold.reconcile(after);
        }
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
        this.discardLandingAt = null;
        this.reveal.cancel();
        this.reflow.cancel();
        this.cancelFlights();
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
