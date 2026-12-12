import { type BoardMotionPreview, type TableState, applyEvent } from "@/entities/table";
import { GAME_ERROR_CODE, type ReplayLine } from "@/shared/protocol";

import { decisionOf } from "./pending";
import { type DecisionIntent, type LiveClient } from "./types";

export type PreviewOutcome = BoardMotionPreview["outcome"];

export interface DiscardPreview {
    readonly waitId: number;
    readonly at: number;
    readonly seat: number;
    readonly tileId: number;
    readonly isRiichi: boolean;
    readonly isTsumogiri: boolean;
    readonly sequence: number;
}

export interface PreviewFacts {
    readonly sent: DiscardPreview | null;
    readonly parsed: ReplayLine | null;
}

export interface PreviewInput extends PreviewFacts {
    readonly motion: boolean;
}

export interface PreviewStep {
    readonly preview: DiscardPreview | null;
    readonly outcome: PreviewOutcome;
}

function sentTile(intent: DecisionIntent): Pick<DiscardPreview, "isRiichi" | "tileId"> | null {
    if (intent.type === "discard") {
        return { isRiichi: false, tileId: intent.tileId };
    }
    return intent.type === "choose" && intent.offer.kind === "riichi"
        ? { isRiichi: true, tileId: intent.offer.tileId }
        : null;
}

function freshlySent(before: LiveClient, after: LiveClient): DiscardPreview | null {
    const decision = decisionOf(after);
    const prior = decisionOf(before);
    if (
        decision?.status.kind !== "submitted" ||
        after.viewerSeat === null ||
        (prior?.waitId === decision.waitId && prior.status.kind === "submitted")
    ) {
        return null;
    }
    const sent = sentTile(decision.status.intent);
    const { viewerSeat } = after;
    const viewer = after.table.players.find((player) => player.seat === viewerSeat);
    return sent === null
        ? null
        : {
              ...sent,
              at: decision.status.at,
              isTsumogiri: viewer?.drawnTileId === sent.tileId,
              seat: viewerSeat,
              sequence: after.boardMotion.sequence,
              waitId: decision.waitId,
          };
}

export function previewFacts(
    before: LiveClient,
    after: LiveClient,
    parsed: ReplayLine | null,
): PreviewFacts {
    return { parsed, sent: freshlySent(before, after) };
}

function stillSent(state: LiveClient, preview: DiscardPreview, parsed: ReplayLine | null): boolean {
    const decision = decisionOf(state);
    const stale =
        parsed?.type === "error" &&
        parsed.code === GAME_ERROR_CODE.STALE_ACTION &&
        parsed.waitId === preview.waitId;
    return (
        !stale &&
        decision?.waitId === preview.waitId &&
        decision.status.kind === "submitted" &&
        state.boardMotion.sequence === preview.sequence
    );
}

function resolution(
    state: LiveClient,
    preview: DiscardPreview,
    parsed: ReplayLine | null,
): PreviewOutcome {
    if (parsed?.type === "discard" && parsed.seat === preview.seat) {
        return parsed.tileId === preview.tileId && parsed.isRiichi === preview.isRiichi
            ? "adopted"
            : "replaced";
    }
    return stillSent(state, preview, parsed) ? "none" : "replaced";
}

export function stepDiscardPreview(
    state: LiveClient,
    preview: DiscardPreview | null,
    input: PreviewInput,
): PreviewStep {
    const outcome = preview === null ? "none" : resolution(state, preview, input.parsed);
    const kept = outcome === "none" ? preview : null;
    return { outcome, preview: (input.motion ? input.sent : null) ?? kept };
}

export function projectedTable(table: TableState, preview: DiscardPreview): TableState {
    const { isRiichi, isTsumogiri, seat, tileId } = preview;
    return applyEvent(table, { isRiichi, isTsumogiri, seat, tileId, type: "discard" });
}
