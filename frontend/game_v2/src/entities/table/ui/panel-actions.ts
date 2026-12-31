import { type TemplateResult, html, nothing } from "lit-html";

import { focusKeys } from "@/shared/lib";

import { PANEL_CONTROL_FOCUS_KEY, focusOncePanelShows } from "./focus";

export interface PanelActionLook {
    readonly label: string;
    readonly takesFocus?: boolean;
    readonly keyCap?: string;
    readonly primary?: boolean;
    readonly focusKey?: string;
}

/**
 * A way on from a panel: a link to another page, or a control of the view's own; a view that moves the focus to it
 * names it by its focus key.
 */
export type PanelAction =
    | (PanelActionLook & { readonly kind: "link"; readonly href: string })
    | (PanelActionLook & { readonly kind: "button"; readonly onClick: () => void })
    | { readonly kind: "not_open_yet"; readonly label: string };

export function PanelKeyCap(label: string): TemplateResult {
    return html`<span class="panel-key" aria-hidden="true">${label}</span>`;
}

function PanelActionView(action: PanelAction): TemplateResult {
    if (action.kind === "not_open_yet") {
        return html`<button type="button" class="seating__action secondary" disabled>${action.label}</button>`;
    }
    const classes = `seating__action${action.primary === true ? "" : " secondary"}`;
    const focus = action.takesFocus === true ? focusOncePanelShows() : nothing;
    const label = html`${action.label}${action.keyCap === undefined ? nothing : PanelKeyCap(action.keyCap)}`;
    if (action.kind === "link") {
        return html`<a class=${classes} role="button" href=${action.href} data-focus-key=${action.focusKey ?? nothing} ${focus}>${label}</a>`;
    }
    const focusKey = focusKeys(action.focusKey, PANEL_CONTROL_FOCUS_KEY) ?? nothing;
    return html`<button type="button" class=${classes} data-focus-key=${focusKey} @click=${action.onClick} ${focus}>${label}</button>`;
}

/** A panel's ways on, in order; the one marked primary is its primary action. */
export function PanelActions(actions: readonly PanelAction[]): TemplateResult | typeof nothing {
    if (actions.length === 0) {
        return nothing;
    }
    return html`<div class="seating__actions">${actions.map(PanelActionView)}</div>`;
}
