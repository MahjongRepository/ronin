const PAGE_CHECK_TIMEOUT_MS = 10_000;

function entryScriptOf(page: Document): string | null {
    return page.querySelector('script[type="module"][src]')?.getAttribute("src") ?? null;
}

/** Whether a dialog, which may hold unsaved input, is open. */
export function dialogIsOpen(): boolean {
    return document.querySelector("dialog[open]") !== null;
}

/** Whether the server's page at this address starts from another script than this tab's, whose files are gone then. */
export async function runsReplacedRelease(): Promise<boolean> {
    const own = entryScriptOf(document);
    if (own === null) {
        return false;
    }
    try {
        const response = await fetch(window.location.href, {
            cache: "no-store",
            signal: AbortSignal.timeout(PAGE_CHECK_TIMEOUT_MS),
        });
        if (!response.ok) {
            return false;
        }
        const page = new DOMParser().parseFromString(await response.text(), "text/html");
        const served = entryScriptOf(page);
        return served !== null && served !== own;
    } catch (error: unknown) {
        console.warn("The page's release was not checked:", error);
        return false;
    }
}
