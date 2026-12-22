const CALL_GATHER = "call-gather";

export interface CallGather {
    readonly settlesIn: number;
    readonly landsIn?: number;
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
