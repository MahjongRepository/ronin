import "@ronin/shared/copying-array-methods";
import "@/styles/lobby-app.scss";
import { startLobbyApp, startRetainedPage } from "@/app/start";
import { loadLanguage, pageLocale } from "@/i18n";

if (import.meta.env.DEV) {
    void import("@/styles/development.scss");
}

const LANGUAGE_RETRY_MS = 3000;

async function start(): Promise<void> {
    try {
        await loadLanguage(pageLocale());
    } catch (error: unknown) {
        console.error("The page's language did not load:", error);
        setTimeout(() => void start(), LANGUAGE_RETRY_MS);
        return;
    }
    const spaHost = document.getElementById("lobby-spa");
    if (spaHost) {
        startLobbyApp(spaHost);
    } else {
        startRetainedPage();
    }
}

void start();
