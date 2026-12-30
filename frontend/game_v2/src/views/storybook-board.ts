import { pageCompassDora, pageKitaByPlate } from "@ronin/shared/board-appearance";
import { type TemplateResult, html, render } from "lit-html";

import {
    DEFAULT_INPUT_SETTING,
    DecisionControls,
    GameMenu,
    LeaveButton,
    PLAY_SWITCHES,
    PlaySwitchBar,
    SWITCHES_OFF,
    motionSettingStore,
    sortControl,
    switchControl,
} from "@/entities/client";
import { type BoardDisplayState, GameBoard, HELD_PANEL_DELAY_MS } from "@/entities/table";
import { type Clock, browserClock } from "@/shared/clock";
import { t } from "@/shared/i18n";

import {
    STICKS_CLEARED,
    STORY_CALLS,
    STORY_CALL_LABELS,
    discarderSeat,
    nextStickLaid,
    parseStoryCall,
    storyCallouts,
    withStoryRiichiSticks,
} from "./storybook-board-cues";
import {
    PLAYED_HAND,
    STORY_OFFERS,
    STORY_OFFER_LABELS,
    type StoryOffers,
    parseStoryOffers,
    storyOffers,
} from "./storybook-board-offers";
import {
    buildOverlay,
    noticeSheetOverlay,
    storyNotices,
    storyResultTable,
} from "./storybook-board-overlays";
import { DEFAULT_STORY, PLAYED_ROW_STORIES } from "./storybook-board-states";
import {
    NO_STORY_STICKERS,
    type StoryStickers,
    sentStoryStickers,
    storyBoardStickers,
    storyStickerMutes,
    storyStickerPicker,
    toggledStoryMute,
} from "./storybook-board-stickers";
import {
    type BoardStoryHandlers,
    type BoardStoryState,
    DEFAULT_RESULT,
    TABLE_STORIES,
    TABLE_STORY_LABELS,
    type TableStory,
    parseOverlayParam,
    parsePageParam,
    parseResultParam,
    parseStoryParam,
    parseViewerParam,
    storyBoard,
    storyMode,
    storySeating,
    syncQueryParam,
} from "./storybook-board-story";
import { UNLOCK_COUNTS, parseUnlockCount } from "./storybook-board-unlocks";
import { STORYBOOK_INDEX } from "./storybook-nav";
import { RESULT_STORIES, resultStoryLabel } from "./storybook-results";

/** The story's offers that are the viewer's own turn rather than a call prompt on another seat's discard. */
const OWN_TURN_OFFERS: ReadonlySet<StoryOffers> = new Set(["riichi", "bank"]);

/**
 * The story's board, one seat cued in turn while its round plays (the centre's bar and the badge's underline on it
 * alone): the viewer's on its own turn, else the seat whose discard is the latest, as a call prompt on it finds the
 * table. Under a round's result or the game's end the round is over, so, as on the live board, no seat is cued.
 */
function cuedInTurn(state: BoardDisplayState, story: BoardStoryState): BoardDisplayState {
    if (story.overlay !== "none") {
        return state;
    }
    const cued = OWN_TURN_OFFERS.has(story.offers) ? 0 : discarderSeat(state);
    return {
        ...state,
        nameplates: state.nameplates.map((plate, seat) => ({ ...plate, isCurrent: cued === seat })),
    };
}

/** The page's corner as a seated player's: the settings cog and the sticker button, both closed, doing nothing. */
function storyMenu(): TemplateResult {
    return GameMenu({
        animationsOn: true,
        backdrop: false,
        input: { onChange: () => {}, setting: DEFAULT_INPUT_SETTING },
        keepAutoWin: { on: false, onToggle: () => {} },
        onBoardAppearance: () => {},
        onClose: () => {},
        onLanguage: () => {},
        onSelectTab: () => {},
        onToggleAnimations: () => {},
        onToggleOpen: () => {},
        onToggleSound: () => {},
        onVolumeSample: () => {},
        onWinds: () => {},
        open: false,
        soundOn: true,
        status: null,
        stickers: { on: true, onToggle: () => {} },
        tab: "game",
    });
}

function playsOwnRow(story: TableStory): boolean {
    return PLAYED_ROW_STORIES.has(story) || storyMode(story).setsNorthsAside;
}

function activeClass(active: boolean): string {
    return active ? "board-storybook__btn--active" : "";
}

interface PickerOption {
    readonly value: string;
    readonly label: string;
}

