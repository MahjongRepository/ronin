import { isCount, isRecord } from "@/api";

const TIERS = ["bronze", "silver", "gold"] as const;

export type Tier = (typeof TIERS)[number];

export interface Grade {
    readonly id: number;
    readonly isNew: boolean;
    readonly target: number;
    readonly tier: Tier;
    readonly unlocked: boolean;
}

export interface Series {
    readonly grades: readonly [Grade, ...Grade[]];
    readonly id: number;
    readonly value: number;
}

export interface OpenSingle extends Grade {
    readonly value: number;
}

export type Single = OpenSingle | "locked_secret";

export interface Group {
    readonly id: number;
    readonly series: readonly Series[];
    readonly singles: readonly Single[];
}

export interface Achievements {
    readonly groups: readonly Group[];
    readonly total: number;
    readonly unlocked: number;
}

export interface AchievementsState {
    achievements: Achievements | null;
    failure: "failed" | "guest" | null;
}

export function createAchievementsState(): AchievementsState {
    return { achievements: null, failure: null };
}

function parseAll<Item>(
    values: unknown,
    parse: (value: unknown) => Item | null,
): readonly Item[] | null {
    if (!Array.isArray(values)) {
        return null;
    }
    const items = values.map(parse);
    return items.includes(null) ? null : items.filter((item) => item !== null);
}

function parseGrade(value: unknown): Grade | null {
    if (!isRecord(value)) {
        return null;
    }
    const { id, new: isNew, target, unlocked } = value;
    const tier = TIERS.find((known) => known === value.tier);
    if (
        !isCount(id) ||
        typeof isNew !== "boolean" ||
        !isCount(target) ||
        tier === undefined ||
        typeof unlocked !== "boolean"
    ) {
        return null;
    }
    return { id, isNew, target, tier, unlocked };
}

function parseSeries(value: unknown): Series | null {
    if (!isRecord(value) || !isCount(value.id) || !isCount(value.value)) {
        return null;
    }
    const [first, ...rest] = parseAll(value.grades, parseGrade) ?? [];
    return first === undefined
        ? null
        : { grades: [first, ...rest], id: value.id, value: value.value };
}

function parseSingle(value: unknown): Single | null {
    if (!isRecord(value)) {
        return null;
    }
    if (value.secret === true) {
        return "locked_secret";
    }
    const grade = parseGrade(value);
    return grade === null || !isCount(value.value) ? null : { ...grade, value: value.value };
}

function parseGroup(value: unknown): Group | null {
    if (!isRecord(value) || !isCount(value.id)) {
        return null;
    }
    const series = parseAll(value.series, parseSeries);
    const singles = parseAll(value.singles, parseSingle);
    return series === null || singles === null ? null : { id: value.id, series, singles };
}

export function parseAchievements(data: unknown): Achievements | null {
    if (!isRecord(data) || !isCount(data.total) || !isCount(data.unlocked)) {
        return null;
    }
    const groups = parseAll(data.groups, parseGroup);
    return groups === null ? null : { groups, total: data.total, unlocked: data.unlocked };
}

export function latestUnlockedGrade({ grades }: Series): Grade | null {
    return grades.findLast(({ unlocked }) => unlocked) ?? null;
}

export function nextOrLastGrade({ grades }: Series): Grade {
    return grades.find(({ unlocked }) => !unlocked) ?? grades.at(-1) ?? grades[0];
}

export function hasNewGrade({ grades }: Series): boolean {
    return grades.some(({ isNew }) => isNew);
}

export function newIds({ groups }: Achievements): readonly number[] {
    return groups
        .flatMap(({ series, singles }) => [
            ...series.flatMap(({ grades }) => grades),
            ...singles.filter((single) => single !== "locked_secret"),
        ])
        .filter(({ isNew }) => isNew)
        .map(({ id }) => id);
}
