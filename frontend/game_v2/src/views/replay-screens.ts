import { type TemplateResult, html, nothing } from "lit-html";
import { type Ref, ref } from "lit-html/directives/ref.js";

import { PageRotatePanel } from "@/entities/client";
import {
    type LoadedReplayScreen,
    ObserveWaitingBoard,
    ReplayBoard,
    type ReplayBoardHandlers,
    type ReplayFailure,
    type ReplayLinks,
    type ReplayScreen,
    loadedReplayDisplay,
} from "@/entities/replay";
import { type MessageKey, t } from "@/shared/i18n";
import { type ShortcutKeys, assertNever } from "@/shared/lib";

export interface ReplayHandlers extends ReplayBoardHandlers {
    readonly root: Ref<HTMLElement>;
    readonly hover: (event: PointerEvent) => void;
    readonly unhover: () => void;
    readonly pointerdown: (event: PointerEvent) => void;
    readonly pointerup: (event: PointerEvent) => void;
    readonly click: (event: MouseEvent) => void;
    readonly keydown: (event: KeyboardEvent) => void;
    readonly keyup: (event: KeyboardEvent) => void;
    readonly focusout: (event: FocusEvent) => void;
    readonly retry: () => void;
    readonly wheel: { handleEvent: (event: WheelEvent) => void; passive: false };
}

interface FailureText {
    readonly title: string;
    readonly detail: string;
    readonly retry: boolean;
}

type UnshowableFailure = Exclude<ReplayFailure, { kind: "not_found" | "refused" | "unreachable" }>;

const PLAIN_FAILURE_DETAILS: Readonly<
    Record<"empty" | "no_version_record" | "show_failed" | "too_large", MessageKey>
> = {
    empty: "replay.failure.empty",
    no_version_record: "replay.failure.no_version_record",
    show_failed: "replay.failure.show_failed",
    too_large: "replay.failure.too_large",
};

function unshowableDetail(failure: UnshowableFailure): string {
    switch (failure.kind) {
        case "unsupported_version": {
            return t("replay.failure.unsupported_version", { version: failure.version });
        }
        case "incomplete_record": {
            return t("replay.failure.incomplete_record", { record: failure.record });
        }
        case "invalid_record": {
            return t("replay.failure.unreadable_record", { record: failure.record });
        }
        case "no_deal": {
            return failure.damage === null
                ? t("replay.failure.no_deal")
                : t("replay.failure.no_deal_damaged", { record: failure.damage.lineNumber });
        }
        case "empty":
        case "no_version_record":
        case "too_large":
        case "show_failed": {
            return t(PLAIN_FAILURE_DETAILS[failure.kind]);
        }
        default: {
            return assertNever(failure);
        }
    }
}

function failureText(failure: ReplayFailure): FailureText {
    switch (failure.kind) {
        case "not_found": {
            return {
                detail: t("replay.failure.not_found"),
                retry: true,
                title: t("replay.error.not_found"),
            };
        }
        case "refused": {
            return {
                detail: t("replay.failure.server_status", { status: String(failure.status) }),
                retry: true,
                title: t("replay.error.failed"),
            };
        }
        case "unreachable": {
            return {
                detail: t("replay.failure.unreachable"),
                retry: true,
                title: t("replay.error.failed"),
            };
        }
        default: {
            return {
                detail: unshowableDetail(failure),
                retry: false,
                title: t(
                    failure.kind === "no_deal"
                        ? "replay.failure.no_round"
                        : "replay.error.cannot_show",
                ),
            };
        }
    }
}

/**
 * What the page draws beside its screen: the ways out, whose shortcut names it shows and whether the
 * page loader and a waiting game's empty table animate, by the Animations setting read when the page opened.
 */
export interface ReplayChrome {
    readonly animationsOn: boolean;
    readonly links: ReplayLinks;
    readonly shortcuts: ShortcutKeys;
}

function loadedTemplate(
    screen: LoadedReplayScreen,
    { links, shortcuts }: ReplayChrome,
    handlers: ReplayHandlers,
): TemplateResult {
    const display = loadedReplayDisplay(screen);
    return html`
        <div class="board-page__board">
            ${ReplayBoard({ display, handlers, links, screen, shortcuts })}
        </div>
    `;
}

