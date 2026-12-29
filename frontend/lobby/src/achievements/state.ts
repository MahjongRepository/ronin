import { isCount, isRecord } from "@/api";
import { type Medals, TIERS, type Tier, parseMedals } from "@/medals";

export interface Grade {
    readonly day: string | null;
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

export interface MaskedSecret {
    readonly maskedTier: Tier | null;
}

export type Single = OpenSingle | MaskedSecret;

export interface Group {
    readonly id: number;
    readonly isPrivate: boolean;
    readonly series: readonly Series[];
    readonly singles: readonly Single[];
}

export interface Achievements {
    readonly groups: readonly Group[];
    readonly isGuest: boolean;
    readonly isOwn: boolean;
    readonly medals: Medals;
    readonly total: number;
    readonly unlocked: number;
    readonly username: string;
}

export interface AchievementsState {
    achievements: Achievements | null;
    category: number | null;
    isFailed: boolean;
    isNotFound: boolean;
    readonly path: string;
    readonly username: string | null;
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

export function categoryAddress(path: string, id: number | null): string {
    return id === null ? path : `${path}?${CATEGORY_PARAM}=${String(id)}`;
}

export function createAchievementsState(url: URL, username: string | null): AchievementsState {
    return {
        achievements: null,
        category: categoryOf(url),
        isFailed: false,
        isNotFound: false,
        path: url.pathname,
        username,
    };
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

function parseTier(value: unknown): Tier | null {
    return TIERS.find((known) => known === value) ?? null;
}

function isUtcDay(value: unknown): value is string {
    return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function parseGrade(value: unknown): Grade | null {
    if (!isRecord(value)) {
        return null;
    }
    const { day = null, id, new: isNew, target, unlocked } = value;
    const tier = parseTier(value.tier);
    if (
        !(day === null || isUtcDay(day)) ||
        !isCount(id) ||
        typeof isNew !== "boolean" ||
        !isCount(target) ||
        tier === null ||
        typeof unlocked !== "boolean"
    ) {
        return null;
    }
    return { day, id, isNew, target, tier, unlocked };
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
        return { maskedTier: parseTier(value.tier) };
    }
    const grade = parseGrade(value);
    const parts = parseAll(value.parts ?? [], (id) => (isCount(id) ? id : null));
    return grade === null || parts === null || !isCount(value.value)
        ? null
        : { ...grade, parts, value: value.value };
}

function parseGroup(value: unknown): Group | null {
    if (!isRecord(value) || !isCount(value.id) || typeof value.private !== "boolean") {
        return null;
    }
    const series = parseAll(value.series, parseSeries);
    const singles = parseAll(value.singles, parseSingle);
    return series === null || singles === null
        ? null
        : { id: value.id, isPrivate: value.private, series, singles };
}

export function parseAchievements(data: unknown): Achievements | null {
    if (
        !isRecord(data) ||
        typeof data.guest !== "boolean" ||
        typeof data.own !== "boolean" ||
        typeof data.username !== "string" ||
        !isCount(data.total) ||
        !isCount(data.unlocked)
    ) {
        return null;
    }
    const groups = parseAll(data.groups, parseGroup);
    const medals = parseMedals(data.medals);
    return groups === null || medals === null
        ? null
        : {
              groups,
              isGuest: data.guest,
              isOwn: data.own,
              medals,
              total: data.total,
              unlocked: data.unlocked,
              username: data.username,
          };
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

export function isMaskedSecret(single: Single): single is MaskedSecret {
    return "maskedTier" in single;
}

function openSingles({ singles }: Group): readonly OpenSingle[] {
    return singles.filter((single): single is OpenSingle => !isMaskedSecret(single));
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
    const secrets = group.singles.filter(isMaskedSecret);
    return {
        total: grades.length + secrets.length,
        unlocked:
            grades.filter(({ unlocked }) => unlocked).length +
            secrets.filter(({ maskedTier }) => maskedTier !== null).length,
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

export function bestEarned({ groups }: Achievements, atLeast: number): readonly Grade[] {
    const earned = groups
        .flatMap(gradesOf)
        .filter(({ unlocked }) => unlocked)
        .toSorted(highestTierFirst);
    const gold = earned.filter(({ tier }) => tier === "gold").length;
    return earned.slice(0, Math.max(gold, atLeast));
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
