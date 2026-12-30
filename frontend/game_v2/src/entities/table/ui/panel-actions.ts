import { type TemplateResult, html, nothing } from "lit-html";

import { focusKeys } from "@/shared/lib";

import { PANEL_CONTROL_FOCUS_KEY, focusOncePanelShows } from "./focus";

/**
 * A way on from a panel: a link to another page, or a control of the view's own; a view that moves the focus to it
 * names it by its focus key.
 */
export type PanelAction =
    | {
          readonly kind: "link";
          readonly label: string;
          readonly href: string;
          readonly takesFocus?: boolean;
          readonly keyCap?: string;
          readonly primary?: boolean;
          readonly focusKey?: string;
      }
    | {
          readonly kind: "button";
          readonly label: string;
          readonly onClick: () => void;
          readonly primary?: boolean;
          readonly focusKey?: string;
      }
    | { readonly kind: "not_open_yet"; readonly label: string };

export function PanelKeyCap(label: string): TemplateResult {
    return html`<span class="panel-key" aria-hidden="true">${label}</span>`;
}

function PanelActionView(action: PanelAction): TemplateResult {
    if (action.kind === "not_open_yet") {
        return html`<button type="button" class="seating__action secondary" disabled>${action.label}</button>`;
    }
    const classes = `seating__action${action.primary === true ? "" : " secondary"}`;
    if (action.kind === "link") {
        return html`<a class=${classes} role="button" href=${action.href} data-focus-key=${action.focusKey ?? nothing} ${action.takesFocus === true ? focusOncePanelShows() : nothing}>${action.label}${action.keyCap === undefined ? nothing : PanelKeyCap(action.keyCap)}</a>`;
    }
    const focusKey = focusKeys(action.focusKey, PANEL_CONTROL_FOCUS_KEY) ?? nothing;
    return html`<button type="button" class=${classes} data-focus-key=${focusKey} @click=${action.onClick}>${action.label}</button>`;
}

/** A panel's ways on, in order; the one marked primary is its primary action. */
export function PanelActions(actions: readonly PanelAction[]): TemplateResult | typeof nothing {
    if (actions.length === 0) {
        return nothing;
    }
    return html`<div class="seating__actions">${actions.map(PanelActionView)}</div>`;
}
