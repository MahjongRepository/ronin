import { type TemplateResult, html, render } from "lit-html";

import { openLobbyDialog, registerDialogDismissal } from "@/lobby-dialog";

export interface Question {
    readonly confirm: string;
    readonly detail: string;
    readonly onConfirm: () => void;
    readonly refuse: string;
    readonly title: string;
}

const TITLE_ID = "lobby-question-title";
const DETAIL_ID = "lobby-question-detail";

let shown: HTMLDialogElement | null = null;

export function dismissQuestion(): void {
    shown?.close();
}

registerDialogDismissal(dismissQuestion);

function questionTemplate(question: Question): TemplateResult {
    function confirm(): void {
        dismissQuestion();
        question.onConfirm();
    }
    return html`<div class="lobby-dialog__panel lobby-question">
        <h2 id=${TITLE_ID}>${question.title}</h2>
        <p id=${DETAIL_ID}>${question.detail}</p>
        <div class="lobby-question__answers">
            <button type="button" class="secondary" autofocus @click=${dismissQuestion}>
                ${question.refuse}
            </button>
            <button type="button" class="lobby-question__confirm" @click=${confirm}>
                ${question.confirm}
            </button>
        </div>
    </div>`;
}

export function askQuestion(question: Question): void {
    shown = openLobbyDialog({
        draw: (dialog) => {
            dialog.setAttribute("role", "alertdialog");
            dialog.setAttribute("aria-labelledby", TITLE_ID);
            dialog.setAttribute("aria-describedby", DETAIL_ID);
            render(questionTemplate(question), dialog);
        },
        onClose: () => {
            shown = null;
        },
    });
}
