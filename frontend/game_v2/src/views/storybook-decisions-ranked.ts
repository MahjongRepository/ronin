import { type RankCode } from "@ronin/shared/rank-names";

import { type LiveClient, type LiveEvent } from "@/entities/client";
import { CALLOUT_MS } from "@/entities/table";
import { type RankedOptions, WIRE_KEY } from "@/shared/protocol";

type WireRecord = Record<string, unknown>;

export const RISING_STAKE: RankedOptions = {
    seats: [],
    viewerStake: {
        outcomesByPlace: [
            { change: "up", points: 250, rank: "2d" },
            { change: null, points: 350, rank: "1d" },
            { change: null, points: 250, rank: "1d" },
            { change: null, points: 150, rank: "1d" },
        ],
        points: 250,
    },
};

export const GAINING_STAKE: RankedOptions = {
    seats: [],
    viewerStake: {
        outcomesByPlace: [
            { change: null, points: 300, rank: "1d" },
            { change: null, points: 200, rank: "1d" },
            { change: null, points: 100, rank: "1d" },
            { change: null, points: 0, rank: "1d" },
        ],
        points: 100,
    },
};

export const LAST_DROPS_STAKE: RankedOptions = {
    seats: [],
    viewerStake: {
        outcomesByPlace: [
            { change: null, points: 200, rank: "4d" },
            { change: null, points: 100, rank: "4d" },
            { change: null, points: 0, rank: "4d" },
            { change: "down", points: 300, rank: "3d" },
        ],
        points: 0,
    },
};

export const FIRST_DAN_STAKE: RankedOptions = {
    seats: [],
    viewerStake: {
        outcomesByPlace: [
            { change: "up", points: 200, rank: "1d" },
            { change: "up", points: 200, rank: "1d" },
            { change: "up", points: 200, rank: "1d" },
            { change: null, points: 250, rank: "1k" },
        ],
        points: 250,
    },
};

export const FOURTH_DAN_STAKE: RankedOptions = {
    seats: [],
    viewerStake: {
        outcomesByPlace: [
            { change: "up", points: 400, rank: "4d" },
            { change: "up", points: 400, rank: "4d" },
            { change: null, points: 550, rank: "3d" },
            { change: null, points: 450, rank: "3d" },
        ],
        points: 550,
    },
};

export const LAST_IS_FREE_STAKE: RankedOptions = {
    seats: [],
    viewerStake: {
        outcomesByPlace: [
            { change: null, points: 200, rank: "1k" },
            { change: null, points: 100, rank: "1k" },
            { change: null, points: 50, rank: "1k" },
            { change: null, points: 0, rank: "1k" },
        ],
        points: 0,
    },
};

type BotLevel = "easy" | "medium";
type Bots = readonly [BotLevel, BotLevel, BotLevel];

export const BOTS_BELOW_1_DAN: Bots = ["easy", "easy", "easy"];
export const BOTS_AT_1_DAN: Bots = ["medium", "easy", "easy"];
export const BOTS_FROM_3_DAN: Bots = ["medium", "medium", "medium"];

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

type WireProgress = readonly [rank: RankCode, points: number, needed: number];

function wireProgress([rank, points, needed]: WireProgress): WireRecord {
    return {
        [WIRE_KEY.RANK]: rank,
        [WIRE_KEY.RANK_NEEDED]: needed,
        [WIRE_KEY.RANK_POINTS]: points,
    };
}

interface Settled {
    readonly before: WireProgress;
    readonly after: WireProgress;
    readonly change?: "up" | "down";
    readonly unlocksAchievements?: boolean;
}

const SETTLED = {
    drop: {
        after: ["3d", 300, 600],
        before: ["4d", 0, 800],
        change: "down",
    },
    gain: {
        after: ["1d", 300, 400],
        before: ["1d", 100, 400],
    },
    no_change: {
        after: ["1k", 0, 300],
        before: ["1k", 0, 300],
    },
    rise: {
        after: ["4d", 400, 800],
        before: ["3d", 550, 600],
        change: "up",
        unlocksAchievements: true,
    },
} as const satisfies Readonly<Record<string, Settled>>;

function settledMessage({ after, before, change }: Settled): WireRecord {
    return {
        [WIRE_KEY.RANK_AFTER]: wireProgress(after),
        [WIRE_KEY.RANK_BEFORE]: wireProgress(before),
        [WIRE_KEY.RANK_CHANGE]: change,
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

function resultShown({ now }: LiveClient): LiveEvent {
    return { at: now + CALLOUT_MS, kind: "tick" };
}

export function endsUnsettled(state: LiveClient): readonly LiveEvent[] {
    const shown = resultShown(state);
    return [shown, { at: shown.at, intent: { type: "confirm_result" }, kind: "intent" }];
}

function settledMessages(settled: keyof typeof SETTLED, { now }: LiveClient): readonly LiveEvent[] {
    const story: Settled = SETTLED[settled];
    const raws = [
        ...(story.unlocksAchievements === true ? [unlockedMessage()] : []),
        settledMessage(story),
    ];
    return raws.map((raw): LiveEvent => ({ at: now, kind: "server_message", raw }));
}

export function lastResultSettled(
    settled: keyof typeof SETTLED,
): (state: LiveClient) => readonly LiveEvent[] {
    return (state) => [...settledMessages(settled, state), resultShown(state)];
}

export function endsSettled(
    settled: keyof typeof SETTLED,
): (state: LiveClient) => readonly LiveEvent[] {
    return (state) => [...settledMessages(settled, state), ...endsUnsettled(state)];
}