/** A select among a story's options, labelled for assistive technology, handing the picked value on. */
function storyPicker({
    label,
    onPick,
    options,
    selected,
}: {
    readonly label: string;
    readonly options: readonly PickerOption[];
    readonly selected: string;
    readonly onPick: (value: string) => void;
}): TemplateResult {
    return html`<div class="board-storybook__picker"><select
        class="board-storybook__select"
        aria-label=${label}
        @change=${(event: Event) => {
            const { target } = event;
            if (target instanceof HTMLSelectElement) {
                onPick(target.value);
            }
        }}
    >
        ${options.map(
            ({ label: text, value }) =>
                html`<option value=${value} ?selected=${value === selected}>${text}</option>`,
        )}
    </select></div>`;
}

const STORY_OPTIONS: readonly PickerOption[] = TABLE_STORIES.map((value) => ({
    label: TABLE_STORY_LABELS[value],
    value,
}));

const RESULT_OPTIONS: readonly PickerOption[] = RESULT_STORIES.map((value) => ({
    label: resultStoryLabel(value),
    value,
}));

const CALL_OPTIONS: readonly PickerOption[] = [
    { label: "No call", value: "" },
    ...STORY_CALLS.map((value) => ({ label: STORY_CALL_LABELS[value], value })),
];

const OFFER_OPTIONS: readonly PickerOption[] = STORY_OFFERS.map((value) => ({
    label: STORY_OFFER_LABELS[value],
    value,
}));

/** The class holding the stickers story's cards still, all but the viewer's own while a card it sent shows. */
function heldStickersClass(story: BoardStoryState): string {
    if (story.story !== "stickers") {
        return "";
    }
    return story.stickers.sent === null
        ? "board-storybook--held-stickers"
        : "board-storybook--held-stickers board-storybook--sent-sticker";
}

/** Escape closes the open picker and focuses its button back, as on the live board. */
function closeStickersOnEscape(
    event: KeyboardEvent,
    story: BoardStoryState,
    handlers: BoardStoryHandlers,
): void {
    if (
        event.key !== "Escape" ||
        !story.stickers.open ||
        !(event.currentTarget instanceof HTMLElement)
    ) {
        return;
    }
    const page = event.currentTarget;
    handlers.closeStickers();
    page.querySelector<HTMLElement>(".sticker-picker__toggle")?.focus();
}

/** A click outside the open picker closes it and still does what it clicked, as on the live board. */
function closeStickersOutside(
    event: Event,
    story: BoardStoryState,
    handlers: BoardStoryHandlers,
): void {
    const { target } = event;
    if (
        story.stickers.open &&
        !(target instanceof Element && target.closest(".board-sticker-picker") !== null)
    ) {
        handlers.closeStickers();
    }
    if (
        story.stickers.menu !== null &&
        !(target instanceof Element && target.closest(".nameplate, .plate-menu") !== null)
    ) {
        handlers.toggleStickerMenu(null);
    }
}

