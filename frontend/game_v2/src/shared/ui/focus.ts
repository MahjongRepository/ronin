import { nothing } from "lit-html";
import {
    Directive,
    type ElementPart,
    type PartInfo,
    PartType,
    directive,
} from "lit-html/directive.js";

/**
 * Focus the element it sits on once, when it first renders, after the render has put it in the document. A copy
 * the page hides takes no focus, so the visible one of two copies keeps it.
 */
class FocusOnFirstRender extends Directive {
    private focused = false;

    constructor(partInfo: PartInfo) {
        super(partInfo);
        if (partInfo.type !== PartType.ELEMENT) {
            throw new Error("focusOnFirstRender belongs on an element");
        }
    }

    render(_openerKey?: string): typeof nothing {
        return nothing;
    }

    override update(part: ElementPart, [openerKey]: [openerKey?: string]): typeof nothing {
        if (!this.focused) {
            this.focused = true;
            const { element } = part;
            queueMicrotask(() => {
                const openedByKey =
                    openerKey === undefined ||
                    element.ownerDocument.activeElement?.matches(
                        `[data-focus-key~="${openerKey}"]`,
                    ) === true;
                if (openedByKey && element instanceof HTMLElement) {
                    element.focus();
                }
            });
        }
        return nothing;
    }
}

export const focusOnFirstRender = directive(FocusOnFirstRender);

/** Where Tab (or Shift+Tab, `back`) from the modal's focused element wraps to, if it stands at the modal's edge. */
function wrapTarget(modal: HTMLElement, back: boolean): HTMLElement | undefined {
    const controls = [...modal.querySelectorAll<HTMLElement>("button, input, a[href]")];
    const edges: readonly (Element | undefined)[] = back ? [controls[0], modal] : [controls.at(-1)];
    const { activeElement } = modal.ownerDocument;
    if (activeElement === null || !edges.includes(activeElement)) {
        return undefined;
    }
    return back ? controls.at(-1) : controls[0];
}

/**
 * Keep Tab and Shift+Tab cycling through a modal's controls, so the focus never leaves it for the page beyond; Shift+Tab
 * from the modal itself goes to its last control.
 */
export function keepTabInside(event: KeyboardEvent): void {
    const modal = event.currentTarget;
    if (!(modal instanceof HTMLElement)) {
        return;
    }
    const wrapTo = wrapTarget(modal, event.shiftKey);
    if (wrapTo === undefined) {
        return;
    }
    event.preventDefault();
    wrapTo.focus();
}
