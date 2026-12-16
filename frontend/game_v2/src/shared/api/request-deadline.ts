/** A request's own signal: aborted with `signal`, or once its time runs out; `release` drops both. */
interface BoundedSignal {
    readonly signal: AbortSignal;
    readonly timedOut: () => boolean;
    readonly release: () => void;
}

function boundSignal(signal: AbortSignal, timeoutMs: number): BoundedSignal {
    const bounded = new AbortController();
    function abort(): void {
        bounded.abort(signal.reason);
    }
    const timer = setTimeout(() => bounded.abort(), timeoutMs);
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) {
        abort();
    }
    return {
        release: (): void => {
            clearTimeout(timer);
            signal.removeEventListener("abort", abort);
        },
        signal: bounded.signal,
        timedOut: () => bounded.signal.aborted && !signal.aborted,
    };
}

/**
 * Run `request`, its body included, on a signal of its own: it rejects with a `TimeoutError` once `timeoutMs` passes
 * without its answer, with an `AbortError` once `signal` aborts, and as `request` does otherwise. The signals are
 * joined by hand: `AbortSignal.any` is newer than the supported Safari.
 */
export async function requestWithDeadline<Answer>(
    request: (signal: AbortSignal) => Promise<Answer>,
    signal: AbortSignal,
    timeoutMs: number,
): Promise<Answer> {
    const bounded = boundSignal(signal, timeoutMs);
    try {
        return await request(bounded.signal);
    } catch (error: unknown) {
        throw bounded.timedOut()
            ? new DOMException(`The request timed out after ${timeoutMs} ms`, "TimeoutError")
            : error;
    } finally {
        bounded.release();
    }
}
