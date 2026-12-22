import {
    BOARD_MOTION,
    type CourseStep,
    type MotionRect,
    type TileMotion,
    motionCourse,
    motionLength,
    releaseWait,
} from "@/entities/table/lib/board-motion";
import { SEAT_TURNS, type SeatPosition } from "@/entities/table/model/board-types";

import { type TileSite, type TileSnapshot } from "./board-motion-snapshot";

const PARTED_SLOT = "hand-tile--parted";

const CROSSING_SLOT = "hand-tile--crossing";

const SHIFT_TOLERANCE = 0.5;

/** How a reflowing slot moves: its start offset in its frame (px) and its timing. */
interface SlotShift {
    readonly delay: number;
    readonly duration: number;
    readonly across: number;
    readonly down: number;
}

interface TileReflow {
    readonly animation: Animation;
    readonly effect: KeyframeEffect;
    readonly shift: SlotShift;
    hand: HTMLElement | null;
    target: TileSite;
    visible: MotionRect;
}

interface ReleaseGroup {
    readonly members: Set<TileReflow>;
    readonly timer: ReturnType<typeof setTimeout>;
}

/** One played plan's pending releases, a group per wait before release, so the slots sharing one start together. */
export type SlotReleases = Map<number, ReleaseGroup>;

export interface ReflowScene {
    readonly after: ReadonlyMap<string, TileSnapshot>;
    readonly releases: SlotReleases;
}

/** How far a tile starts from its slot in its frame (px): the screen's offset of their centres, unscaled and turned. */
function localOffset(from: MotionRect, target: TileSnapshot): readonly [number, number] {
    const angle = (SEAT_TURNS[target.seat] * Math.PI) / 180;
    const dx =
        (from.left + from.width / 2 - target.rect.left - target.rect.width / 2) /
        target.scales.across;
    const dy =
        (from.top + from.height / 2 - target.rect.top - target.rect.height / 2) /
        target.scales.down;
    return [
        dx * Math.cos(angle) + dy * Math.sin(angle),
        dy * Math.cos(angle) - dx * Math.sin(angle),
    ];
}

function isOwnHandSlide(motion: TileMotion, target: TileSnapshot): boolean {
    return target.seat === "bottom" && target.region === "hand" && motion.kind === "close";
}

/** A slot's start offset; the own row only slides along, so a lift its destination was measured in is no offset. */
function slotOffset(
    motion: TileMotion,
    from: MotionRect,
    target: TileSnapshot,
): readonly [number, number] {
    const [across, down] = localOffset(from, target);
    return isOwnHandSlide(motion, target) ? [across, 0] : [across, down];
}

function reflowFrames(
    [localX, localY]: readonly [number, number],
    from: MotionRect,
    target: TileSnapshot,
): Keyframe[] {
    if (target.region === "melds" || target.region === "dora") {
        const scale = from.width / target.rect.width;
        return [
            { transform: `translate(${localX}px, ${localY}px) scale(${scale})` },
            { transform: "translate(0px, 0px) scale(1)" },
        ];
    }
    if (target.region === "discards") {
        return [
            { transform: `translate(${localX}px, ${localY}px)` },
            { transform: "translate(0px, 0px)" },
        ];
    }
    return [{ translate: `${localX}px ${localY}px` }, { translate: "0px 0px" }];
}

function handOf(tile: TileSite): HTMLElement | null {
    return tile.element.parentElement?.closest<HTMLElement>(".hand") ?? null;
}

function sameShift(first: SlotShift | undefined, second: SlotShift | undefined): boolean {
    if (first === undefined || second === undefined) {
        return first === second;
    }
    return (
        first.delay === second.delay &&
        first.duration === second.duration &&
        Math.abs(first.across - second.across) < SHIFT_TOLERANCE &&
        Math.abs(first.down - second.down) < SHIFT_TOLERANCE
    );
}

/**
 * The slots of a sliding hand whose covering neighbour (the next one down the screen) moves apart from them, so the
 * felt between them would show the end their covered body leaves out.
 */
function partedSlots(
    hand: HTMLElement,
    turn: number,
    shifts: ReadonlyMap<Element, SlotShift>,
): HTMLElement[] {
    const slots = [...hand.children].filter((slot) => slot instanceof HTMLElement);
    return slots.filter((slot, index) => {
        const cover = slots[turn === SEAT_TURNS.right ? index - 1 : index + 1];
        return cover !== undefined && !sameShift(shifts.get(slot), shifts.get(cover));
    });
}

