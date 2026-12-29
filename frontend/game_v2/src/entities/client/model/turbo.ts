import { type LiveClient } from "./types";

const TURBO_TURN_SECONDS = 1;

export function isTurbo({ timer }: Pick<LiveClient, "timer">): boolean {
    return timer !== null && timer.baseTurnSeconds <= TURBO_TURN_SECONDS;
}
