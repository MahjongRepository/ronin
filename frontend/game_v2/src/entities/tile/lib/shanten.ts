import { FOUR_PLAYER, type GameMode } from "@/shared/game-mode";
import { tileType } from "@/shared/protocol";

const KINDS = 34;
const COPIES = 4;
const FIRST_HONOR = 27;
const RANKS = 9;
const RUN_STARTS = 7;
const MAX_SETS = 4;
const FULL_HAND_SIZE = 13;

interface Progress {
    readonly sets: number;
    readonly pair: number;
    readonly runs: number;
    readonly runsBefore: number;
}

const PROGRESSES: readonly Progress[] = [0, 1, 2, 3, 4].flatMap((sets) =>
    [0, 1].flatMap((pair) =>
        [0, 1, 2].flatMap((runs) =>
            [0, 1, 2].map((runsBefore) => ({ pair, runs, runsBefore, sets })),
        ),
    ),
);

const GROUPS = [0, 1, 2].flatMap((runs) =>
    [0, 1].flatMap((triplet) => [0, 1].map((pair) => ({ pair, runs, triplet }))),
);

const GROUPS_WITHOUT_RUNS = GROUPS.filter(({ runs }) => runs === 0);

function numberAt(numbers: readonly number[], index: number): number {
    const value = numbers[index];
    if (value === undefined) {
        throw new RangeError(`No number ${index} among ${numbers.length}`);
    }
    return value;
}

function countKinds(tileIds: readonly number[]): number[] {
    const counts = Array.from({ length: KINDS }, () => 0);
    for (const tileId of tileIds) {
        const kind = tileType(tileId);
        counts[kind] = numberAt(counts, kind) + 1;
    }
    return counts;
}

function progressIndex({ pair, runs, runsBefore, sets }: Progress): number {
    return ((sets * 2 + pair) * 3 + runs) * 3 + runsBefore;
}

function groupsAt(kind: number): typeof GROUPS {
    return kind < FIRST_HONOR && kind % RANKS < RUN_STARTS ? GROUPS : GROUPS_WITHOUT_RUNS;
}

type ModeTiles = Pick<GameMode, "tileKinds">;

interface HeldKind {
    readonly kind: number;
    readonly closed: number;
    readonly obtainable: number;
}

function addKind(costs: readonly number[], { closed, kind, obtainable }: HeldKind): number[] {
    const next = PROGRESSES.map(() => Infinity);
    for (const [index, { pair, runs, runsBefore, sets }] of PROGRESSES.entries()) {
        const cost = numberAt(costs, index);
        for (const group of cost === Infinity ? [] : groupsAt(kind)) {
            const target = 3 * group.triplet + 2 * group.pair + group.runs + runs + runsBefore;
            const nextSets = sets + group.triplet + group.runs;
            const nextPair = pair + group.pair;
            if (target <= obtainable && nextSets <= MAX_SETS && nextPair <= 1) {
                const slot = progressIndex({
                    pair: nextPair,
                    runs: group.runs,
                    runsBefore: runs,
                    sets: nextSets,
                });
                next[slot] = Math.min(numberAt(next, slot), cost + Math.max(0, target - closed));
            }
        }
    }
    return next;
}

function setsAndPairCost(
    closed: readonly number[],
    melded: readonly number[],
    { mode, sets }: { readonly mode: ModeTiles; readonly sets: number },
): number {
    if (sets > MAX_SETS) {
        return Infinity;
    }
    let costs = PROGRESSES.map((_progress, index) => (index === 0 ? 0 : Infinity));
    for (const [kind, count] of closed.entries()) {
        const obtainable = mode.tileKinds.includes(kind) ? COPIES - numberAt(melded, kind) : count;
        costs = addKind(costs, { closed: count, kind, obtainable });
    }
    return numberAt(costs, progressIndex({ pair: 1, runs: 0, runsBefore: 0, sets }));
}

function chiitoitsuShanten(closed: readonly number[]): number {
    const pairs = closed.filter((count) => count >= 2).length;
    const kinds = closed.filter((count) => count > 0).length;
    return 6 - pairs + Math.max(0, 7 - kinds);
}

function isTerminalOrHonor(kind: number): boolean {
    return kind >= FIRST_HONOR || kind % RANKS === 0 || kind % RANKS === RANKS - 1;
}

function kokushiShanten(closed: readonly number[]): number {
    const orphans = closed.filter((count, kind) => count > 0 && isTerminalOrHonor(kind));
    const hasPair = orphans.some((count) => count >= 2);
    return 13 - orphans.length - (hasPair ? 1 : 0);
}

function isKokushiTenpai(closed: readonly number[]): boolean {
    return (
        closed.reduce((size, count) => size + count, 0) === FULL_HAND_SIZE &&
        kokushiShanten(closed) === 0
    );
}

function handSize(closed: readonly number[]): number {
    let size = 0;
    for (const count of closed) {
        size += count;
    }
    return size;
}

function shanten(
    closed: readonly number[],
    melded: readonly number[],
    mode: ModeTiles = FOUR_PLAYER,
): number {
    const size = handSize(closed);
    const regular = setsAndPairCost(closed, melded, { mode, sets: Math.floor(size / 3) }) - 1;
    return size < FULL_HAND_SIZE
        ? regular
        : Math.min(regular, chiitoitsuShanten(closed), kokushiShanten(closed));
}

function loweringKinds(
    closed: readonly number[],
    melded: readonly number[],
    { current, mode }: { readonly current: number; readonly mode: ModeTiles },
): number[] {
    if (handSize(closed) > FULL_HAND_SIZE) {
        return [];
    }
    return mode.tileKinds.filter(
        (kind) =>
            numberAt(closed, kind) + numberAt(melded, kind) < COPIES &&
            shanten(
                closed.map((count, index) => (index === kind ? count + 1 : count)),
                melded,
                mode,
            ) < current,
    );
}

function acceptedKinds(
    closed: readonly number[],
    melded: readonly number[],
    mode: ModeTiles = FOUR_PLAYER,
): number[] {
    return loweringKinds(closed, melded, { current: shanten(closed, melded, mode), mode });
}

function waits(closed: readonly number[], melded: readonly number[]): number[] {
    return shanten(closed, melded) === 0
        ? loweringKinds(closed, melded, { current: 0, mode: FOUR_PLAYER })
        : [];
}

export { acceptedKinds, countKinds, isKokushiTenpai, shanten, waits };
