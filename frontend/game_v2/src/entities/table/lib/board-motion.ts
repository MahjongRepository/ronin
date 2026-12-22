import { atPosition } from "@/entities/table/lib/seat-position";
import {
    type BoardMotionCue,
    type BoardNameplate,
    type SeatPosition,
} from "@/entities/table/model/board-types";

const FLIGHT = 200;

export const BOARD_MOTION = {
    callClose: 180,
    crossingLift: 0.35,
    dealHold: 300,
    drawCue: 140,
    drawCueDrop: 0.12,
    drawHold: 450,
    flight: FLIGHT,
    gapReturn: 120,
    handClose: 240,
    holeHold: 330,
    landing: FLIGHT,
    lateStart: 40,
    leadIn: 50,
    longSlide: 4,
    maxTravel: 300,
    meldShift: 200,
    meldSpeed: 0.055,
    minTravel: 130,
    resizeWithin: 0.6,
    returnHold: 330,
    revealTile: 35,
    settleEasing: "cubic-bezier(0.37, 0, 0.63, 1)",
    slotEasing: "cubic-bezier(0.16, 1, 0.3, 1)",
    stickDrop: 220,
    stickDropHeights: 2,
    stickEasing: "cubic-bezier(0.33, 1, 0.68, 1)",
} as const;

export const DISCARD_LANDING_MS = BOARD_MOTION.landing;
export const DRAW_HOLD_MS = BOARD_MOTION.drawHold;
export const KAN_SETTLE_MS = BOARD_MOTION.leadIn + BOARD_MOTION.callClose;
export const NORTH_SETTLE_MOST_MS = BOARD_MOTION.maxTravel;

export interface MotionRect {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
}

export interface MotionTile {
    readonly key: string;
    readonly id: string;
    readonly seat: SeatPosition;
    readonly region: "hand" | "discards" | "melds" | "norths" | "dora";
    readonly index: number;
    readonly drawn: boolean;
    readonly concealed: boolean;
    readonly tsumogiri: boolean;
    readonly latest: boolean;
    readonly rect: MotionRect;
    readonly painted: MotionRect;
}

export interface TileMotion {
    readonly target: string;
    readonly source: string | null;
    readonly kind: "close" | "flight" | "hold" | "reflow" | "return" | "reveal";
    readonly duration: number;
    readonly delay: number;
    readonly crossesRow?: boolean;
}

export interface CourseStep {
    readonly offset: number;
    readonly travelled: number;
    readonly lifted?: number;
    readonly easing: string;
}

const LAUNCH = { accelerate: 0.35, brake: 0.15 } as const;
const CROSSING = { accelerate: 0.25, brake: 0.25 } as const;
const QUADRATIC_IN = "cubic-bezier(0.333, 0, 0.667, 0.333)";
const QUADRATIC_OUT = "cubic-bezier(0.333, 0.667, 0.667, 1)";

function cruisingCourse({
    accelerate,
    brake,
}: {
    readonly accelerate: number;
    readonly brake: number;
}): readonly CourseStep[] {
    const cruise = 1 - accelerate - brake;
    const speed = 1 / (accelerate / 2 + cruise + brake / 2);
    const accelerated = (speed * accelerate) / 2;
    return [
        { easing: QUADRATIC_IN, offset: 0, travelled: 0 },
        { easing: "linear", offset: accelerate, travelled: accelerated },
        { easing: QUADRATIC_OUT, offset: 1 - brake, travelled: accelerated + speed * cruise },
        { easing: "linear", offset: 1, travelled: 1 },
    ];
}

function crossingCourse(duration: number, rest: number): readonly CourseStep[] {
    const length = duration + rest;
    return [
        { easing: "linear", lifted: 0, offset: 0, travelled: 0 },
        ...cruisingCourse(CROSSING).map(({ easing, offset, travelled }) => ({
            easing,
            lifted: travelled > 0 && travelled < 1 ? 1 : 0,
            offset: (rest + offset * duration) / length,
            travelled,
        })),
    ];
}

export function resizeLeft(travelled: number): number {
    return Math.max(0, 1 - travelled / BOARD_MOTION.resizeWithin);
}

function restingCourse(
    duration: number,
    rest: number,
    easing: string = BOARD_MOTION.settleEasing,
): readonly CourseStep[] {
    return [
        { easing: "linear", offset: 0, travelled: 0 },
        { easing, offset: rest / (duration + rest), travelled: 0 },
        { easing: "linear", offset: 1, travelled: 1 },
    ];
}

