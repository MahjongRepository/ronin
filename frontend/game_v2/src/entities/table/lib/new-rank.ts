import { type RankCode } from "@ronin/shared/rank-names";

import { type TableState } from "@/entities/table/model/types";
import { type RankedSettledMessage } from "@/shared/protocol";

export interface NewRankDisplay {
    readonly playerName: string;
    readonly rank: RankCode;
}

export function newRankDisplay(
    { phase, players }: TableState,
    viewerSeat: number | null,
    settled: RankedSettledMessage | null,
): NewRankDisplay | null {
    const viewer = players.find(({ seat }) => seat === viewerSeat);
    if (phase !== "game_ended" || viewer === undefined || settled?.change !== "up") {
        return null;
    }
    return { playerName: viewer.name, rank: settled.after.rank };
}
