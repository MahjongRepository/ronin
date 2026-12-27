import { type TemplateResult, html, render } from "lit-html";

import { openLobbyDialog, registerDialogDismissal } from "@/lobby-dialog";

export interface Question {
    readonly confirm: string;
    readonly detail: string;
    /** Confirming loses nothing, so its button is the one in focus and has no danger colour. */
    readonly harmless?: boolean;
    readonly onConfirm: () => void;
    readonly refuse: string;
    readonly title: string;
}

const TITLE_ID = "lobby-question-title";
const DETAIL_ID = "lobby-question-detail";

let shown: HTMLDialogElement | null = null;
let waiting: Question | null = null;

export function dismissQuestion(): void {
    shown?.close();
}

registerDialogDismissal(() => {
    waiting = null;
    dismissQuestion();
});

function questionTemplate(question: Question): TemplateResult {
    function confirm(): void {
        dismissQuestion();
        question.onConfirm();
    }
    const harmless = question.harmless === true;
    return html`<div class="lobby-dialog__panel lobby-question">
        <h2 id=${TITLE_ID}>${question.title}</h2>
        <p id=${DETAIL_ID}>${question.detail}</p>
        <div class="lobby-question__answers">
            <button
                type="button"
                class="secondary"
                ?autofocus=${!harmless}
                @click=${dismissQuestion}
            >
                ${question.refuse}
            </button>
            <button
                type="button"
                class=${harmless ? "" : "lobby-question__confirm"}
                ?autofocus=${harmless}
                @click=${confirm}
            >
                ${question.confirm}
            </button>
        </div>
    </div>`;
}

/** Ask now, or once the question already open is answered. */
export function askQuestion(question: Question): void {
    if (shown !== null) {
        waiting = question;
        return;
    }
    shown = openLobbyDialog({
        draw: (dialog) => {
            dialog.setAttribute("role", "alertdialog");
            dialog.setAttribute("aria-labelledby", TITLE_ID);
            dialog.setAttribute("aria-describedby", DETAIL_ID);
            render(questionTemplate(question), dialog);
        },
        onClose: () => {
            shown = null;
            const next = waiting;
            waiting = null;
            if (next !== null) {
                askQuestion(next);
            }
        },
    });
}
