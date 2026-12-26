import { type TemplateResult, html, nothing } from "lit-html";

import { formatTime, t } from "@/i18n";

const IME_PROCESS_KEY_CODE = 229;
const CHAT_LOG_ID = "room-chat-messages";

type ChatLine =
    | { kind: "player"; sender: string; text: string; isOwner?: boolean }
    | { kind: "system"; text: string };

type ChatEntry = ChatLine & { sentAt: Date };

interface ChatComposer {
    chatMaxLength: number;
    enabled: boolean;
    send: (text: string) => boolean;
}

function senderTemplate({
    isOwner,
    sender,
}: Extract<ChatLine, { kind: "player" }>): TemplateResult {
    return html`<span class="room-chat-sender">${sender}</span>${
        isOwner === true
            ? html`<span class="room-chat-owner">${t("tournament.chat.owner")}</span>`
            : nothing
    }`;
}

function chatEntryTemplate(entry: ChatEntry): TemplateResult {
    return html`
        <div class="room-chat-entry ${entry.kind === "system" ? "system" : ""}">
            <span class="room-chat-time">${formatTime(entry.sentAt)}</span>
            ${entry.kind === "system" ? nothing : senderTemplate(entry)}
            <span class="room-chat-text">${entry.text}</span>
        </div>
    `;
}

function chatLogTemplate(entries: readonly ChatEntry[]): TemplateResult {
    return html`
        <div class="room-chat-messages" id=${CHAT_LOG_ID} role="log" aria-live="polite">
            ${entries.map(chatEntryTemplate)}
        </div>
    `;
}

function blockImeEnter(event: KeyboardEvent): void {
    const composing = event.isComposing || event.keyCode === IME_PROCESS_KEY_CODE;
    if (event.key === "Enter" && composing) {
        event.preventDefault();
    }
}

function chatComposerTemplate({ chatMaxLength, enabled, send }: ChatComposer): TemplateResult {
    function handleSubmit(event: SubmitEvent): void {
        event.preventDefault();
        const form = event.currentTarget;
        if (!(form instanceof HTMLFormElement)) {
            return;
        }
        const input = form.elements.namedItem("text");
        if (!(input instanceof HTMLInputElement)) {
            return;
        }
        if (send(input.value)) {
            input.value = "";
        }
    }

    return html`
        <form class="room-chat-input" role="group" @submit=${handleSubmit}>
            <input type="text"
                   id="chat-input"
                   name="text"
                   aria-label=${t("chat.label")}
                   autocomplete="off"
                   maxlength=${chatMaxLength}
                   placeholder=${t("chat.placeholder")}
                   ?disabled=${!enabled}
                   @keydown=${blockImeEnter} />
            <button type="submit" class="outline" ?disabled=${!enabled}>${t("chat.send")}</button>
        </form>
    `;
}

function scrollChatToLatest(container: HTMLElement, count: number): void {
    const log = container.querySelector<HTMLElement>(`#${CHAT_LOG_ID}`);
    if (!log || log.dataset.count === String(count)) {
        return;
    }
    log.dataset.count = String(count);
    log.scrollTop = log.scrollHeight;
}

export { chatComposerTemplate, chatLogTemplate, scrollChatToLatest };
export type { ChatEntry, ChatLine };
