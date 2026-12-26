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

export interface Part extends Grade {
    readonly value: number;
}

export interface OpenSingle extends Part {
    readonly parts: readonly number[];
}

export type Single = OpenSingle | "locked_secret";

export interface Group {
    readonly id: number;
    readonly series: readonly Series[];
    readonly singles: readonly Single[];
}

export interface Achievements {
    readonly groups: readonly Group[];
    readonly isGuest: boolean;
    readonly total: number;
    readonly unlocked: number;
}

export interface AchievementsState {
    achievements: Achievements | null;
    category: number | null;
    isFailed: boolean;
}

export interface Tally {
    readonly total: number;
    readonly unlocked: number;
}

const CATEGORY_PARAM = "category";

export function categoryOf(url: URL): number | null {
    const id = Number(url.searchParams.get(CATEGORY_PARAM));
    return isCount(id) && id > 0 ? id : null;
}

export function categoryAddress(id: number | null): string {
    return id === null ? "/achievements" : `/achievements?${CATEGORY_PARAM}=${String(id)}`;
}

export function createAchievementsState(url: URL): AchievementsState {
    return { achievements: null, category: categoryOf(url), isFailed: false };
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
    const parts = parseAll(value.parts ?? [], (id) => (isCount(id) ? id : null));
    return grade === null || parts === null || !isCount(value.value)
        ? null
        : { ...grade, parts, value: value.value };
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
    if (
        !isRecord(data) ||
        typeof data.guest !== "boolean" ||
        !isCount(data.total) ||
        !isCount(data.unlocked)
    ) {
        return null;
    }
    const groups = parseAll(data.groups, parseGroup);
    return groups === null
        ? null
        : { groups, isGuest: data.guest, total: data.total, unlocked: data.unlocked };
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

function openSingles({ singles }: Group): readonly OpenSingle[] {
    return singles.filter((single) => single !== "locked_secret");
}

function gradesOf(group: Group): readonly Grade[] {
    return [...group.series.flatMap(({ grades }) => grades), ...openSingles(group)];
}

export function partsOf({ groups }: Achievements, id: number): readonly Part[] {
    const parts = groups.flatMap(openSingles).find((single) => single.id === id)?.parts ?? [];
    const known = groups.flatMap((group) => [
        ...group.series.flatMap(({ grades, value }) =>
            grades.map((grade) => ({ ...grade, value })),
        ),
        ...openSingles(group),
    ]);
    return parts.flatMap((partId) => known.find((part) => part.id === partId) ?? []);
}

export function groupTally(group: Group): Tally {
    const grades = gradesOf(group);
    const lockedSecrets = group.singles.length - openSingles(group).length;
    return {
        total: grades.length + lockedSecrets,
        unlocked: grades.filter(({ unlocked }) => unlocked).length,
    };
}

export function hasNew(group: Group): boolean {
    return gradesOf(group).some(({ isNew }) => isNew);
}

function highestTierFirst(left: Grade, right: Grade): number {
    return TIERS.indexOf(right.tier) - TIERS.indexOf(left.tier);
}

export function newGrades({ groups }: Achievements): readonly Grade[] {
    return groups
        .flatMap(gradesOf)
        .filter(({ isNew }) => isNew)
        .toSorted(highestTierFirst);
}

export function newIds(achievements: Achievements): readonly number[] {
    return achievements.groups
        .flatMap(gradesOf)
        .filter(({ isNew }) => isNew)
        .map(({ id }) => id);
}

export function earnedOfTier({ groups }: Achievements, tier: Tier): readonly Grade[] {
    return groups.flatMap(gradesOf).filter((grade) => grade.unlocked && grade.tier === tier);
}

export function isSeries(entry: Series | OpenSingle): entry is Series {
    return "grades" in entry;
}

function progressToNext(entry: Series | OpenSingle): number {
    const next = isSeries(entry) ? nextOrLastGrade(entry) : entry;
    return next.unlocked || next.target === 1 ? 0 : entry.value / next.target;
}

export function closestToUnlock(
    { groups }: Achievements,
    count: number,
): readonly (Series | OpenSingle)[] {
    return groups
        .flatMap((group) => [...group.series, ...openSingles(group)])
        .filter((entry) => progressToNext(entry) > 0)
        .toSorted((left, right) => progressToNext(right) - progressToNext(left))
        .slice(0, count);
}
