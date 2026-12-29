import { type MessageKey, t } from "@/i18n";

export type ConnectionProblem = "interrupted" | "lost" | "slow";

/** How long a page may wait for the server's answer before the notice says that the connection is slow. */
export const SLOW_REQUEST_MS = 5000;

const TEXTS: Readonly<Record<ConnectionProblem, MessageKey>> = {
    interrupted: "connection.interrupted",
    lost: "connection.lost",
    slow: "connection.slow",
};

let socketProblem: ConnectionProblem | null = null;
let slowRequests = 0;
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
function drawNotice(): void {
    const problem = socketProblem ?? (slowRequests > 0 ? "slow" : null);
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

export function showConnectionProblem(problem: ConnectionProblem | null): void {
    socketProblem = problem;
    drawNotice();
}

/** Tell the player once an answer awaited from now on is long in coming, until the returned function is called. */
export function watchSlowAnswer(): () => void {
    let isSlow = false;
    const timer = setTimeout(() => {
        isSlow = true;
        slowRequests += 1;
        drawNotice();
    }, SLOW_REQUEST_MS);
    return () => {
        clearTimeout(timer);
        if (isSlow) {
            isSlow = false;
            slowRequests -= 1;
            drawNotice();
        }
    };
}

/** Watch `answer`, since a page still loading has no socket to notice a dead link by. */
export async function noticeSlowAnswer<Answer>(answer: Promise<Answer>): Promise<Answer> {
    const stopWatching = watchSlowAnswer();
    try {
        return await answer;
    } finally {
        stopWatching();
    }
}
