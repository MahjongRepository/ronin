import { type RankCode } from "@ronin/shared/rank-names";

import { type LiveClient, type LiveEvent } from "@/entities/client";
import { CALLOUT_MS } from "@/entities/table";
import { type RankedOptions, WIRE_KEY } from "@/shared/protocol";

type WireRecord = Record<string, unknown>;

export const GUEST_STAKE: RankedOptions = { seats: [], viewerStake: { kind: "guest" } };

export const RISING_STAKE: RankedOptions = {
    seats: [],
    viewerStake: {
        kind: "account",
        outcomesByPlace: [
            { change: "up", rank: "2d", total: 750 },
            { change: null, rank: "1d", total: 650 },
            { change: null, rank: "1d", total: 550 },
            { change: null, rank: "1d", total: 450 },
        ],
        total: 550,
    },
};

export const GAINING_STAKE: RankedOptions = {
    seats: [],
    viewerStake: {
        kind: "account",
        outcomesByPlace: [
            { change: null, rank: "1d", total: 650 },
            { change: null, rank: "1d", total: 550 },
            { change: null, rank: "1d", total: 450 },
            { change: null, rank: "1d", total: 350 },
        ],
        total: 450,
    },
};

export const LAST_DROPS_STAKE: RankedOptions = {
    seats: [],
    viewerStake: {
        kind: "account",
        outcomesByPlace: [
            { change: null, rank: "4d", total: 1200 },
            { change: null, rank: "4d", total: 1100 },
            { change: null, rank: "4d", total: 1000 },
            { change: "down", rank: "3d", total: 1000 },
        ],
        total: 1000,
    },
};

export const FIRST_DAN_STAKE: RankedOptions = {
    seats: [],
    viewerStake: {
        kind: "account",
        outcomesByPlace: [
            { change: "up", rank: "1d", total: 550 },
            { change: "up", rank: "1d", total: 450 },
            { change: "up", rank: "1d", total: 400 },
            { change: null, rank: "1k", total: 350 },
        ],
        total: 350,
    },
};

export const LAST_IS_FREE_STAKE: RankedOptions = {
    seats: [],
    viewerStake: {
        kind: "account",
        outcomesByPlace: [
            { change: null, rank: "1k", total: 300 },
            { change: null, rank: "1k", total: 200 },
            { change: null, rank: "1k", total: 150 },
            { change: null, rank: "1k", total: 100 },
        ],
        total: 100,
    },
};

type BotLevel = "easy" | "medium";
type Bots = readonly [BotLevel, BotLevel, BotLevel];

export const BOTS_BELOW_1_DAN: Bots = ["easy", "easy", "easy"];
export const BOTS_AT_1_DAN: Bots = ["medium", "easy", "easy"];
export const BOTS_AT_4_DAN: Bots = ["medium", "medium", "medium"];

type Player = LiveClient["table"]["players"][number];

function withName(player: Player, name: string): Player {
    return { ...player, name };
}

export function atRankedTable(
    rank: RankCode,
    bots: Bots,
    stake: RankedOptions,
): (state: LiveClient) => LiveClient {
    return (state) => {
        const { players } = state.table;
        const botSeats = players.flatMap(({ seat }) => (seat === state.viewerSeat ? [] : [seat]));
        const seats = players.map(({ seat }): RankedOptions["seats"][number] => {
            const level = bots[botSeats.indexOf(seat)];
            return level === undefined ? { kind: "person", rank } : { kind: "bot", level };
        });
        const botNames = bots.map((level, index) => {
            const number = bots.slice(0, index + 1).filter((other) => other === level).length;
            return `ai-${level}-${String(number)}`;
        });
        const ranked = { ...stake, seats };
        return {
            ...state,
            table: {
                ...state.table,
                options: { hints: true, ranked, testPlay: false },
                players: players.map((player) =>
                    withName(player, botNames[botSeats.indexOf(player.seat)] ?? player.name),
                ),
            },
        };
    };
}

type Standing = NonNullable<LiveClient["table"]["gameEndResult"]>["standings"][number];

function withSeat(standing: Standing, seat: number): Standing {
    return { ...standing, seat };
}

