import { PLAYERS_LIST_PATH } from "@/stats/state";

let lastPlayersList = PLAYERS_LIST_PATH;

export function rememberPlayersList(address: string): void {
    lastPlayersList = address;
}

export function playersListHref(): string {
    return lastPlayersList;
}
