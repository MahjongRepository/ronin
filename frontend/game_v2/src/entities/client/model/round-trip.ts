import { type SessionStatusDisplay } from "@/entities/session";
import { t } from "@/shared/i18n";
import { CONNECTION_STATUS, type ConnectionStatus } from "@/shared/protocol";

import { describePlayerClientStatus } from "./client-status";
import { type PlayUi } from "./play-ui";
import { type LiveClient } from "./types";

/** The socket's round trip and whether it is slow enough for the settings cog to warn of it. */
export interface RoundTripDisplay {
    readonly ms: number;
    readonly slow: boolean;
}

/** The settings cog's mark: a dot in its tone (a slow round trip's badge), and the word its label reads out. */
export interface CogAlert {
    readonly tone: ConnectionStatus | "slow";
    readonly word: string;
}

/** What the page shows of its connection: the session's status, the round trip while connected, and the cog's mark. */
export interface ConnectionDisplay {
    readonly status: SessionStatusDisplay;
    readonly roundTrip: RoundTripDisplay | null;
    readonly cogAlert: CogAlert | null;
}

/** From it on the player feels the lag on every own discard, so the settings cog warns of it. */
export const POOR_ROUND_TRIP_MS = 400;

/** From it on a move looks stuck before it shows, so the board says why; it stops only well below, to stand steady. */
export const SLOW_LINK_ROUND_TRIP_MS = 1000;
const SLOW_LINK_OVER_MS = 700;

/** Whether the board says that the link is slow, from the round trip and whether it said so before. */
export function isLinkSlow(roundTripMs: number | null, before: boolean): boolean {
    return (
        roundTripMs !== null &&
        roundTripMs >= (before ? SLOW_LINK_OVER_MS : SLOW_LINK_ROUND_TRIP_MS)
    );
}

/**
 * The connection's display from the session's status and the socket's round trip: the round trip only while the
 * status reads connected, and the cog marked by the status while it has a word to say (a drop, an end), else by a slow
 * round trip, unless the server stalls: the board's notice says that, so the cog leaves the round trip out meanwhile.
 */
export function connectionDisplay(
    status: SessionStatusDisplay,
    roundTripMs: number | null,
    stalled: boolean,
): ConnectionDisplay {
    const roundTrip =
        status.tone === CONNECTION_STATUS.CONNECTED && roundTripMs !== null
            ? { ms: roundTripMs, slow: roundTripMs >= POOR_ROUND_TRIP_MS }
            : null;
    return { cogAlert: cogAlert(status, stalled ? null : roundTrip), roundTrip, status };
}

function cogAlert(
    status: SessionStatusDisplay,
    roundTrip: RoundTripDisplay | null,
): CogAlert | null {
    if (status.word !== "") {
        return { tone: status.tone, word: status.word };
    }
    return roundTrip?.slow === true ? { tone: "slow", word: t("game.status.word.slow") } : null;
}

export function roundTripShowsAnew(state: LiveClient, before: PlayUi, after: PlayUi): boolean {
    const status = describePlayerClientStatus(state);
    const [shown, next] = [before, after].map(
        ({ roundTripMs, serverStalled }) =>
            connectionDisplay(status, roundTripMs, serverStalled).cogAlert?.tone,
    );
    return after.settingsOpen || shown !== next || before.linkSlow !== after.linkSlow;
}
