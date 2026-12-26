import { type MessageKey } from "@/i18n";

const STARTING_SCORES = [25_000, 30_000] as const;

type StartingScore = (typeof STARTING_SCORES)[number];

const STARTING_SCORE_HINTS: Readonly<Record<StartingScore, MessageKey>> = {
    25_000: "table_rules.starting_score_oka",
    30_000: "table_rules.starting_score_no_oka",
};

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
    readonly starting_score: StartingScore;
    readonly tobi: boolean;
    readonly triple_ron_draw: boolean;
    readonly uma: Uma;
}

type RuleSwitch = {
    [Rule in keyof TableRules]: TableRules[Rule] extends boolean ? Rule : never;
}[keyof TableRules];

const RULE_SWITCHES: readonly {
    readonly hint: MessageKey;
    readonly name: MessageKey;
    readonly rule: RuleSwitch;
}[] = [
    { hint: "table_rules.tobi_hint", name: "table_rules.tobi", rule: "tobi" },
    { hint: "table_rules.agariyame_hint", name: "table_rules.agariyame", rule: "agariyame" },
    { hint: "table_rules.extra_round_hint", name: "table_rules.extra_round", rule: "extra_round" },
    { hint: "table_rules.split_ties_hint", name: "table_rules.split_ties", rule: "split_ties" },
    {
        hint: "table_rules.double_yakuman_hint",
        name: "table_rules.double_yakuman",
        rule: "double_yakuman",
    },
    {
        hint: "table_rules.triple_ron_draw_hint",
        name: "table_rules.triple_ron_draw",
        rule: "triple_ron_draw",
    },
];

const STANDARD_RULES: TableRules = {
    agariyame: true,
    double_yakuman: true,
    extra_round: true,
    split_ties: false,
    starting_score: 25_000,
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
    triple_ron_draw: true,
    uma: "30/10",
};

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
    const savedScore = data.starting_score ?? STANDARD_RULES.starting_score;
    const savedUma = data.uma ?? STANDARD_RULES.uma;
    const startingScore = STARTING_SCORES.find((known) => known === savedScore);
    const uma = UMAS.find((known) => known === savedUma);
    const switches = readSwitches(data);
    return startingScore === undefined || uma === undefined || switches === null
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
    RULE_SWITCHES,
    STANDARD_RULES,
    STARTING_SCORES,
    STARTING_SCORE_HINTS,
    TOURNAMENT_RULES,
    UMAS,
    UMA_POINTS,
    hasSameRules,
    readTableRules,
};
export type { RuleSwitch, TableRules };
