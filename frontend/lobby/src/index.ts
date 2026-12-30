import "@ronin/shared/copying-array-methods";
import { watchBrowserErrors } from "@ronin/shared/browser-errors";

import "@/styles/lobby-app.scss";
import { loadPageLanguage } from "@/app/page-language";
import { startLobbyApp, startRetainedPage } from "@/app/start";

if (import.meta.env.DEV) {
    void import("@/styles/development.scss");
}

watchBrowserErrors("lobby");

async function start(): Promise<void> {
    await loadPageLanguage();
    document.querySelector("[data-shell-notice]")?.remove();
    const spaHost = document.getElementById("lobby-spa");
    if (spaHost) {
        startLobbyApp(spaHost);
    } else {
        startRetainedPage();
    }
}

void start();
