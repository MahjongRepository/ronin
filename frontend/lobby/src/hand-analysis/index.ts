import { type MountedView } from "@ronin/shared/router";
import { type TileFace } from "@ronin/shared/tile-faces";
import { restoreTileLabels } from "@ronin/shared/tile-labels";
import { restoreTileSet } from "@ronin/shared/tile-set";
import { followTileSprite } from "@ronin/shared/tile-sprite";
import { restoreWindScript } from "@ronin/shared/winds";

import { type ApiResult, apiGet } from "@/api";
import { reportUnknownAnalysisError } from "@/hand-analysis/errors";
import { discardNotation, randomHandNotation } from "@/hand-analysis/hand-edits";
import {
    type AnalysedHand,
    type Outcome,
    addressedHand,
    cleanNotation,
    createHandAnalysisState,
    handAddress,
    handAnalysisApiPath,
    marksWorseDiscard,
    parseHandAnalysis,
} from "@/hand-analysis/state";
import { type HandAnalysisActions, renderHandAnalysis } from "@/hand-analysis/ui";
import { dismissLobbyDialogs } from "@/lobby-dialog";

const TILE_LABEL_ATTRIBUTES = ["data-tile-labels", "data-winds"];

function outcomeOf(result: ApiResult, yourDiscard: string | null): Outcome {
    if (!result.ok) {
        return { error: result.error, kind: "failed" };
    }
    const analysis = parseHandAnalysis(result.data);
    return analysis === null
        ? { error: "invalid_answer", kind: "failed" }
        : { analysis, kind: "shown", yourDiscard };
}

function followTiles(redraw: () => void): () => void {
    restoreWindScript();
    restoreTileLabels();
    restoreTileSet();
    const stopSprite = followTileSprite();
    const labels = new MutationObserver(redraw);
    labels.observe(document.documentElement, { attributeFilter: TILE_LABEL_ATTRIBUTES });
    return () => {
        stopSprite();
        labels.disconnect();
    };
}

export function mountHandAnalysisView(host: HTMLElement, url: URL): MountedView {
    const state = createHandAnalysisState(url);
    let latestRequest = 0;
    let disposed = false;

    function render(): void {
        renderHandAnalysis(host, state, actions);
    }

    async function analyse(hand: AnalysedHand): Promise<boolean> {
        latestRequest += 1;
        const request = latestRequest;
        const outcome = outcomeOf(await apiGet(handAnalysisApiPath(hand)), hand.discard);
        if (disposed || request !== latestRequest) {
            return false;
        }
        if (outcome.kind === "failed") {
            reportUnknownAnalysisError(outcome.error);
        }
        state.notation = hand.notation;
        state.outcome = outcome;
        state.worseShown ||= marksWorseDiscard(state);
        return outcome.kind === "shown";
    }

    async function analyseNext(notation: string): Promise<void> {
        const hand = { discard: null, mode: state.address.mode, notation };
        const shown = await analyse(hand);
        if (shown && handAddress(hand) !== handAddress(state.address)) {
            dismissLobbyDialogs();
            window.history.pushState(null, "", handAddress(hand));
            state.address = hand;
        }
        if (!disposed) {
            render();
        }
    }

    async function analyseAddress(): Promise<void> {
        if (state.address.notation === "") {
            state.address = { ...state.address, notation: randomHandNotation(state.address.mode) };
            window.history.replaceState(window.history.state, "", handAddress(state.address));
        }
        await analyse(state.address);
        if (!disposed) {
            render();
        }
    }

    const actions: HandAnalysisActions = {
        discard: (hand: readonly TileFace[], face: TileFace) => {
            void analyseNext(discardNotation(hand, face, state.address.mode));
        },
        randomHand: () => void analyseNext(randomHandNotation(state.address.mode)),
        show: (notation) => void analyseNext(notation),
        showWorse: (shown) => {
            state.worseShown = shown;
            render();
        },
        submit: () => void analyseNext(cleanNotation(state.notation)),
        toggleOption: (option) => {
            state.options = { ...state.options, [option]: !state.options[option] };
            state.worseShown ||= marksWorseDiscard(state);
            render();
        },
        type: (notation) => {
            state.notation = notation;
        },
    };

    const stopFollowingTiles = followTiles(render);
    render();
    void analyseAddress();
    return {
        rerender: render,
        unmount: () => {
            disposed = true;
            stopFollowingTiles();
        },
        update: (address) => {
            if (
                address.search !== "" &&
                handAddress(addressedHand(address)) === handAddress(state.address)
            ) {
                return;
            }
            state.address = addressedHand(address);
            render();
            void analyseAddress();
        },
    };
}
