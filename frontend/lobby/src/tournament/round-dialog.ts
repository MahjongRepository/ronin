import { type ApiResult, apiPost, isRecord } from "@/api";
import { readNames } from "@/current-games";
import { openLobbyDialog, registerDialogDismissal } from "@/lobby-dialog";
import { tournamentApiPath } from "@/tournament/handlers";
import { fetchResults } from "@/tournament/results-loader";
import {
    type RoundBots,
    type RoundDraft,
    type RoundFailure,
    type Seating,
    type UnstartedTable,
    buildLadder,
    hasTypedPositions,
    keepTables,
    planRound,
} from "@/tournament/round";
import { type RoundActions, drawRoundDialog } from "@/tournament/round-dialog-ui";
import { type TournamentState, hasEnded, isLive } from "@/tournament/state";

export interface RoundDialog {
    readonly close: () => void;
    readonly open: () => void;
    readonly redraw: () => void;
    readonly refreshLadder: () => void;
}

interface RoundDialogDeps {
    readonly state: TournamentState;
    readonly tournamentId: string;
}

let shown: HTMLDialogElement | null = null;

function dismiss(): void {
    shown?.close();
}

registerDialogDismissal(dismiss);

function readUnstarted(data: unknown): readonly UnstartedTable[] | null {
    if (!isRecord(data) || !Array.isArray(data.tables)) {
        return null;
    }
    const tables: UnstartedTable[] = [];
    for (const [index, table] of data.tables.entries()) {
        const players = isRecord(table) ? readNames(table) : null;
        if (!isRecord(table) || players === null) {
            return null;
        }
        if (typeof table.game_id !== "string") {
            tables.push({ code: String(table.error), index, players });
        }
    }
    return tables;
}

function readFailure(result: ApiResult): RoundFailure | null {
    if (!result.ok) {
        const players = isRecord(result.data) ? readNames(result.data) : null;
        return { code: result.error, kind: "refused", players: players ?? [] };
    }
    const tables = readUnstarted(result.data);
    if (tables === null) {
        return { code: "invalid_answer", kind: "refused", players: [] };
    }
    return tables.length === 0 ? null : { kind: "unstarted", tables };
}

export function createRoundDialog({ state, tournamentId }: RoundDialogDeps): RoundDialog {
    let dialog: HTMLDialogElement | null = null;

    function change(next: Partial<RoundDraft>): void {
        state.round = { ...state.round, ...next };
        redraw();
    }

    async function loadLadder(): Promise<void> {
        const opened = dialog;
        const results = await fetchResults(tournamentId);
        const isKept =
            state.round.ladder !== null && (results === null || hasTypedPositions(state.round));
        if (dialog !== null && dialog === opened && !isKept) {
            change({
                ladder: results === null ? null : buildLadder(results, state.players),
                ladderFailed: results === null,
            });
        }
    }

    async function start(): Promise<void> {
        const plan = planRound(state.round, state.players);
        const isReady = plan.problem === null && plan.tableCount > 0;
        if (!isReady || state.round.starting !== null || !isLive(state)) {
            return;
        }
        change({ failure: null, starting: plan });
        const { bots, seating } = state.round;
        const failure = readFailure(
            await apiPost(`${tournamentApiPath(tournamentId)}/games`, {
                ...(bots === null ? {} : { bots }),
                players: plan.players,
                seating,
            }),
        );
        change({ failure, starting: null });
        if (failure?.kind === "unstarted" && seating === "manual") {
            change({ positions: keepTables(state.round.positions, failure.tables) });
        }
        if (failure === null) {
            dialog?.close();
        } else {
            console.error("tournament games not started", failure);
        }
    }

    function loadFromScratch(): void {
        change({ ladder: null, ladderFailed: false });
        void loadLadder();
    }

    function chooseSeating(seating: Seating): void {
        change({ failure: null, seating });
        dialog?.querySelector(".round-body")?.scrollTo(0, 0);
    }

    const actions: RoundActions = {
        cancel: () => dialog?.close(),
        chooseBots: (bots: RoundBots) => change({ bots, failure: null }),
        chooseSeating,
        editPositions: (positions) => change({ failure: null, positions }),
        pick: (name, picked) =>
            change({ failure: null, picks: new Map([...state.round.picks, [name, picked]]) }),
        retry: loadFromScratch,
        start: () => void start(),
    };

    function redraw(): void {
        if (dialog === null) {
            return;
        }
        if (hasEnded(state)) {
            dialog.close();
            return;
        }
        drawRoundDialog(dialog, { actions, state });
    }

    return {
        close: () => dialog?.close(),
        open: () => {
            dialog = openLobbyDialog({
                draw: (element) => drawRoundDialog(element, { actions, state }),
                onClose: () => {
                    dialog = null;
                    shown = null;
                    state.round = { ...state.round, failure: null, positions: "" };
                },
            });
            shown = dialog;
            loadFromScratch();
        },
        redraw,
        refreshLadder: () => {
            if (dialog !== null) {
                void loadLadder();
            }
        },
    };
}