function straightCourse(easing: string): readonly CourseStep[] {
    return [
        { easing, offset: 0, travelled: 0 },
        { easing: "linear", offset: 1, travelled: 1 },
    ];
}

type MotionShape = Pick<TileMotion, "crossesRow" | "duration" | "kind">;

export function motionRest({ kind }: Pick<TileMotion, "kind">): number {
    return kind === "return" || kind === "close" ? BOARD_MOTION.leadIn : 0;
}

export function motionLength(motion: MotionShape): number {
    return motion.duration + motionRest(motion);
}

export function motionCourse(
    motion: MotionShape,
    region: MotionTile["region"],
): readonly CourseStep[] {
    const rest = motionRest(motion);
    if (motion.crossesRow === true) {
        return crossingCourse(motion.duration, rest);
    }
    if (rest > 0) {
        return restingCourse(motion.duration, rest);
    }
    if (motion.kind === "flight") {
        return region === "discards" ? cruisingCourse(LAUNCH) : straightCourse("linear");
    }
    return straightCourse(BOARD_MOTION.slotEasing);
}

export function flightCourse(
    motion: MotionShape,
    region: MotionTile["region"],
): readonly CourseStep[] {
    const course = motionCourse(motion, region);
    const travelled = BOARD_MOTION.resizeWithin;
    const next = course.findIndex((step) => step.travelled > travelled);
    const [from, to] = [course[next - 1], course[next]];
    if (from?.easing !== "linear" || to === undefined) {
        return course;
    }
    const share = (travelled - from.travelled) / (to.travelled - from.travelled);
    const offset = from.offset + share * (to.offset - from.offset);
    return [
        ...course.slice(0, next),
        { easing: "linear", offset, travelled },
        ...course.slice(next),
    ];
}

export function releaseWait(motion: Pick<TileMotion, "delay" | "kind">): number {
    return Math.max(0, motion.delay - motionRest(motion));
}

export function stickRest(landsIn: number): number {
    return Math.max(BOARD_MOTION.leadIn, landsIn);
}

export function stickCourse(rest: number): readonly CourseStep[] {
    return restingCourse(BOARD_MOTION.stickDrop, rest, BOARD_MOTION.stickEasing);
}

type RiichiMarks = readonly Pick<BoardNameplate, "isRiichi" | "position">[];

export function laidSticks(before: RiichiMarks, after: RiichiMarks): readonly SeatPosition[] {
    return after
        .filter(
            ({ isRiichi, position }) => isRiichi && atPosition(before, position)?.isRiichi !== true,
        )
        .map(({ position }) => position);
}

export function drawCueCourse(hold: number, cue: number): readonly CourseStep[] {
    const rest = hold > 0 ? 0 : BOARD_MOTION.leadIn;
    return [
        { easing: hold > 0 ? "step-end" : "linear", offset: 0, travelled: 0 },
        { easing: QUADRATIC_OUT, offset: (hold + rest) / (hold + rest + cue), travelled: 0 },
        { easing: "linear", offset: 1, travelled: 1 },
    ];
}

export function holdLeft(landingAt: number | null, hold: number, now: number): number {
    return landingAt === null ? 0 : Math.max(0, landingAt + hold - now);
}

export function discardLanding(startedAt: number): number {
    return startedAt + DISCARD_LANDING_MS;
}

export function landingWait(landingAt: number, now: number): number {
    return holdLeft(landingAt, 0, now);
}

export function drawTickWait(landingAt: number | null, now: number): number {
    return holdLeft(landingAt, DRAW_HOLD_MS, now);
}

export function travelDuration(from: MotionRect, to: MotionRect, speed: number): number {
    const distance = Math.hypot(to.left - from.left, to.top - from.top);
    const tileWidth = Math.max(1, Math.min(to.width, to.height));
    return Math.min(
        BOARD_MOTION.maxTravel,
        Math.max(BOARD_MOTION.minTravel, Math.round(distance / (tileWidth * speed))),
    );
}

function samePlace(first: MotionTile, second: MotionTile): boolean {
    return first.seat === second.seat && first.region === second.region;
}

function findSource(target: MotionTile, before: readonly MotionTile[]): MotionTile | undefined {
    const identified = target.id === "" ? [] : before.filter((tile) => tile.id === target.id);
    return (
        identified.find((tile) => samePlace(tile, target)) ??
        identified[0] ??
        before.find((tile) => tile.key === target.key)
    );
}

