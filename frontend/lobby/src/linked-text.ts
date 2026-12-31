import { type TemplateResult, html } from "lit-html";

const ADDRESS =
    /https?:\/\/[^\s\p{C}<>"\u3000-\u3004\u3008-\u3020\uFF00-\uFF0F\uFF1A-\uFF20\uFF5B-\uFF65]+/giu;
const SENTENCE_END = /[.,:;!?'*»”’…]$/u;
/** Only an ASCII host with nothing around it, so the text of a link names the site it opens. */
const PLAIN_HOST = /^https?:\/\/[a-z\d](?:[a-z\d.-]*[a-z\d])?(?::\d+)?(?:[/?#]|$)/iu;

function closesUnopened(address: string): boolean {
    return address.endsWith(")") && address.split(")").length > address.split("(").length;
}

function withoutSentenceEnd(match: string): string {
    let address = match;
    while (SENTENCE_END.test(address) || closesUnopened(address)) {
        address = address.slice(0, -1);
    }
    return address;
}

function isAddress(text: string): boolean {
    try {
        return new URL(text).href !== "";
    } catch {
        return false;
    }
}

/** The text of a user with its web addresses as links that show the whole address; an unsupported one stays plain. */
export function linkedText(text: string): readonly (TemplateResult | string)[] {
    const parts: (TemplateResult | string)[] = [];
    let end = 0;
    for (const { 0: match, index } of text.matchAll(ADDRESS)) {
        const address = withoutSentenceEnd(match);
        if (PLAIN_HOST.test(address) && isAddress(address)) {
            parts.push(
                text.slice(end, index),
                html`<a href=${address} target="_blank" rel="noopener noreferrer nofollow ugc">${address}</a>`,
            );
            end = index + address.length;
        }
    }
    return [...parts, text.slice(end)];
}
