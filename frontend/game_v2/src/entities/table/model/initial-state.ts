import { DEFAULT_CHARACTER } from "@ronin/shared/characters";

import { FOUR_PLAYER } from "@/shared/game-mode";

import { type PlayerState, type TableState } from "./types";

export function createInitialTableState(): TableState {
    return {
        currentPlayerSeat: 0,
        dealerSeat: 0,
        doraIndicators: [],
        firstDealerSeat: 0,
        gameEndResult: null,
        gameId: "",
        gameType: null,
        hasAkadora: true,
        hasStandardRules: true,
        honbaSticks: 0,
        inStep: true,
        lastDiscardSeat: null,
        mode: FOUR_PLAYER,
        options: null,
        phase: "pre_game",
        players: [],
        revealedSeats: [],
        riichiStickValue: null,
        riichiSticks: 0,
        roundEndResult: null,
        roundInWind: 1,
        roundNumber: 0,
        roundWind: 0,
        tileOpenToRon: null,
        tilesRemaining: 0,
        wall: null,
        wallHash: null,
        wallSalt: null,
    };
}

interface InitialPlayerParams {
    readonly isAiPlayer: boolean;
    readonly name: string;
    readonly score: number;
    readonly seat: number;
}

export function createInitialPlayerState(params: InitialPlayerParams): PlayerState {
    return {
        aiStandIn: null,
        character: DEFAULT_CHARACTER,
        concealedCount: 0,
        discards: [],
        drawnConcealed: false,
        drawnTileId: null,
        hasMissedWin: false,
        isAiPlayer: params.isAiPlayer,
        isRiichi: false,
        melds: [],
        name: params.name,
        norths: [],
        passedKinds: [],
        score: params.score,
        seat: params.seat,
        tiles: [],
    };
}
