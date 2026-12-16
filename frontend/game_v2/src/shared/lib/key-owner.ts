/** Where a key types rather than commands: a text field, a list box or an editable region. */
const FIELD_SELECTOR = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';

/** Whether `target` is, or stands inside, a field that keys type into. */
export function isField(target: EventTarget | null): boolean {
    return target instanceof Element && target.closest(FIELD_SELECTOR) !== null;
}

/** Whether an input method holds the key: it is composing, or reports the key it took as `Process`. */
export function isInputMethodKey(event: KeyboardEvent): boolean {
    return event.isComposing || event.key === "Process";
}

/**
 * Whether a key belongs to something other than the page's own keys: an input method's, a field's, or held with Ctrl,
 * Alt or Meta (the browser's and the system's shortcuts). Shift is each page's own choice.
 */
export function isOthersKey(event: KeyboardEvent): boolean {
    return (
        isInputMethodKey(event) ||
        event.ctrlKey ||
        event.altKey ||
        event.metaKey ||
        isField(event.target)
    );
}
