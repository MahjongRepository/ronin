import { type MessageKey } from "@/i18n";

const STANDARD_STARTING_SCORE = 25_000;
const COMMON_STARTING_SCORES: readonly number[] = [STANDARD_STARTING_SCORE, 30_000];
const STARTING_SCORE_LIMITS = { highest: 100_000, lowest: 10_000, step: 100 } as const;
const LOWEST_TARGET_SCORE = 30_000;
const POINTS_PER_OKA = 1000;
const FOUR_PLAYERS = 4;

const UMAS = ["20/10", "30/10"] as const;

type Uma = (typeof UMAS)[number];

const UMA_POINTS: Readonly<Record<Uma, { readonly first: number; readonly second: number }>> = {
    "20/10": { first: 20, second: 10 },
    "30/10": { first: 30, second: 10 },
};

interface TableRules {
    readonly agariyame: boolean;
    readonly double_yakuman: boolean;
    readonly extra_round: boolean;
    readonly split_ties: boolean;
    readonly starting_score: number;
    readonly tobi: boolean;
    readonly triple_ron_draw: boolean;
    readonly uma: Uma;
}

type RuleSwitch = {
    [Rule in keyof TableRules]: TableRules[Rule] extends boolean ? Rule : never;
}[keyof TableRules];

const RULE_SWITCHES: readonly { readonly name: MessageKey; readonly rule: RuleSwitch }[] = [
    { name: "table_rules.tobi", rule: "tobi" },
    { name: "table_rules.agariyame", rule: "agariyame" },
    { name: "table_rules.extra_round", rule: "extra_round" },
    { name: "table_rules.split_ties", rule: "split_ties" },
    { name: "table_rules.double_yakuman", rule: "double_yakuman" },
    { name: "table_rules.triple_ron_draw", rule: "triple_ron_draw" },
];

const STANDARD_RULES: TableRules = {
    agariyame: true,
    double_yakuman: true,
    extra_round: true,
    split_ties: false,
    starting_score: STANDARD_STARTING_SCORE,
    tobi: true,
    triple_ron_draw: false,
    uma: "20/10",
};

const TOURNAMENT_RULES: TableRules = {
    agariyame: false,
    double_yakuman: false,
    extra_round: false,
    split_ties: true,
    starting_score: 30_000,
    tobi: false,
    triple_ron_draw: false,
    uma: "30/10",
};

function isStartingScore(value: unknown): value is number {
    const { highest, lowest, step } = STARTING_SCORE_LIMITS;
    return typeof value === "number" && value >= lowest && value <= highest && value % step === 0;
}

function readTypedScore(typed: string): number | null {
    const digits = typed.normalize("NFKC").replaceAll(/[\s,.]/gu, "");
    const score = /^\d+$/u.test(digits) ? Number(digits) : null;
    return isStartingScore(score) ? score : null;
}

function targetScore(startingScore: number): number {
    return Math.max(LOWEST_TARGET_SCORE, startingScore);
}

function okaOf(startingScore: number): number {
    return ((targetScore(startingScore) - startingScore) * FOUR_PLAYERS) / POINTS_PER_OKA;
}

function readSwitches(data: Record<string, unknown>): Pick<TableRules, RuleSwitch> | null {
    const switches = { ...STANDARD_RULES };
    for (const { rule } of RULE_SWITCHES) {
        const saved = data[rule] ?? STANDARD_RULES[rule];
        if (typeof saved !== "boolean") {
            return null;
        }
        switches[rule] = saved;
    }
    return switches;
}

function readTableRules(data: Record<string, unknown>): TableRules | null {
    const startingScore = data.starting_score ?? STANDARD_RULES.starting_score;
    const savedUma = data.uma ?? STANDARD_RULES.uma;
    const uma = UMAS.find((known) => known === savedUma);
    const switches = readSwitches(data);
    return !isStartingScore(startingScore) || uma === undefined || switches === null
        ? null
        : { ...switches, starting_score: startingScore, uma };
}

function hasSameRules(left: TableRules, right: TableRules): boolean {
    return (
        left.starting_score === right.starting_score &&
        left.uma === right.uma &&
        RULE_SWITCHES.every(({ rule }) => left[rule] === right[rule])
    );
}

export {
    COMMON_STARTING_SCORES,
    LOWEST_TARGET_SCORE,
    RULE_SWITCHES,
    STANDARD_RULES,
    STARTING_SCORE_LIMITS,
    TOURNAMENT_RULES,
    UMAS,
    UMA_POINTS,
    hasSameRules,
    okaOf,
    readTableRules,
    readTypedScore,
    targetScore,
};
export type { RuleSwitch, TableRules };