export function viewerLast(state: LiveClient): LiveClient {
    const { gameEndResult } = state.table;
    if (gameEndResult === null) {
        throw new Error("The checkpoint holds no game's end to finish last in");
    }
    const { standings } = gameEndResult;
    const others = standings.filter(({ seat }) => seat !== state.viewerSeat);
    const seats = [...others.map(({ seat }) => seat), state.viewerSeat ?? 0];
    return {
        ...state,
        table: {
            ...state.table,
            gameEndResult: {
                standings: standings.map((standing, index) =>
                    withSeat(standing, seats[index] ?? standing.seat),
                ),
                winnerSeat: seats[0] ?? 0,
            },
        },
    };
}

type WireProgress = readonly [rank: RankCode, total: number, barStart: number, barEnd: number];

function wireProgress([rank, total, start, end]: WireProgress): WireRecord {
    return {
        [WIRE_KEY.RANK]: rank,
        [WIRE_KEY.RANK_BAR_END]: end,
        [WIRE_KEY.RANK_BAR_START]: start,
        [WIRE_KEY.RANK_TOTAL]: total,
    };
}

interface Settled {
    readonly before: WireProgress;
    readonly after: WireProgress;
    readonly change?: "up" | "down";
    readonly next: readonly [rank: RankCode, pointsMissing: number, worstPlace?: number];
    readonly unlocksAchievements?: boolean;
}

const SETTLED = {
    drop: {
        after: ["3d", 1000, 700, 1300],
        before: ["4d", 1000, 1000, 1600],
        change: "down",
        next: ["4d", 300],
    },
    gain: {
        after: ["1d", 650, 100, 700],
        before: ["1d", 450, 100, 700],
        next: ["2d", 50, 2],
    },
    no_change: {
        after: ["1k", 100, 100, 400],
        before: ["1k", 100, 100, 400],
        next: ["1d", 300],
    },
    rise: {
        after: ["1d", 550, 100, 700],
        before: ["1k", 350, 100, 400],
        change: "up",
        next: ["2d", 150, 1],
        unlocksAchievements: true,
    },
} as const satisfies Readonly<Record<string, Settled>>;

function settledMessage({ after, before, change, next }: Settled): WireRecord {
    const [rank, pointsMissing, worstPlace] = next;
    return {
        [WIRE_KEY.RANK_AFTER]: wireProgress(after),
        [WIRE_KEY.RANK_BEFORE]: wireProgress(before),
        [WIRE_KEY.RANK_CHANGE]: change,
        [WIRE_KEY.RANK_NEXT_STEP]: {
            [WIRE_KEY.RANK]: rank,
            [WIRE_KEY.RANK_FIRST_PAYS]: 200,
            [WIRE_KEY.RANK_POINTS_MISSING]: pointsMissing,
            [WIRE_KEY.RANK_WORST_PLACE]: worstPlace,
        },
        [WIRE_KEY.SESSION_TYPE]: "ranked_settled",
    };
}

function unlockedMessage(): WireRecord {
    return {
        [WIRE_KEY.ACHIEVEMENTS]: [
            { [WIRE_KEY.ACHIEVEMENT_ID]: 2001, [WIRE_KEY.ACHIEVEMENT_TIER]: "bronze" },
            { [WIRE_KEY.ACHIEVEMENT_ID]: 4039, [WIRE_KEY.ACHIEVEMENT_TIER]: "silver" },
            { [WIRE_KEY.ACHIEVEMENT_ID]: 3014, [WIRE_KEY.ACHIEVEMENT_TIER]: "gold" },
            { [WIRE_KEY.ACHIEVEMENT_ID]: 2031, [WIRE_KEY.ACHIEVEMENT_TIER]: "bronze" },
            { [WIRE_KEY.ACHIEVEMENT_ID]: 4005, [WIRE_KEY.ACHIEVEMENT_TIER]: "bronze" },
        ],
        [WIRE_KEY.SESSION_TYPE]: "achievements_unlocked",
    };
}

export function endsUnsettled({ now }: LiveClient): readonly LiveEvent[] {
    const at = now + CALLOUT_MS;
    return [
        { at, kind: "tick" },
        { at, intent: { type: "confirm_result" }, kind: "intent" },
    ];
}

export function endsSettled(
    settled: keyof typeof SETTLED,
): (state: LiveClient) => readonly LiveEvent[] {
    return (state) => {
        const story: Settled = SETTLED[settled];
        const raws = [
            ...(story.unlocksAchievements === true ? [unlockedMessage()] : []),
            settledMessage(story),
        ];
        const messages = raws.map((raw): LiveEvent => ({
            at: state.now,
            kind: "server_message",
            raw,
        }));
        return [...messages, ...endsUnsettled(state)];
    };
}
