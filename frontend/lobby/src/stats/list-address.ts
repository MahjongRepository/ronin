import { type GameMode, type LengthChoice } from "@/game-modes";
import {
    type PlayersListParams,
    defaultPlayersList,
    playersListAddress,
    playersListInMode,
    playersListOfLength,
} from "@/stats/state";

let lastPlayersList = defaultPlayersList();

export function rememberPlayersList({
    length,
    mode,
    playersPage,
    playersSort,
    showBots,
}: PlayersListParams): void {
    lastPlayersList = { length, mode, playersPage, playersSort, showBots };
}

export function playersListHref(mode: GameMode | null, length: LengthChoice): string {
    return playersListAddress(
        mode === null
            ? lastPlayersList
            : playersListOfLength(playersListInMode(lastPlayersList, mode), length),
    );
}