function storybookBoardTemplate(
    story: BoardStoryState,
    handlers: BoardStoryHandlers,
): TemplateResult {
    const state = withStoryRiichiSticks(cuedInTurn(storyBoard(story.story), story), story.sticks);
    const seating = storySeating(story.story);
    const { mode } = seating;
    const offers = storyOffers(story.offers);
    const notices = storyNotices(story, handlers);
    const sheet = story.noticeOpen ? noticeSheetOverlay(notices, handlers) : undefined;
    return html`
        <div
            class="board-page board-storybook ${heldStickersClass(story)}"
            @keydown=${(event: KeyboardEvent) => closeStickersOnEscape(event, story, handlers)}
            @click=${{ capture: true, handleEvent: (event: Event) => closeStickersOutside(event, story, handlers) }}
        >
            <div class="board-page__board">
                ${GameBoard({
                    actions: offers === null ? undefined : DecisionControls(offers, () => {}),
                    animationsOn: motionSettingStore().load().animations,
                    callouts: storyCallouts(story.callout, state, seating),
                    compassDora: story.compassDora,
                    debug: story.debug,
                    decisionCapacity: offers?.actions.length ?? 0,
                    hints: true,
                    inert: sheet !== undefined,
                    kitaByPlate: story.kitaByPlate,
                    leave: LeaveButton({
                        asks: true,
                        label: t("game.settings.leave"),
                        onLeave: () => {},
                    }),
                    localHand:
                        offers !== null || playsOwnRow(story.story) ? PLAYED_HAND : undefined,
                    menu: storyMenu(),
                    motion: story.sticks?.cue ?? STICKS_CLEARED,
                    notices,
                    overlay: sheet ?? buildOverlay(story, handlers),
                    overlayHoldMs:
                        sheet === undefined && story.overlay === "round_end" && story.resultHeld
                            ? HELD_PANEL_DELAY_MS
                            : null,
                    state,
                    stickerMutes: storyStickerMutes(story.stickers, seating, handlers),
                    stickerPicker: storyStickerPicker(story.stickers, {
                        send: handlers.sendSticker,
                        toggle: handlers.toggleStickers,
                    }),
                    stickers: storyBoardStickers(
                        story.story === "stickers",
                        story.stickers,
                        seating,
                    ),
                    switches: PlaySwitchBar(
                        [
                            sortControl(true),
                            ...PLAY_SWITCHES.map((playSwitch) =>
                                switchControl(playSwitch, story.switches[playSwitch]),
                            ),
                        ],
                        story.switchNames,
                        handlers.playSwitchCommand,
                    ),
                })}
            </div>
            <div class="board-page__aside">
                <a class="board-storybook__btn" href="${STORYBOOK_INDEX}">Back</a>
                ${storyPicker({
                    label: "Story",
                    onPick: handlers.showStory,
                    options: STORY_OPTIONS,
                    selected: story.story,
                })}
                <button
                    class="board-storybook__btn ${activeClass(story.debug)}"
                    @click=${handlers.toggleDebug}
                >Debug</button>
                <button
                    class="board-storybook__btn ${activeClass(story.compassDora)}"
                    aria-pressed=${story.compassDora}
                    @click=${handlers.toggleCompassDora}
                >Dora indicators in the compass</button>
                <button
                    class="board-storybook__btn ${activeClass(story.kitaByPlate)}"
                    aria-pressed=${story.kitaByPlate}
                    @click=${handlers.toggleKitaByPlate}
                >Set-aside Norths by name</button>
                <button
                    class="board-storybook__btn ${activeClass(story.sticks !== null)}"
                    aria-pressed=${story.sticks !== null}
                    @click=${handlers.toggleRiichiSticks}
                >Riichi sticks</button>
                ${
                    story.sticks === null
                        ? ""
                        : html`<button class="board-storybook__btn" @click=${handlers.layRiichiStick}>
                              ${story.sticks.laid === mode.seatCount ? "Clear sticks" : "Lay next stick"}
                          </button>`
                }
                <button
                    class="board-storybook__btn ${activeClass(story.overlay === "round_end")}"
                    @click=${() => handlers.toggleOverlay("round_end")}
                >Round end</button>
                ${
                    story.overlay === "round_end"
                        ? storyPicker({
                              label: "Round result",
                              onPick: handlers.showResult,
                              options: RESULT_OPTIONS,
                              selected: story.result,
                          })
                        : ""
                }
                ${
                    story.overlay === "round_end"
                        ? storyPicker({
                              label: "Viewer seat",
                              onPick: handlers.showViewer,
                              options: storyResultTable(story).players.map((player) => ({
                                  label: `Viewer: ${player.name}`,
                                  value: String(player.seat),
                              })),
                              selected: String(story.viewerSeat),
                          })
                        : ""
                }
                <button
                    class="board-storybook__btn ${activeClass(story.overlay === "game_end")}"
                    @click=${() => handlers.toggleOverlay("game_end")}
                >Game end</button>
                ${
                    story.overlay === "game_end"
                        ? storyPicker({
                              label: "Achievements unlocked",
                              onPick: (value) => handlers.showUnlocked(parseUnlockCount(value)),
                              options: UNLOCK_COUNTS.map((count) => ({
                                  label: `${String(count)} unlocked`,
                                  value: String(count),
                              })),
                              selected: String(story.unlocked),
                          })
                        : ""
                }
                ${storyPicker({
                    label: "Call shown",
                    onPick: handlers.showCallout,
                    options: CALL_OPTIONS,
                    selected: story.callout ?? "",
                })}
                ${storyPicker({
                    label: "Offers shown",
                    onPick: handlers.showOffers,
                    options: OFFER_OPTIONS,
                    selected: story.offers,
                })}
            </div>
        </div>
    `;
}

/**
 * Mount the board storybook into `host` on `clock`, which times a sent sticker's card and cooldown; its story and
 * overlay are kept in the page's `?state=` and `?overlay=`.
 */
