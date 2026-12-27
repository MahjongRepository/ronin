const PAGE_CHECK_TIMEOUT_MS = 10_000;

function entryScriptOf(page: Document): string | null {
    return page.querySelector('script[type="module"][src]')?.getAttribute("src") ?? null;
}

/** Whether a dialog, which may hold unsaved input, is open. */
export function dialogIsOpen(): boolean {
    return document.querySelector("dialog[open]") !== null;
}

/** The release behind the server's page at this address, told by its entry script; "unknown" without a usable answer. */
export async function servedRelease(): Promise<"newer" | "same" | "unknown"> {
    const own = entryScriptOf(document);
    if (own === null) {
        return "unknown";
    }
    try {
        const response = await fetch(window.location.href, {
            cache: "no-store",
            signal: AbortSignal.timeout(PAGE_CHECK_TIMEOUT_MS),
        });
        if (!response.ok) {
            return "unknown";
        }
        const page = new DOMParser().parseFromString(await response.text(), "text/html");
        const served = entryScriptOf(page);
        if (served === null) {
            return "unknown";
        }
        return served === own ? "same" : "newer";
    } catch (error: unknown) {
        console.warn("The page's release was not checked:", error);
        return "unknown";
    }
}
