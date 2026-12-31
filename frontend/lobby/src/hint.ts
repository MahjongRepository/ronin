import { type TemplateResult, html } from "lit-html";
import { Directive, directive } from "lit-html/directive.js";

import { t } from "@/i18n";

let shownText: HTMLElement | null = null;

function hideHint(): void {
    if (shownText !== null) {
        shownText.hidden = true;
        shownText = null;
    }
    document.removeEventListener("keydown", hideOnEscape);
    document.removeEventListener("pointerup", hideOnOutsidePress);
}

function hideOnEscape(event: KeyboardEvent): void {
    if (event.key === "Escape") {
        hideHint();
    }
}

function hideOnOutsidePress({ target }: PointerEvent): void {
    if (target instanceof Node && !shownText?.parentElement?.contains(target)) {
        hideHint();
    }
}

function textOf({ currentTarget }: Event): HTMLElement | null {
    return currentTarget instanceof Element
        ? currentTarget.querySelector<HTMLElement>(".hint-text")
        : null;
}

function showHint(event: Event): void {
    const text = textOf(event);
    if (text === null || text === shownText) {
        return;
    }
    hideHint();
    shownText = text;
    text.hidden = false;
    document.addEventListener("keydown", hideOnEscape);
    document.addEventListener("pointerup", hideOnOutsidePress);
}

function showWholeHint(event: Event): void {
    showHint(event);
    textOf(event)?.scrollIntoView({ block: "nearest" });
}

function hideOnBlur(event: FocusEvent): void {
    const staysInside =
        event.relatedTarget instanceof Node &&
        event.currentTarget instanceof Element &&
        event.currentTarget.contains(event.relatedTarget);
    if (!staysInside && textOf(event) === shownText) {
        hideHint();
    }
}

function hideUnlessFocused(event: MouseEvent): void {
    const text = textOf(event);
    if (text === shownText && !text?.parentElement?.contains(document.activeElement)) {
        hideHint();
    }
}

function keepButtonFocused(event: MouseEvent): void {
    event.preventDefault();
}

let hintCount = 0;

class HintControl extends Directive {
    private readonly textId = `hint-text-${String(++hintCount)}`;

    render(hint: string | TemplateResult): TemplateResult {
        return html`<span
            class="hint-control"
            @click=${showWholeHint}
            @focusin=${showHint}
            @focusout=${hideOnBlur}
            @mouseenter=${showHint}
            @mouseleave=${hideUnlessFocused}
            ><button
                type="button"
                class="hint"
                aria-label=${t("hint.label")}
                aria-describedby=${this.textId}
            ></button
            ><span
                class="hint-text"
                id=${this.textId}
                role="tooltip"
                hidden
                @mousedown=${keepButtonFocused}
                >${hint}</span
            ></span
        >`;
    }
}

export const hintControl = directive(HintControl);

export function hintedText(text: string, hint: string): TemplateResult {
    const lastWord = text.lastIndexOf(" ") + 1;
    return html`${text.slice(0, lastWord)}<span class="hint-tail"
            >${text.slice(lastWord)}${hintControl(hint)}</span
        >`;
}
