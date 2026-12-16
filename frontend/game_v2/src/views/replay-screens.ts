import { type TemplateResult, html, nothing } from "lit-html";
import { type Ref, ref } from "lit-html/directives/ref.js";

import { ReplayRotatePanel } from "@/entities/client";
import {
    type LoadedReplayScreen,
    type ObserveCountdown,
    ObserveWaitingBoard,
    ReplayBoard,
    type ReplayBoardHandlers,
    type ReplayFailure,
    type ReplayLinks,
    type ReplayScreen,
    replayDisplay,
} from "@/entities/replay";
import { type MessageKey, t } from "@/shared/i18n";
import { type ShortcutKeys, assertNever } from "@/shared/lib";

export interface ReplayHandlers extends ReplayBoardHandlers {
    readonly root: Ref<HTMLElement>;
    readonly hover: (event: PointerEvent) => void;
    readonly unhover: () => void;
    readonly pointerup: (event: PointerEvent) => void;
    readonly tap: (event: MouseEvent) => void;
    readonly keydown: (event: KeyboardEvent) => void;
    readonly keyup: (event: KeyboardEvent) => void;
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

/** What a loaded screen keeps but never draws: the hold, the click a press drops and the wheel's gesture. */
const UNDRAWN = { hold: null, hoveredTile: null, pressedStep: null, wheel: null } as const;

/** Whether two objects hold the same fields, each the same value. */
function sameFields(first: object, second: object): boolean {
    const other = new Map(Object.entries(second));
    const fields = Object.entries(first);
    return (
        fields.length === other.size &&
        fields.every(([name, value]) => other.has(name) && Object.is(value, other.get(name)))
    );
}

/**
 * Whether two screens draw the same page: they differ in nothing but what a screen keeps and never draws (the hold,
 * the click a press drops, the wheel's gesture, autoplay's next move and the observe stream's cursor, next request
 * and stickers still to show), so a change to those alone draws nothing.
 */
export function drawsAlike(shown: ReplayScreen, next: ReplayScreen): boolean {
    if (shown === next) {
        return true;
    }
    if (shown.kind !== "loaded" || next.kind !== "loaded") {
        return false;
    }
    return (
        sameFields(
            { ...shown, ...UNDRAWN, autoplay: null, observe: null },
            { ...next, ...UNDRAWN, autoplay: null, observe: null },
        ) &&
        (!next.showHints || shown.hoveredTile === next.hoveredTile) &&
        sameFields({ ...shown.autoplay, dueAt: null }, { ...next.autoplay, dueAt: null }) &&
        sameFields(
            { ...shown.observe, next: null, pendingStickers: null, pollAt: null },
            { ...next.observe, next: null, pendingStickers: null, pollAt: null },
        )
    );
}

/** What the page draws beside its screen: the ways out and whose shortcut names it shows. */
interface ReplayChrome {
    readonly links: ReplayLinks;
    readonly shortcuts: ShortcutKeys;
}

function loadedTemplate(
    screen: LoadedReplayScreen,
    { links, shortcuts }: ReplayChrome,
    handlers: ReplayHandlers,
): TemplateResult {
    const { hideHands, observe, replay, view } = screen;
    const perspective = {
        bottomSeat: view.bottomSeat,
        reveal: hideHands ? "bottom" : "all",
    } as const;
    const display = replayDisplay(replay, {
        armedTile: screen.armedTile,
        cursor: view.cursor,
        hoveredTile: screen.hoveredTile,
        observe,
        perspective,
        seating: screen.seating,
        showHints: screen.showHints,
        showRonpai: screen.showRonpai,
        shownCall: screen.shownCall,
        steppedOnto: screen.steppedStop === view.cursor.stop,
        stickers: (screen.stickersOn ? observe?.shownStickers : null) ?? [],
    });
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

function loadingTemplate(waiting: boolean): TemplateResult {
    return html`<div class="replay-state" role="status" aria-busy="true">
        <p class="replay-state__detail">
            ${waiting ? t("replay.loading.waiting") : t("replay.loading.loading")}
        </p>
    </div>`;
}

function observeWaitingTemplate(countdown: ObserveCountdown | null): TemplateResult {
    if (countdown === null) {
        return html`<div class="replay-state" role="status" aria-busy="true">
            <p class="replay-state__detail">${t("replay.observe.loading")}</p>
        </div>`;
    }
    return html`<div class="board-page__board">${ObserveWaitingBoard(countdown)}</div>`;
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
            return loadingTemplate(screen.waiting);
        }
        case "observe_waiting": {
            return observeWaitingTemplate(screen.countdown);
        }
        case "observe_gone": {
            return observeGoneTemplate(chrome.links);
        }
        default: {
            return assertNever(screen);
        }
    }
}

function showsBoard(screen: ReplayScreen): boolean {
    return (
        screen.kind === "loaded" || (screen.kind === "observe_waiting" && screen.countdown !== null)
    );
}

export function replayTemplate(
    screen: ReplayScreen,
    chrome: ReplayChrome,
    handlers: ReplayHandlers,
): TemplateResult {
    return html`
        ${showsBoard(screen) ? ReplayRotatePanel(chrome.links.history) : nothing}
        <div
            class="board-page replay-board-mode"
            tabindex="0"
            ${ref(handlers.root)}
            @click=${handlers.tap}
            @keydown=${handlers.keydown}
            @keyup=${handlers.keyup}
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
