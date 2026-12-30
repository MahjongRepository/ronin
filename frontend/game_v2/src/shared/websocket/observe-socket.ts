import { fetchObserveUrl, isAbortError, isTimeoutError } from "@/shared/api";
import { CLOSE_CODE, type ObserveAnswer, decodeObserveAnswer } from "@/shared/protocol";

/** What an observe stream reports: each message, then its loss, once, after which it reports nothing more. */
export interface ObserveHandlers {
    readonly onAnswer: (answer: ObserveAnswer) => void;
    /** The stream closed; `gone` where the server refuses it: only a reload may bring it back, after a restart. */
    readonly onLost: (gone: boolean) => void;
}

/** Open a game's observe stream from cursor `from`; returns its close, after which it reports nothing. */
export type OpenObserve = (gameId: string, from: number, handlers: ObserveHandlers) => () => void;

function logUnlessOffline(error: unknown): void {
    if (!(error instanceof TypeError) && !isTimeoutError(error)) {
        console.error("The observe stream could not be read:", error);
    }
}

/** The handlers of one stream, silent once `signal` aborts, which reporting a loss does itself. */
function untilAborted(abort: AbortController, handlers: ObserveHandlers): ObserveHandlers {
    return {
        onAnswer: (answer) => {
            if (!abort.signal.aborted) {
                handlers.onAnswer(answer);
            }
        },
        onLost: (gone) => {
            if (!abort.signal.aborted) {
                abort.abort();
                handlers.onLost(gone);
            }
        },
    };
}

function decodeMessage(data: ArrayBuffer): ObserveAnswer | null {
    try {
        return decodeObserveAnswer(new Uint8Array(data));
    } catch (error: unknown) {
        logUnlessOffline(error);
        return null;
    }
}

function listen(url: string, signal: AbortSignal, { onAnswer, onLost }: ObserveHandlers): void {
    const ws = new WebSocket(url);
    ws.binaryType = "arraybuffer";
    signal.addEventListener("abort", () => ws.close(), { once: true });
    ws.addEventListener("close", ({ code }) => onLost(code === CLOSE_CODE.NOT_OBSERVED));
    ws.addEventListener("message", ({ data }: MessageEvent<ArrayBuffer>) => {
        const answer = decodeMessage(data);
        if (answer === null) {
            onLost(false);
        } else {
            onAnswer(answer);
        }
    });
}

/** Ask the lobby for the stream's socket, then listen to it. */
async function connect(
    stream: { readonly gameId: string; readonly from: number },
    signal: AbortSignal,
    handlers: ObserveHandlers,
): Promise<void> {
    try {
        const url = await fetchObserveUrl(stream.gameId, signal);
        if (url === null) {
            handlers.onLost(true);
        } else if (!signal.aborted) {
            listen(`${url}?from=${stream.from}`, signal, handlers);
        }
    } catch (error: unknown) {
        if (!isAbortError(error)) {
            logUnlessOffline(error);
            handlers.onLost(false);
        }
    }
}

/**
 * A game's observe stream as an IO adapter: it hands on each message the game server pushes, never opens itself
 * again and decides nothing.
 */
export function openObserve(gameId: string, from: number, handlers: ObserveHandlers): () => void {
    const abort = new AbortController();
    void connect({ from, gameId }, abort.signal, untilAborted(abort, handlers));
    return () => abort.abort();
}
