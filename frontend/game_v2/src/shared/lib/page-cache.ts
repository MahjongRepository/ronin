/** A view that holds a connection, as `mountOutsideCache` keeps it. */
export interface ConnectedView {
    readonly dispose: () => void;
    /** Whether the view is done with its connection, so it may stay as it stands in a stored page. */
    readonly hasEnded: () => boolean;
}

/**
 * Keep a connected view mounted only while its page is open. A browser that stores a left page for the way back keeps
 * its socket open too, so the server would take the player for present: the view is disposed as the page is stored and
 * mounted anew as the page reopens. A page that is reloaded, closed or only hidden is never stored. Returns the unmount.
 */
export function mountOutsideCache(
    page: Pick<Window, "addEventListener">,
    mount: () => ConnectedView,
): () => void {
    const listeners = new AbortController();
    let view: ConnectedView | null = mount();
    page.addEventListener(
        "pagehide",
        ({ persisted }) => {
            if (persisted && view?.hasEnded() === false) {
                view.dispose();
                view = null;
            }
        },
        { signal: listeners.signal },
    );
    page.addEventListener(
        "pageshow",
        ({ persisted }) => {
            if (persisted) {
                view ??= mount();
            }
        },
        { signal: listeners.signal },
    );
    return () => {
        listeners.abort();
        view?.dispose();
        view = null;
    };
}
