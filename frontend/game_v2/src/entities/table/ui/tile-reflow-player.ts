import {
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

const CLOSING_SLOT = "hand-tile--closing";

const COVERED_BODY = ".tile-back .tile__apart + use";

const SEAM_APPROACH = 60;

const SHIFT_TOLERANCE = 0.5;

const TUCK_IN = 0.9;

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
    readonly length: number;
    readonly passesNext: boolean;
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
    readonly before: ReadonlyMap<string, TileSnapshot>;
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

interface HandPose {
    readonly concealed: boolean;
    readonly turn: number;
}

/**
 * The slots of a sliding hand that move apart from the neighbour their resting body is drawn against, so the felt
 * between them would show it: a back's covering neighbour, the next one down the screen, hides the end that body leaves
 * out, and a face-up tile's neighbour above lies against its square top.
 */
function partedSlots(
    hand: HTMLElement,
    { concealed, turn }: HandPose,
    shifts: ReadonlyMap<Element, SlotShift>,
): HTMLElement[] {
    const towardNeighbour = (turn === SEAT_TURNS.right) === concealed ? -1 : 1;
    const slots = [...hand.children].filter((slot) => slot instanceof HTMLElement);
    return slots.filter((slot, index) => {
        const neighbour = slots[index + towardNeighbour];
        return neighbour !== undefined && !sameShift(shifts.get(slot), shifts.get(neighbour));
    });
}

function findPartedSlots(running: Iterable<TileReflow>): Set<HTMLElement> {
    const shifts = new Map<Element, SlotShift>();
    const hands = new Map<HTMLElement, HandPose>();
    for (const { hand, shift, target } of running) {
        const slot = target.element.parentElement;
        if (hand !== null && slot !== null) {
            shifts.set(slot, shift);
            hands.set(hand, { concealed: target.concealed, turn: SEAT_TURNS[target.seat] });
        }
    }
    return new Set([...hands].flatMap(([hand, pose]) => partedSlots(hand, pose, shifts)));
}

interface Seam {
    readonly animation: Animation | null;
    readonly slide: TileReflow;
}

/** The parted slots of the closed hands already sliding shut, each with a slide of its hand, whose clock they share. */
function findClosingSlots(
    sliding: Iterable<TileReflow>,
    parted: ReadonlySet<HTMLElement>,
): Map<HTMLElement, TileReflow> {
    const slides = new Map<Element | null, TileReflow>();
    for (const slide of sliding) {
        if (slide.target.concealed && slide.shift.duration > 0) {
            slides.set(slide.hand, slide);
        }
    }
    return new Map(
        [...parted].flatMap((slot) => {
            const slide = slides.get(slot.parentElement);
            return slide === undefined ? [] : [[slot, slide] as const];
        }),
    );
}

/**
 * Draw a covered back's contact line in over the end of its hand's slide, so the line is whole as the neighbour lands
 * rather than appearing with the landing. It runs on the slide's own start time: a clock of its own would start with the
 * next frame and be cut short by the landing.
 */
function drawSeamIn(slot: HTMLElement, { animation, length }: TileReflow): Animation | null {
    const body = slot.querySelector(COVERED_BODY);
    if (body === null) {
        return null;
    }
    const seam = body.animate(
        [
            { offset: 0, opacity: 0 },
            { offset: Math.max(0, 1 - SEAM_APPROACH / length), opacity: 0 },
            { offset: 1, opacity: 1 },
        ],
        { duration: length, fill: "both" },
    );
    if (animation.startTime !== null) {
        seam.startTime = animation.startTime;
    }
    return seam;
}

/**
 * Whether a face-up tile starts over the slot after it, as a drawn tile sorting in does: the later slots paint over it
 * unless it is raised for the slide. A tile closing a gap keeps its place in the row, and raised it would paint its
 * edge or its shadow over a resting neighbour.
 */
function startsOverNextSlot(
    target: TileSnapshot,
    across: number,
    { after, before }: ReflowScene,
): boolean {
    const nextSlot = target.element.parentElement?.nextElementSibling ?? null;
    if (target.region !== "hand" || target.concealed || nextSlot === null) {
        return false;
    }
    const next = [...after.values()].find(({ element }) => element.parentElement === nextSlot);
    const nextFrom = next === undefined ? undefined : before.get(next.key);
    const nextAcross =
        next === undefined || nextFrom === undefined ? 0 : localOffset(nextFrom.rect, next)[0];
    return across > SHIFT_TOLERANCE && across - nextAcross > SHIFT_TOLERANCE;
}

const RAISED_BY_MARK: ReadonlySet<SeatPosition> = new Set(["bottom", "top"]);

function findCrossingSlots(sliding: Iterable<TileReflow>): Set<HTMLElement> {
    return new Set(
        [...sliding].flatMap(({ passesNext, target }) => {
            const slot = target.element.parentElement;
            return passesNext && RAISED_BY_MARK.has(target.seat) && slot !== null ? [slot] : [];
        }),
    );
}

/**
 * The left hand's tiles overlap, so a raised one would keep its edge over the next tile until the slide ends and lose it
 * in one frame: it goes under that tile while still moving. The right hand's own paint order needs no raise.
 */
function tuckInFrames({ seat }: TileSite, passesNext: boolean): Keyframe[] {
    if (seat !== "left" || !passesNext) {
        return [];
    }
    return [
        { offset: 0, zIndex: "1" },
        { easing: "step-start", offset: TUCK_IN, zIndex: "1" },
        { offset: 1, zIndex: "0" },
    ];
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

    private readonly closing = new Set<HTMLElement>();

    private readonly seams = new Map<HTMLElement, Seam>();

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

    play(motion: TileMotion, from: MotionRect, scene: ReflowScene): void {
        const { after, releases } = scene;
        const target = after.get(motion.target);
        const slot = target?.element.parentElement ?? null;
        if (target === undefined || slot === null) {
            return;
        }
        if (motion.delay > 0) {
            this.keepHoleHand(target, after);
        }
        const offset = slotOffset(motion, from, target);
        const passesNext = startsOverNextSlot(target, offset[0], scene);
        const frames = [
            ...courseFrames(
                motionCourse(motion, target.region),
                reflowFrames(offset, from, target),
            ),
            ...tuckInFrames(target, passesNext),
        ].toSorted((one, other) => Number(one.offset) - Number(other.offset));
        const { animation, effect } = animateSlot(slot, frames, motion);
        this.track(
            motion,
            {
                animation,
                effect,
                hand: handOf(target),
                length: motionLength(motion),
                passesNext,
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
        this.markSlots();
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
        this.markSlots();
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
        const waiting = [...this.releases];
        const sliding = [...this.running.values()].filter(
            (active) => !waiting.some(({ members }) => members.has(active)),
        );
        remark(this.crossing, findCrossingSlots(sliding), CROSSING_SLOT);
        this.markClosing(sliding);
    }

    private markClosing(sliding: readonly TileReflow[]): void {
        const closing = findClosingSlots(sliding, this.parted);
        remark(this.closing, new Set(closing.keys()), CLOSING_SLOT);
        for (const [slot, { animation, slide }] of this.seams) {
            if (!closing.has(slot) || this.running.get(slide.target.key) !== slide) {
                animation?.cancel();
                this.seams.delete(slot);
            }
        }
        for (const [slot, slide] of closing) {
            if (!this.seams.has(slot)) {
                this.seams.set(slot, { animation: drawSeamIn(slot, slide), slide });
            }
        }
    }
}