function concealedHand(seat: SeatPosition, before: readonly MotionTile[]): readonly MotionTile[] {
    return before.filter((tile) => tile.seat === seat && tile.region === "hand" && tile.concealed);
}

function middleSlot(kept: readonly MotionTile[]): number {
    return Math.floor((kept.length - 1) / 2);
}

function concealedSource(
    target: MotionTile,
    before: readonly MotionTile[],
): MotionTile | undefined {
    const hand = concealedHand(target.seat, before);
    if (target.tsumogiri) {
        return hand.find((tile) => tile.drawn);
    }
    const kept = hand.filter((tile) => !tile.drawn);
    return kept[middleSlot(kept)];
}

function concealedShifts(
    before: readonly MotionTile[],
    after: readonly MotionTile[],
): ReadonlyMap<string, MotionTile> {
    const shifts = new Map<string, MotionTile>();
    const handDiscards = after.filter(
        (tile) =>
            tile.region === "discards" && !tile.tsumogiri && findSource(tile, before) === undefined,
    );
    for (const discard of handDiscards) {
        const hand = concealedHand(discard.seat, before);
        const kept = hand.filter((tile) => !tile.drawn);
        const movers = [...kept.slice(middleSlot(kept) + 1), ...hand.filter((tile) => tile.drawn)];
        for (const [index, slot] of kept.slice(middleSlot(kept)).entries()) {
            const mover = movers[index];
            if (mover !== undefined) {
                shifts.set(slot.key, mover);
            }
        }
    }
    return shifts;
}

export function isSetAside(region: MotionTile["region"] | undefined): boolean {
    return region === "melds" || region === "norths";
}

interface ConcealedCalls {
    readonly shifts: ReadonlyMap<string, MotionTile>;
    readonly sources: ReadonlyMap<string, MotionTile>;
}

function concealedCalls(
    before: readonly MotionTile[],
    after: readonly MotionTile[],
): ConcealedCalls {
    const shifts = new Map<string, MotionTile>();
    const sources = new Map<string, MotionTile>();
    const unsourced = after.filter(
        (tile) => isSetAside(tile.region) && findSource(tile, before) === undefined,
    );
    for (const seat of new Set(unsourced.map((tile) => tile.seat))) {
        const called = unsourced.filter((tile) => tile.seat === seat);
        const hand = concealedHand(seat, before);
        const kept = hand.filter((tile) => !tile.drawn);
        const start = Math.max(0, Math.floor((kept.length - called.length) / 2));
        const taken = kept.slice(start, start + called.length);
        for (const [index, tile] of called.entries()) {
            const source = taken[index];
            if (source !== undefined) {
                sources.set(tile.key, source);
            }
        }
        const movers = [
            ...kept.slice(0, start),
            ...kept.slice(start + called.length),
            ...hand.filter((tile) => tile.drawn),
        ];
        for (const [index, mover] of movers.entries()) {
            const slot = kept[index];
            if (slot !== undefined) {
                shifts.set(slot.key, mover);
            }
        }
    }
    return { shifts, sources };
}

function hasChangedRect(first: MotionRect, second: MotionRect): boolean {
    return (
        Math.abs(first.left - second.left) > 0.5 ||
        Math.abs(first.top - second.top) > 0.5 ||
        Math.abs(first.width - second.width) > 0.5 ||
        Math.abs(first.height - second.height) > 0.5
    );
}

interface MoveContext {
    readonly before: readonly MotionTile[];
    readonly calls: ConcealedCalls;
    readonly callClose: number;
    readonly discarding: boolean;
    readonly lastOwnSlot: number;
    readonly mode: BoardMotionCue["mode"];
    readonly opensRound: boolean;
    readonly shifts: ReadonlyMap<string, MotionTile>;
}

function isLaidDown({ region }: MotionTile): boolean {
    return region === "discards" || isSetAside(region);
}

function findMoveSource(
    target: MotionTile,
    { before, calls }: MoveContext,
): MotionTile | undefined {
    const source = findSource(target, before) ?? calls.sources.get(target.key);
    if (source !== undefined) {
        return source;
    }
    if (target.region === "discards") {
        return concealedSource(target, before);
    }
    if (target.region === "hand" && !target.concealed) {
        return before.find(
            (tile) =>
                tile.region === "hand" &&
                tile.seat === target.seat &&
                tile.index === target.index &&
                tile.concealed,
        );
    }
    return undefined;
}

