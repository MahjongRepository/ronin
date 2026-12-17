import { describe, expect, it, onTestFinished } from "vitest";

import { isOthersKey } from "@/shared/lib";

function keyOn(target: Element, init: KeyboardEventInit): boolean {
    let others: boolean | null = null;
    target.ownerDocument.addEventListener(
        "keydown",
        (event) => {
            others = isOthersKey(event);
        },
        { once: true },
    );
    target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, ...init }));
    if (others === null) {
        throw new Error("the key never reached the page");
    }
    return others;
}

function mounted(markup: string): HTMLElement {
    const host = document.createElement("div");
    host.innerHTML = markup;
    document.body.append(host);
    onTestFinished(() => host.remove());
    return host;
}

describe("isOthersKey", () => {
    it("gives an input method's keys and those held with Ctrl, Alt or Meta to others, leaving Shift to the page", () => {
        const board = mounted("<div></div>");
        const keys: readonly (readonly [KeyboardEventInit, boolean])[] = [
            [{ isComposing: true, key: "ArrowRight" }, true],
            [{ code: "Digit1", key: "Process" }, true],
            [{ ctrlKey: true, key: "ArrowRight" }, true],
            [{ altKey: true, key: "ArrowRight" }, true],
            [{ key: "ArrowRight", metaKey: true }, true],
            [{ key: "ArrowRight", shiftKey: true }, false],
            [{ key: "ArrowRight" }, false],
        ];
        for (const [init, others] of keys) {
            expect(keyOn(board, init), JSON.stringify(init)).toBe(others);
        }
    });

    it("gives the keys typed into a field or an editable region to it, but not a region marked not editable", () => {
        const host = mounted(
            '<input><textarea></textarea><select></select><div contenteditable><b></b></div><div contenteditable="false"><b></b></div>',
        );
        const targets: readonly (readonly [string, boolean])[] = [
            ["input", true],
            ["textarea", true],
            ["select", true],
            ["[contenteditable] b", true],
            ['[contenteditable="false"] b', false],
        ];
        for (const [selector, others] of targets) {
            const target = host.querySelector(selector);
            if (target === null) {
                throw new Error(`no ${selector}`);
            }
            expect(keyOn(target, { key: "ArrowRight" }), selector).toBe(others);
        }
    });
});