export function mountStorybookBoardOn(host: HTMLElement, clock: Clock): () => void {
    const query = new URLSearchParams(window.location.search);
    const defaultDora = pageCompassDora() ? "compass" : "corner";
    const defaultKita = pageKitaByPlate() ? "plate" : "corner";
    let story: BoardStoryState = {
        callout: parseStoryCall(query.get("callout")),
        compassDora: (query.get("dora") ?? defaultDora) === "compass",
        debug: false,
        endTied: query.get("end") === "tied",
        kitaByPlate: (query.get("kita") ?? defaultKita) === "plate",
        maxIndicators: query.get("indicators") === "max",
        notice: query.get("notice") === "long",
        noticeOpen: false,
        offers: parseStoryOffers(query.get("offers")),
        overlay: parseOverlayParam(query.get("overlay")),
        page: parsePageParam(query.get("page")),
        result: parseResultParam(query.get("result")),
        resultConfirmed: false,
        resultHeld: query.get("held") === "1",
        stickers: NO_STORY_STICKERS,
        sticks: null,
        story: parseStoryParam(query.get("state")),
        switchNames: false,
        switches: SWITCHES_OFF,
        unlocked: parseUnlockCount(query.get("unlocked")),
        viewerSeat: parseViewerParam(query.get("viewer")),
    };

    const timers: (() => void)[] = [];

    function show(next: BoardStoryState): void {
        story = next;
        render(storybookBoardTemplate(story, handlers), host);
    }

    function later(delayMs: number, settle: (current: StoryStickers) => StoryStickers): void {
        timers.push(
            clock.setTimer(delayMs, () => show({ ...story, stickers: settle(story.stickers) })),
        );
    }

    const handlers: BoardStoryHandlers = {
        closeStickers: () => show({ ...story, stickers: { ...story.stickers, open: false } }),
        confirmResult: () => show({ ...story, resultConfirmed: true }),
        layRiichiStick() {
            if (story.sticks !== null) {
                show({ ...story, sticks: nextStickLaid(story.sticks, storyMode(story.story)) });
            }
        },
        openNotice: (open) => show({ ...story, noticeOpen: open }),
        playSwitchCommand(command) {
            if (command.kind === "toggle_switch_names") {
                show({ ...story, switchNames: !story.switchNames });
            } else if (command.kind === "intent" && command.intent.type === "toggle_switch") {
                const { playSwitch } = command.intent;
                show({
                    ...story,
                    switches: { ...story.switches, [playSwitch]: !story.switches[playSwitch] },
                });
            }
        },
        sendSticker: (sticker) =>
            show({
                ...story,
                stickers: { ...story.stickers, ...sentStoryStickers(sticker, clock, later) },
            }),
        showCallout(value) {
            const callout = parseStoryCall(value);
            syncQueryParam("callout", callout ?? "", "");
            show({ ...story, callout });
        },
        showOffers(value) {
            const offers = parseStoryOffers(value);
            syncQueryParam("offers", offers, "none");
            show({ ...story, offers });
        },
        showPage(page) {
            syncQueryParam("page", String(page), "0");
            show({ ...story, page });
        },
        showResult(value) {
            const result = RESULT_STORIES.find((candidate) => candidate === value);
            if (result === undefined) {
                return;
            }
            syncQueryParam("result", result, DEFAULT_RESULT);
            syncQueryParam("page", "0", "0");
            show({ ...story, page: 0, result, resultConfirmed: false });
        },
        showStory(value) {
            const key = TABLE_STORIES.find((candidate) => candidate === value);
            if (key === undefined) {
                return;
            }
            syncQueryParam("state", key, DEFAULT_STORY);
            show({ ...story, story: key });
        },
        showUnlocked(unlocked) {
            syncQueryParam("unlocked", String(unlocked), "0");
            show({ ...story, unlocked });
        },
        showViewer(value) {
            const viewerSeat = parseViewerParam(value);
            syncQueryParam("viewer", String(viewerSeat), "0");
            show({ ...story, viewerSeat });
        },
        toggleCompassDora() {
            const compassDora = !story.compassDora;
            syncQueryParam("dora", compassDora ? "compass" : "corner", defaultDora);
            show({ ...story, compassDora });
        },
        toggleDebug: () => show({ ...story, debug: !story.debug }),
        toggleKitaByPlate() {
            const kitaByPlate = !story.kitaByPlate;
            syncQueryParam("kita", kitaByPlate ? "plate" : "corner", defaultKita);
            show({ ...story, kitaByPlate });
        },
        toggleOverlay(mode) {
            const overlay = story.overlay === mode ? "none" : mode;
            syncQueryParam("overlay", overlay, "none");
            show({ ...story, overlay });
        },
        toggleRiichiSticks() {
            const sequence = (story.sticks?.cue ?? STICKS_CLEARED).sequence + 1;
            show({
                ...story,
                sticks:
                    story.sticks === null ? { cue: { mode: "reset", sequence }, laid: 0 } : null,
            });
        },
        toggleStickerMenu: (seat) =>
            show({
                ...story,
                stickers: {
                    ...story.stickers,
                    menu: seat === null || story.stickers.menu === seat ? null : seat,
                    open: false,
                },
            }),
        toggleStickerMute: (seat) =>
            show({ ...story, stickers: toggledStoryMute(story.stickers, seat) }),
        toggleStickers: () =>
            show({ ...story, stickers: { ...story.stickers, open: !story.stickers.open } }),
    };

    show(story);
    return () => {
        for (const cancel of timers) {
            cancel();
        }
    };
}

/** Mount the board storybook into `host` on the browser's clock. */
export function mountStorybookBoard(host: HTMLElement): () => void {
    return mountStorybookBoardOn(host, browserClock);
}