function planReveal(source: MotionTile, target: MotionTile): TileMotion | null {
    return target.region === "hand" && source.concealed && !target.concealed
        ? {
              delay: target.index * BOARD_MOTION.revealTile,
              duration: 1,
              kind: "reveal",
              source: source.key,
              target: target.key,
          }
        : null;
}

function planReturn(source: MotionTile, target: MotionTile): TileMotion | null {
    return source.latest && !target.latest && hasChangedRect(source.painted, source.rect)
        ? {
              delay: 0,
              duration: BOARD_MOTION.gapReturn,
              kind: "return",
              source: source.key,
              target: target.key,
          }
        : null;
}

function planCallShift(target: MotionTile, { callClose, calls }: MoveContext): TileMotion | null {
    const mover = calls.shifts.get(target.key);
    return mover === undefined || !hasChangedRect(mover.rect, target.rect)
        ? null
        : {
              delay: 0,
              duration: callClose,
              kind: "close",
              source: mover.key,
              target: target.key,
          };
}

function planConcealedShift(
    target: MotionTile,
    shifts: ReadonlyMap<string, MotionTile>,
): TileMotion | null {
    const mover = shifts.get(target.key);
    return mover === undefined
        ? null
        : {
              delay: BOARD_MOTION.landing + BOARD_MOTION.holeHold,
              duration: BOARD_MOTION.handClose,
              kind: "close",
              source: mover.key,
              target: target.key,
          };
}

function isHeldDraw(target: MotionTile, mode: BoardMotionCue["mode"]): boolean {
    const held =
        mode === "observe" || (mode === "step" && (target.concealed || target.seat === "bottom"));
    return held && target.region === "hand" && target.drawn;
}

function isOpeningDraw(target: MotionTile, mode: BoardMotionCue["mode"]): boolean {
    return (mode === "step" || mode === "observe") && target.region === "hand" && target.drawn;
}

function opensRound(after: readonly MotionTile[]): boolean {
    return !after.some(isLaidDown);
}

function drawCue(target: MotionTile, mode: BoardMotionCue["mode"]): number {
    return (mode === "step" || mode === "observe") && target.seat === "bottom" && !target.concealed
        ? BOARD_MOTION.drawCue
        : 0;
}

function planHold(target: MotionTile, delay: number, mode: BoardMotionCue["mode"]): TileMotion {
    return {
        delay,
        duration: drawCue(target, mode),
        kind: "hold",
        source: null,
        target: target.key,
    };
}

function planUnsourcedDraw(target: MotionTile, context: MoveContext): TileMotion | null {
    if (context.opensRound && isOpeningDraw(target, context.mode)) {
        return planHold(target, BOARD_MOTION.dealHold, context.mode);
    }
    return isHeldDraw(target, context.mode) ? planHold(target, 0, context.mode) : null;
}

function isConcealedSettle(flight: boolean, target: MotionTile): boolean {
    return !flight && target.region === "hand" && target.concealed;
}

function planMove(target: MotionTile, context: MoveContext): TileMotion | null {
    const source = findMoveSource(target, context);
    if (source === undefined) {
        return planUnsourcedDraw(target, context);
    }
    if (target.drawn && [...context.calls.shifts.values()].includes(source)) {
        return planUnsourcedDraw(target, context);
    }
    const flight = !samePlace(source, target);
    const inPlace = flight ? null : (planReveal(source, target) ?? planReturn(source, target));
    if (inPlace !== null) {
        return inPlace;
    }
    if (isConcealedSettle(flight, target) || !hasChangedRect(source.rect, target.rect)) {
        return null;
    }
    return {
        ...moveTiming(source, target, context),
        ...(crossesOwnRow(source, target, context) ? { crossesRow: true } : {}),
        source: source.key,
        target: target.key,
    };
}

function crossesOwnRow(
    source: MotionTile,
    target: MotionTile,
    { lastOwnSlot }: MoveContext,
): boolean {
    return (
        source.drawn &&
        !target.drawn &&
        target.seat === "bottom" &&
        target.region === "hand" &&
        target.index < lastOwnSlot
    );
}

function moveTiming(
    source: MotionTile,
    target: MotionTile,
    { callClose, discarding }: MoveContext,
): Pick<TileMotion, "delay" | "duration" | "kind"> {
    const flight = !samePlace(source, target);
    if (!flight && target.region === "hand") {
        return discarding
            ? {
                  delay: BOARD_MOTION.landing + BOARD_MOTION.returnHold,
                  duration: BOARD_MOTION.handClose,
                  kind: "close",
              }
            : { delay: 0, duration: callClose, kind: "close" };
    }
    return { delay: 0, duration: moveDuration(source, target), kind: flight ? "flight" : "reflow" };
}

