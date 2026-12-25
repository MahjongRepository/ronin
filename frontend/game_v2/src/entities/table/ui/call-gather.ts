const CALL_GATHER = "call-gather";

/** How long until a call's laid tiles and its hand settle, and until the last laid tile lands. */
export interface CallGather {
    readonly settlesIn: number;
    readonly landsIn: number;
    /** The laid tile clacks as it lands, as a North does. */
    readonly clacks: boolean;
}

class CallGatherEvent extends Event {
    readonly gather: CallGather;

    constructor(gather: CallGather) {
        super(CALL_GATHER, { bubbles: true });
        this.gather = gather;
    }
}

export function announceCallGather(board: HTMLElement, gather: CallGather): void {
    board.dispatchEvent(new CallGatherEvent(gather));
}

export function followCallGathers(
    host: HTMLElement,
    follow: (gather: CallGather) => void,
): () => void {
    function listen(event: Event): void {
        if (event instanceof CallGatherEvent) {
            follow(event.gather);
        }
    }
    host.addEventListener(CALL_GATHER, listen);
    return () => host.removeEventListener(CALL_GATHER, listen);
}
