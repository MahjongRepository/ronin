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
        expect(
            [
                { isComposing: true, key: "ArrowRight" },
                { code: "Digit1", key: "Process" },
                { ctrlKey: true, key: "ArrowRight" },
                { altKey: true, key: "ArrowRight" },
                { key: "ArrowRight", metaKey: true },
                { key: "ArrowRight", shiftKey: true },
                { key: "ArrowRight" },
            ].map((init) => keyOn(board, init)),
        ).toEqual([true, true, true, true, true, false, false]);
    });

    it("gives the keys typed into a field or an editable region to it, but not a region marked not editable", () => {
        const host = mounted(
            '<input><textarea></textarea><select></select><div contenteditable><b></b></div><div contenteditable="false"><b></b></div>',
        );
        expect(
            [
                "input",
                "textarea",
                "select",
                "[contenteditable] b",
                '[contenteditable="false"] b',
            ].map((selector) => {
                const target = host.querySelector(selector);
                if (target === null) {
                    throw new Error(`no ${selector}`);
                }
                return keyOn(target, { key: "ArrowRight" });
            }),
        ).toEqual([true, true, true, true, false]);
    });
});
