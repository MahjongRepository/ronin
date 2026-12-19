import { type Router, linkClickedInPlace } from "@ronin/shared/router";
import { type TemplateResult, html, render } from "lit-html";

import { toggleOfMenuHolding } from "@/app/chrome";
import { t } from "@/i18n";
import { openLobbyDialog, registerDialogDismissal } from "@/lobby-dialog";

interface Answers {
    readonly leave: () => void;
    readonly stay: () => void;
}

const TITLE_ID = "leave-question-title";
const DETAIL_ID = "leave-question-detail";

function questionTemplate({ leave, stay }: Answers): TemplateResult {
    return html`<div class="lobby-dialog__panel leave-question">
        <h2 id=${TITLE_ID}>${t("room.leave_question.title")}</h2>
        <p id=${DETAIL_ID}>${t("room.leave_question.detail")}</p>
        <div class="lobby-button-row">
            <button type="button" class="lobby-small-btn" autofocus @click=${stay}>
                ${t("room.leave_question.stay")}
            </button>
            <button type="button" class="outline secondary lobby-small-btn" @click=${leave}>
                ${t("room.leave")}
            </button>
        </div>
    </div>`;
}

function drawQuestion(dialog: HTMLDialogElement, leave: () => void): void {
    dialog.setAttribute("role", "alertdialog");
    dialog.setAttribute("aria-labelledby", TITLE_ID);
    dialog.setAttribute("aria-describedby", DETAIL_ID);
    render(questionTemplate({ leave, stay: () => dialog.close() }), dialog);
}

export function askBeforeGivingUpSeat(nav: HTMLElement, router: Router): void {
    let shown: HTMLDialogElement | null = null;

    function ask(url: string): void {
        shown = openLobbyDialog({
            draw: (dialog) => {
                drawQuestion(dialog, () => {
                    dialog.close();
                    router.navigate(url, { replace: true });
                });
            },
            onClose: () => {
                shown = null;
            },
        });
    }

    nav.addEventListener("click", (event) => {
        const link = linkClickedInPlace(event);
        if (link === null || !router.leavingGivesUpSeat()) {
            return;
        }
        event.preventDefault();
        toggleOfMenuHolding(link)?.focus();
        ask(link.href);
    });
    registerDialogDismissal(() => shown?.close());
}
