import { servedRelease } from "@ronin/shared/replaced-release";

import { loadLanguage, pageLocale } from "@/i18n";

const RETRY_MS = 3000;

/**
 * Load the page's language, however many tries it takes: nothing can be drawn without it. A page whose release was
 * replaced meanwhile asks for files that are gone, so it reloads instead.
 */
export async function loadPageLanguage(retryMs = RETRY_MS): Promise<void> {
    try {
        await loadLanguage(pageLocale());
    } catch (error: unknown) {
        console.error("The page's language did not load:", error);
        if ((await servedRelease()) === "newer") {
            window.location.reload();
            return new Promise(() => {});
        }
        await new Promise((resolve) => {
            setTimeout(resolve, retryMs);
        });
        await loadPageLanguage(retryMs);
    }
}