function failedTemplate(
    failure: ReplayFailure,
    links: ReplayLinks,
    handlers: ReplayHandlers,
): TemplateResult {
    const text = failureText(failure);
    return html`<div class="replay-state replay-state--failed" role="alert">
        <h1 class="replay-state__title">${text.title}</h1>
        <p class="replay-state__detail">${text.detail}</p>
        <div class="replay-state__links">
            ${text.retry ? html`<button type="button" @click=${handlers.retry}>${t("common.try_again")}</button>` : nothing}
            <a href=${links.history} role="button" class=${text.retry ? "secondary" : ""}>${t("common.game_history")}</a>
            <a href=${links.lobby} role="button" class="secondary">${t("common.lobby")}</a>
        </div>
    </div>`;
}

/** The page once even its failed screen could not be drawn: why, and the ways back, with nothing of the replay. */
export function brokenTemplate(links: ReplayLinks): TemplateResult {
    return html`<div class="replay-state replay-state--failed replay-state--broken" role="alert">
        <p class="replay-state__detail">${t("replay.failure.page_broken")}</p>
        <div class="replay-state__links">
            <a href=${links.history} role="button">${t("common.game_history")}</a>
            <a href=${links.lobby} role="button" class="secondary">${t("common.lobby")}</a>
        </div>
    </div>`;
}

const LOADING_STATUS_ID = "replay-loading";

/**
 * A load still under way, under the page loader's tiles and line. One status, updated in place so a change is
 * announced: told to assistive tech alone while it only loads, shown under the loader's line as the live page shows
 * its notices once it waits for the replay to be saved.
 */
function loadingTemplate(line: MessageKey, shown: boolean): TemplateResult {
    return html`<div class="waiting-screen">
        <div class="waiting-screen__notices">
            <p
                id=${LOADING_STATUS_ID}
                class="waiting-screen__notice ${shown ? "" : "replay-loading"}"
                role="status"
            >
                ${t(line)}
            </p>
        </div>
    </div>`;
}

/** An observed game the server no longer holds, before any of it could be played: its saved replay and the lobby. */
function observeGoneTemplate(links: ReplayLinks): TemplateResult {
    return html`<div class="replay-state replay-state--failed" role="alert">
        <h1 class="replay-state__title">${t("replay.observe.gone")}</h1>
        <p class="replay-state__detail">${t("replay.observe.gone_detail")}</p>
        <div class="replay-state__links">
            <a href=${links.replay} role="button">${t("replay.observe.replay_link")}</a>
            <a href=${links.lobby} role="button" class="secondary">${t("common.lobby")}</a>
        </div>
    </div>`;
}

function screenTemplate(
    screen: ReplayScreen,
    chrome: ReplayChrome,
    handlers: ReplayHandlers,
): TemplateResult {
    switch (screen.kind) {
        case "loaded": {
            return loadedTemplate(screen, chrome, handlers);
        }
        case "failed": {
            return failedTemplate(screen.failure, chrome.links, handlers);
        }
        case "loading": {
            return screen.waiting
                ? loadingTemplate("replay.loading.waiting", true)
                : loadingTemplate("replay.loading.loading", false);
        }
        case "observe_waiting": {
            const { confirmingLeave, countdown } = screen;
            return countdown === null
                ? loadingTemplate("replay.observe.loading", false)
                : html`<div class="board-page__board board-page__board--countdown">${ObserveWaitingBoard({ animationsOn: chrome.animationsOn, confirmingLeave, countdown, handlers, links: chrome.links })}</div>`;
        }
        case "observe_gone": {
            return observeGoneTemplate(chrome.links);
        }
        default: {
            return assertNever(screen);
        }
    }
}

function isLoading(screen: ReplayScreen): boolean {
    return (
        screen.kind === "loading" ||
        (screen.kind === "observe_waiting" && screen.countdown === null)
    );
}

export function replayTemplate(
    screen: ReplayScreen,
    chrome: ReplayChrome,
    handlers: ReplayHandlers,
): TemplateResult {
    const loading = isLoading(screen);
    return html`
        ${
            loading
                ? nothing
                : PageRotatePanel({ href: chrome.links.history, label: t("common.game_history") })
        }
        <div
            class="board-page replay-board-mode ${loading ? "page-loading" : ""}"
            aria-describedby=${loading ? LOADING_STATUS_ID : nothing}
            data-motion=${loading && !chrome.animationsOn ? "off" : nothing}
            tabindex="0"
            ${ref(handlers.root)}
            @click=${handlers.click}
            @keydown=${handlers.keydown}
            @keyup=${handlers.keyup}
            @focusout=${handlers.focusout}
            @pointerdown=${handlers.pointerdown}
            @pointerleave=${handlers.unhover}
            @pointermove=${handlers.hover}
            @pointerover=${handlers.hover}
            @pointerup=${handlers.pointerup}
            @wheel=${handlers.wheel}
        >
            ${screenTemplate(screen, chrome, handlers)}
        </div>
    `;
}
