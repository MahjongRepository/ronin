import { render } from "lit-html";
import { describe, expect, it } from "vitest";

import { linkedText } from "@/linked-text";

function drawn(text: string): { links: (string | null)[]; text: string | null } {
    const host = document.createElement("p");
    render(linkedText(text), host);
    const links = [...host.querySelectorAll("a")].map((link) => link.getAttribute("href"));
    return { links, text: host.textContent };
}

describe("a user's text with links", () => {
    it.each([
        ["Rules: https://a.example/ru/cup-2027/, see you", ["https://a.example/ru/cup-2027/"]],
        ["(https://a.example/x?y=1#z).", ["https://a.example/x?y=1#z"]],
        ["https://a.example/wiki/Go_(game)", ["https://a.example/wiki/Go_(game)"]],
        ["(https://a.example/wiki/Go_(game)).", ["https://a.example/wiki/Go_(game)"]],
        ["詳細は「https://a.example/wiki/麻雀」。", ["https://a.example/wiki/麻雀"]],
        [
            "https://a.example\nhttp://b.example:8080",
            ["https://a.example", "http://b.example:8080"],
        ],
    ])("links the web addresses of %j and keeps every character", (text, links) => {
        expect(drawn(text)).toEqual({ links, text });
    });

    it.each([
        ["see javascript:alert(1) data:text/html,x //a.example", []],
        ['<a href="javascript:alert(1)">x</a><img src=x onerror=alert(1)>', []],
        ["https://аpple.example/", []],
        ["https://münchen.example/ https://a.münchen.example/", []],
        ["https://bank.example@evil.example/", []],
    ])("never links %j to a script or a disguised site", (text, links) => {
        expect(drawn(text)).toEqual({ links, text });
    });
});