function findPartedSlots(running: Iterable<TileReflow>): Set<HTMLElement> {
    const shifts = new Map<Element, SlotShift>();
    const hands = new Map<HTMLElement, number>();
    for (const { hand, shift, target } of running) {
        const slot = target.element.parentElement;
        if (hand !== null && slot !== null) {
            shifts.set(slot, shift);
            hands.set(hand, SEAT_TURNS[target.seat]);
        }
    }
    return new Set([...hands].flatMap(([hand, turn]) => partedSlots(hand, turn, shifts)));
}

/**
 * The viewer's hand slot that travels farther than every other moving one, so it passes its neighbours: a drawn tile
 * sorting into the row, which the later slots would otherwise paint over.
 */
function findCrossingSlots(running: Iterable<TileReflow>): Set<HTMLElement> {
    const [first, second] = [...running]
        .filter(({ target }) => target.seat === "bottom" && target.region === "hand")
        .map(({ shift, target }) => ({
            slot: target.element.parentElement,
            travel: Math.abs(shift.across),
        }))
        .toSorted((one, other) => other.travel - one.travel);
    if (first === undefined || first.travel - (second?.travel ?? 0) < SHIFT_TOLERANCE) {
        return new Set();
    }
    return new Set(first.slot === null ? [] : [first.slot]);
}

function remark(marked: Set<HTMLElement>, wanted: ReadonlySet<HTMLElement>, mark: string): void {
    for (const slot of marked) {
        if (!wanted.has(slot)) {
            slot.classList.remove(mark);
            marked.delete(slot);
        }
    }
    for (const slot of wanted) {
        slot.classList.add(mark);
        marked.add(slot);
    }
}

function isConcealedHandTile(tile: TileSite): boolean {
    return tile.region === "hand" && tile.concealed;
}

function handKeysOf(after: ReadonlyMap<string, TileSite>, seat: SeatPosition): ReadonlySet<string> {
    return new Set(
        [...after.values()]
            .filter((tile) => tile.seat === seat && tile.region === "hand")
            .map((tile) => tile.key),
    );
}

function sameKeys(first: ReadonlySet<string>, second: ReadonlySet<string>): boolean {
    return first.size === second.size && [...first].every((key) => second.has(key));
}

function courseFrames(course: readonly CourseStep[], [start, end]: Keyframe[]): Keyframe[] {
    return course.map(({ easing, offset, travelled }) => ({
        ...(travelled === 0 ? start : end),
        easing,
        offset,
    }));
}

function crossingFrames(
    course: readonly CourseStep[],
    [across, down]: readonly [number, number],
    lift: number,
): Keyframe[] {
    return course.map(({ easing, lifted = 0, offset, travelled }) => ({
        easing,
        offset,
        translate: `${across * (1 - travelled)}px ${down * (1 - travelled) - lift * lifted}px`,
    }));
}

function animateSlot(
    slot: HTMLElement,
    frames: Keyframe[],
    motion: TileMotion,
): { readonly animation: Animation; readonly effect: KeyframeEffect } {
    const animation = slot.animate(frames, {
        delay: 0,
        duration: motionLength(motion),
        easing: "linear",
        fill: "both",
    });
    if (!(animation.effect instanceof KeyframeEffect)) {
        animation.cancel();
        throw new Error("Tile reflow requires a keyframe effect");
    }
    if (motion.delay > 0) {
        animation.pause();
        animation.currentTime = 0;
    }
    return { animation, effect: animation.effect };
}

function startAt(animation: Animation, time: CSSNumberish | null): void {
    if (time === null) {
        animation.play();
        return;
    }
    animation.startTime = time;
}

export class TileReflowPlayer {
    private readonly running = new Map<string, TileReflow>();

    private readonly parted = new Set<HTMLElement>();

    private readonly crossing = new Set<HTMLElement>();

    private readonly holeHands = new Map<SeatPosition, ReadonlySet<string>>();

    private readonly releases = new Set<ReleaseGroup>();

    get suspended(): boolean {
        return [...this.running.values()].some(({ effect }) => effect.target === null);
    }

    slidingHands(): ReadonlySet<SeatPosition> {
        return new Set(
            [...this.running.values()]
                .filter(
                    ({ shift, target }) =>
                        shift.delay === 0 && target.region === "hand" && !target.concealed,
                )
                .map(({ target }) => target.seat),
        );
    }

    prepareRender(): void {
        const attached = [...this.running.values()].filter(({ effect }) => effect.target !== null);
        for (const active of attached) {
            active.visible = active.target.element.getBoundingClientRect();
        }
        for (const active of attached) {
            active.effect.target = null;
        }
    }

    source(tile: TileSnapshot): TileSnapshot {
        const active = this.running.get(tile.key);
        if (active === undefined) {
            return tile;
        }
        const scale = tile.rect.width > 0 ? active.visible.width / tile.rect.width : 1;
        return {
            ...tile,
            painted: active.visible,
            pose: {
                ...tile.pose,
                height: tile.pose.height * scale,
                width: tile.pose.width * scale,
            },
            rect: active.visible,
        };
    }

