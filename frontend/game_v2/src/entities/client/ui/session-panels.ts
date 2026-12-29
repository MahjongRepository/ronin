import { type TemplateResult, html, nothing } from "lit-html";

import { type PlayCommand } from "@/entities/client/model/play-ui";
import { type FailureDisplay } from "@/entities/client/model/session-end";
import { PANEL_CONTROL_FOCUS_KEY } from "@/entities/table";
import { t } from "@/shared/i18n";
import { focusOnFirstRender, keepTabInside } from "@/shared/ui";

const LEAVE: PlayCommand = { intent: { type: "leave" }, kind: "intent" };
const STAY: PlayCommand = { kind: "cancel_leave" };
const RELOAD: PlayCommand = { kind: "reload" };

interface LeaveQuestionProps {
    readonly title: string;
    /** What leaving costs, where it costs anything. */
    readonly detail?: string;
    readonly onStay: () => void;
    readonly leave:
        | { readonly kind: "button"; readonly onLeave: () => void }
        | { readonly kind: "link"; readonly href: string };
}

/** A link that stands as a button takes Space as one does. */
function followOnSpace(event: KeyboardEvent): void {
    if (event.key === " " && event.currentTarget instanceof HTMLElement) {
        event.preventDefault();
        event.currentTarget.click();
    }
}

function LeaveAnswer(leave: LeaveQuestionProps["leave"]): TemplateResult {
    return leave.kind === "link"
        ? html`<a href=${leave.href} role="button" @keydown=${followOnSpace} data-focus-key=${PANEL_CONTROL_FOCUS_KEY} class="secondary leave-confirm__leave">${t("game.leave.leave")}</a>`
        : html`<button type="button" data-focus-key=${PANEL_CONTROL_FOCUS_KEY} class="secondary leave-confirm__leave" @click=${leave.onLeave}>${t("game.leave.leave")}</button>`;
}

/**
 * The question leaving asks, modal while the page makes the rest inert: Stay, the safe default, is the
 * primary action and takes the focus, Tab stays among its buttons, Escape stays too, and Leave is the secondary,
 * destructive one.
 */
export function LeaveQuestion({
    detail,
    leave,
    onStay,
    title,
}: LeaveQuestionProps): TemplateResult {
    function onKeydown(event: KeyboardEvent): void {
        if (event.key === "Tab") {
            keepTabInside(event);
            return;
        }
        if (event.key === "Escape") {
            event.preventDefault();
            onStay();
        }
    }
    return html`<div
        class="leave-confirm"
        role="alertdialog"
        aria-modal="true"
        aria-label=${title}
        @keydown=${onKeydown}
    >
        <p class="leave-confirm__title">${title}</p>
        ${detail === undefined ? nothing : html`<p class="leave-confirm__detail">${detail}</p>`}
        <div class="leave-confirm__actions">
            <button type="button" data-focus-key=${PANEL_CONTROL_FOCUS_KEY} class="leave-confirm__stay" ${focusOnFirstRender()} @click=${onStay}>
                ${t("game.leave.stay")}
            </button>
            ${LeaveAnswer(leave)}
        </div>
    </div>`;
}

/** The question leaving mid-game asks. */
export function LeaveConfirm(
    testPlay: boolean,
    onCommand: (command: PlayCommand) => void,
): TemplateResult {
    return LeaveQuestion({
        detail: t(testPlay ? "game.leave.test_play_detail" : "game.leave.detail"),
        leave: { kind: "button", onLeave: () => onCommand(LEAVE) },
        onStay: () => onCommand(STAY),
        title: t("game.leave.title"),
    });
}

/** An end that stopped the session on the page: why, the way back to the lobby and, when it may help, a reload. */
export function FailurePanel(
    failure: FailureDisplay,
    onCommand: (command: PlayCommand) => void,
): TemplateResult {
    return html`<div class="failure-panel" role="alert">
        <p class="failure-panel__title">${t(failure.title)}</p>
        <p class="failure-panel__detail">${t(failure.detail)}</p>
        <div class="failure-panel__actions">
            ${
                failure.reload
                    ? html`<button type="button" data-focus-key=${PANEL_CONTROL_FOCUS_KEY} class="secondary failure-panel__reload" @click=${() => onCommand(RELOAD)}>
                          ${t("common.reload")}
                      </button>`
                    : ""
            }
            <button type="button" data-focus-key=${PANEL_CONTROL_FOCUS_KEY} class="failure-panel__leave" @click=${() => onCommand(LEAVE)}>${t("common.back_to_lobby")}</button>
        </div>
    </div>`;
}
