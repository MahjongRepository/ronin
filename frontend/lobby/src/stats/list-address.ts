import { type GameMode } from "@/game-modes";
import {
    type PlayersListParams,
    defaultPlayersList,
    playersListAddress,
    playersListInMode,
} from "@/stats/state";

let lastPlayersList = defaultPlayersList();

export function rememberPlayersList({
    mode,
    playersPage,
    playersSort,
    showBots,
}: PlayersListParams): void {
    lastPlayersList = { mode, playersPage, playersSort, showBots };
}

export function playersListHref(mode: GameMode | null): string {
    return playersListAddress(
        mode === null ? lastPlayersList : playersListInMode(lastPlayersList, mode),
    );
}