function moveDuration(source: MotionTile, target: MotionTile): number {
    if (!samePlace(source, target) && isSetAside(target.region)) {
        return travelDuration(source.rect, target.rect, BOARD_MOTION.meldSpeed);
    }
    if (!samePlace(source, target) || target.region === "discards") {
        return BOARD_MOTION.flight;
    }
    return BOARD_MOTION.meldShift;
}

function callCloseDuration(before: readonly MotionTile[], after: readonly MotionTile[]): number {
    const crosses = after.some((tile) => {
        const source = tile.region === "hand" ? findSource(tile, before) : undefined;
        return (
            source !== undefined &&
            Math.hypot(tile.rect.left - source.rect.left, tile.rect.top - source.rect.top) >
                BOARD_MOTION.longSlide * Math.min(tile.rect.width, tile.rect.height)
        );
    });
    return crosses ? BOARD_MOTION.handClose : BOARD_MOTION.callClose;
}

function landTogether(
    plan: readonly TileMotion[],
    before: readonly MotionTile[],
    after: readonly MotionTile[],
): readonly TileMotion[] {
    const hands = new Set(before.filter(({ region }) => region === "hand").map(({ key }) => key));
    const callers = new Map(
        after.filter(({ region }) => region === "melds").map(({ key, seat }) => [key, seat]),
    );
    const longest = new Map<SeatPosition, number>();
    const fromHand = plan.filter(
        ({ kind, source }) => kind === "flight" && source !== null && hands.has(source),
    );
    for (const { duration, target } of fromHand) {
        const caller = callers.get(target);
        if (caller !== undefined) {
            longest.set(caller, Math.max(duration, longest.get(caller) ?? 0));
        }
    }
    return plan.map((motion) => {
        const caller = fromHand.includes(motion) ? callers.get(motion.target) : undefined;
        const duration = caller === undefined ? undefined : longest.get(caller);
        return duration === undefined ? motion : { ...motion, duration };
    });
}

export function gatherLength(plan: readonly TileMotion[], after: readonly MotionTile[]): number {
    const regions = new Map(after.map(({ key, region }) => [key, region]));
    const gathers = plan.some(
        ({ kind, target }) => kind === "flight" && isSetAside(regions.get(target)),
    );
    return gathers
        ? Math.max(
              ...plan
                  .filter(({ delay, kind }) => delay === 0 && kind !== "hold")
                  .map((motion) => motionLength(motion)),
          )
        : 0;
}

function planDeal(
    after: readonly MotionTile[],
    mode: BoardMotionCue["mode"],
): readonly TileMotion[] {
    if (!opensRound(after)) {
        return [];
    }
    return after
        .filter((tile) => isOpeningDraw(tile, mode))
        .map((tile) => planHold(tile, BOARD_MOTION.dealHold, mode));
}

export function planTileMotion(
    before: readonly MotionTile[],
    after: readonly MotionTile[],
    mode: BoardMotionCue["mode"] = "step",
): readonly TileMotion[] {
    if (before.every((tile) => tile.region !== "hand")) {
        return planDeal(after, mode);
    }
    const context: MoveContext = {
        before,
        callClose: callCloseDuration(before, after),
        calls: concealedCalls(before, after),
        discarding: after.some(
            (tile) => tile.region === "discards" && findSource(tile, before)?.region !== "discards",
        ),
        lastOwnSlot: Math.max(
            ...after
                .filter(
                    ({ drawn, region, seat }) => seat === "bottom" && region === "hand" && !drawn,
                )
                .map(({ index }) => index),
        ),
        mode,
        opensRound: opensRound(after),
        shifts: concealedShifts(before, after),
    };
    const plan = after.flatMap((target) => {
        const motion =
            planConcealedShift(target, context.shifts) ??
            planCallShift(target, context) ??
            planMove(target, context);
        return motion === null ? [] : [motion];
    });
    return landTogether(plan, before, after);
}

/** The motions left with animations off: a face-down tedashi's hole, held as long as when animated, then shut at once. */
export function planHandHoles(
    before: readonly MotionTile[],
    after: readonly MotionTile[],
): readonly TileMotion[] {
    const shifts = concealedShifts(before, after);
    return after.flatMap((target) => {
        const motion = planConcealedShift(target, shifts);
        return motion === null ? [] : [{ ...motion, duration: 0 }];
    });
}
