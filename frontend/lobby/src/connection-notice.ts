import { type MessageKey, t } from "@/i18n";

export type ConnectionProblem = "interrupted" | "lost";

const TEXTS: Readonly<Record<ConnectionProblem, MessageKey>> = {
    interrupted: "connection.interrupted",
    lost: "connection.lost",
};

let shown: { readonly element: HTMLElement; readonly problem: ConnectionProblem } | null = null;

/** Put the notice where the player can read it: in the open dialog, which makes the rest of the page inert, else on the page. */
export function placeConnectionNotice(): void {
    if (shown === null) {
        return;
    }
    const host = [...document.querySelectorAll("dialog[open]")].at(-1) ?? document.body;
    if (shown.element.parentElement !== host) {
        host.append(shown.element);
    }
}

export function redrawConnectionNotice(): void {
    if (shown !== null) {
        shown.element.textContent = t(TEXTS[shown.problem]);
    }
}

/** Float the one notice of the page's connection over it, or take it away; it reserves no room, so nothing moves. */
export function showConnectionProblem(problem: ConnectionProblem | null): void {
    if (problem === (shown?.problem ?? null)) {
        return;
    }
    if (problem === null) {
        shown?.element.remove();
        shown = null;
        return;
    }
    const element = shown?.element ?? document.createElement("div");
    shown = { element, problem };
    if (!element.isConnected) {
        element.className = "connection-notice";
        element.setAttribute("role", "alert");
        placeConnectionNotice();
    }
    redrawConnectionNotice();
}