    reconcile(after: ReadonlyMap<string, TileSite>, plan: readonly TileMotion[]): void {
        this.endChangedHoles(after);
        const changing = new Set(plan.map((motion) => motion.target));
        for (const [key, active] of this.running) {
            this.rebind(key, active, changing.has(key) ? undefined : after.get(key));
        }
        this.markSlots();
    }

    private endChangedHoles(after: ReadonlyMap<string, TileSite>): void {
        for (const [seat, keys] of this.holeHands) {
            if (!sameKeys(keys, handKeysOf(after, seat))) {
                for (const [key, active] of this.running) {
                    if (active.target.seat === seat && isConcealedHandTile(active.target)) {
                        this.stop(key);
                    }
                }
                this.holeHands.delete(seat);
            }
        }
    }

    private rebind(key: string, active: TileReflow, next: TileSite | undefined): void {
        if (next === undefined) {
            this.stop(key);
            return;
        }
        active.target = next;
        active.hand = handOf(next);
        active.effect.target = next.element.parentElement;
    }

    play(motion: TileMotion, from: MotionRect, { after, releases }: ReflowScene): void {
        const target = after.get(motion.target);
        const slot = target?.element.parentElement ?? null;
        if (target === undefined || slot === null) {
            return;
        }
        if (motion.delay > 0) {
            this.keepHoleHand(target, after);
        }
        const offset = slotOffset(motion, from, target);
        const course = motionCourse(motion, target.region);
        const frames =
            motion.crossesRow === true
                ? crossingFrames(course, offset, target.rect.height * BOARD_MOTION.crossingLift)
                : courseFrames(course, reflowFrames(offset, from, target));
        const { animation, effect } = animateSlot(slot, frames, motion);
        this.track(
            motion,
            {
                animation,
                effect,
                hand: handOf(target),
                shift: {
                    across: offset[0],
                    delay: motion.delay,
                    down: offset[1],
                    duration: motion.duration,
                },
                target,
                visible: from,
            },
            releases,
        );
    }

    private track(motion: TileMotion, active: TileReflow, releases: SlotReleases): void {
        const { key } = active.target;
        this.running.set(key, active);
        if (active.shift.delay > 0) {
            this.releaseGroup(releases, releaseWait(motion)).members.add(active);
        }
        this.markSlots();
        active.animation.onfinish = () => {
            this.stop(key);
            this.markSlots();
        };
    }

    private releaseGroup(releases: SlotReleases, wait: number): ReleaseGroup {
        const pending = releases.get(wait);
        if (pending !== undefined) {
            return pending;
        }
        const group: ReleaseGroup = {
            members: new Set(),
            timer: setTimeout(() => this.release(group), wait),
        };
        releases.set(wait, group);
        this.releases.add(group);
        return group;
    }

    releaseHand(seat: SeatPosition): void {
        const releasedAt = document.timeline.currentTime;
        for (const active of this.running.values()) {
            const { animation, shift, target } = active;
            if (shift.delay > 0 && target.seat === seat && target.region === "hand") {
                this.leaveRelease(active);
                if (animation.playState === "paused") {
                    startAt(animation, releasedAt);
                }
            }
        }
    }

    private release(group: ReleaseGroup): void {
        this.releases.delete(group);
        const releasedAt = document.timeline.currentTime;
        for (const member of group.members) {
            if (this.running.get(member.target.key) === member) {
                startAt(member.animation, releasedAt);
            }
        }
        group.members.clear();
    }

    private keepHoleHand(target: TileSnapshot, after: ReadonlyMap<string, TileSnapshot>): void {
        if (isConcealedHandTile(target) && !this.holeHands.has(target.seat)) {
            this.holeHands.set(target.seat, handKeysOf(after, target.seat));
        }
    }

    private stop(key: string): void {
        const active = this.running.get(key);
        if (active !== undefined) {
            active.animation.onfinish = null;
            active.animation.cancel();
            this.running.delete(key);
            this.leaveRelease(active);
        }
    }

    private leaveRelease(active: TileReflow): void {
        for (const group of this.releases) {
            if (group.members.delete(active) && group.members.size === 0) {
                clearTimeout(group.timer);
                this.releases.delete(group);
            }
        }
    }

    cancel(): void {
        for (const key of this.running.keys()) {
            this.stop(key);
        }
        for (const group of this.releases) {
            clearTimeout(group.timer);
        }
        this.releases.clear();
        this.holeHands.clear();
        this.markSlots();
    }

    private markSlots(): void {
        remark(this.parted, findPartedSlots(this.running.values()), PARTED_SLOT);
        remark(this.crossing, findCrossingSlots(this.running.values()), CROSSING_SLOT);
    }
}
