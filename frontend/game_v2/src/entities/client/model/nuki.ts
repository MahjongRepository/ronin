import { CALL_TYPE } from "@/shared/protocol";

import { type Decision, type Offer } from "./types";

export function firstOfEqualNorths(offers: readonly Offer[]): readonly Offer[] {
    return offers.filter((offer) => offer.kind === "nuki").slice(0, 1);
}

export function northOfferedForRon(decision: Decision | null): number | undefined {
    return decision?.kind === "call" && decision.callType === CALL_TYPE.NUKI
        ? decision.tileId
        : undefined;
}
