import { type TemplateResult, html, nothing, render } from "lit-html";

import {
    type ClientEffect,
    type LiveClient,
    type LiveEvent,
    NO_PLAY_UI,
    PlayBoard,
    type PlayCommand,
    type PlayUi,
    decisionOf,
    motionSettingStore,
    playDisplay,
    scenarioCheckpoint,
    seatScenarioFromTranscript,
    startGameClient,
    stepGameClient,
    stepPlayUi,
} from "@/entities/client";
import { browserClock } from "@/shared/clock";
import { replayPageUrl } from "@/shared/config";
import {
    LOCALES,
    type Locale,
    type WindScript,
    applyPageLocale,
    applyWindScript,
    pageLocale,
} from "@/shared/i18n";
import { type SetBoardAppearance, applyBoardAppearanceChange } from "@/shared/lib";

import {
    DECISION_STORIES,
    type DecisionStoryKey,
    STORY_KEYS,
    type TranscriptName,
    parsedTranscript,
} from "./storybook-decisions-stories";
import { STORYBOOK_INDEX, storybookNav } from "./storybook-nav";

/** The page's story, the client state it shows, the view's `ui`, and what the last answer sent. */
interface StoryScreen {
    readonly story: DecisionStoryKey;
    readonly state: LiveClient;
    readonly ui: PlayUi;
    readonly sent: readonly ClientEffect[];
}

/** The client state after the transcript's step labelled `label`, run as the live driver would run it. */
function checkpointState(transcriptName: TranscriptName, label: string): LiveClient {
    const transcript = parsedTranscript(transcriptName);
    const handoff = {
        claimId: "storybook",
        gameTicket: "storybook",
        seatVersion: 0,
        wsUrl: `ws://storybook/ws/${transcript.gameId}`,
    };
    return scenarioCheckpoint(seatScenarioFromTranscript(transcript, handoff), label);
}

/** The client state of a fresh page whose first socket the snapshot labelled `label` answers, at its time. */
function freshPageState(transcriptName: TranscriptName, label: string): LiveClient {
    const transcript = parsedTranscript(transcriptName);
    const snapshot = transcript.events.find((candidate) => candidate.label === label);
    if (snapshot?.kind !== "received") {
        throw new Error(`${transcriptName} received no message labelled ${label}`);
    }
    const { at, payload } = snapshot;
    const handoff = {
        claimId: "storybook",
        gameTicket: "storybook",
        seatVersion: 0,
        wsUrl: `ws://storybook/ws/${transcript.gameId}`,
    };
    const events: readonly LiveEvent[] = [
        { at, kind: "transport_opened" },
        { at, kind: "server_message", raw: payload },
    ];
    return events.reduce(
        (current, event) => stepGameClient(current, event).state,
        startGameClient(transcript.gameId, handoff, at).state,
    );
}

function storyScreen(key: DecisionStoryKey): StoryScreen {
    const {
        atTable,
        confirmingLeave,
        followUp,
        freshPage,
        label,
        noticeSheet,
        pickRiichi,
        resultPage,
        stalled,
        tileSprite,
        transcript,
        withoutHints,
    } = DECISION_STORIES[key];
    const checkpoint = freshPage
        ? freshPageState(transcript, label)
        : checkpointState(transcript, label);
    const reached = withoutHints
        ? {
              ...checkpoint,
              table: {
                  ...checkpoint.table,
                  options: { hints: false, ranked: null, testPlay: false },
              },
          }
        : checkpoint;
    const seated = atTable?.(reached) ?? reached;
    const state = (followUp?.(seated) ?? []).reduce(
        (current, event) => stepGameClient(current, event).state,
        seated,
    );
    const waitId = decisionOf(state)?.waitId ?? null;
    const picked = {
        ...NO_PLAY_UI,
        animationsOn: motionSettingStore().load().animations,
        confirmingLeave: confirmingLeave ?? false,
        noticeSheet: noticeSheet ?? null,
        riichiPickWaitId: pickRiichi ? waitId : null,
        serverStalled: stalled ?? false,
        tileSprite: tileSprite ?? NO_PLAY_UI.tileSprite,
    };
    const ui = stepPlayUi(state, picked, {
        kind: "show_result_page",
        page: resultPage,
    });
    return { sent: [], state, story: key, ui };
}

function parseStory(search: string): DecisionStoryKey | null {
    const param = new URLSearchParams(search).get("state");
    return STORY_KEYS.find((key) => key === param) ?? null;
}

/** Keep the story in the query, beside whatever else the page was opened with. */
function syncStoryParam(story: DecisionStoryKey): void {
    const url = new URL(window.location.href);
    url.searchParams.set("state", story);
    history.replaceState(null, "", url);
}

function describeSent(sent: readonly ClientEffect[]): TemplateResult | typeof nothing {
    if (sent.length === 0) {
        return nothing;
    }
    return html`<pre class="decisions-storybook__sent">
${sent.map((effect) => JSON.stringify(effect)).join("\n")}</pre>`;
}

/** The story the picker's change names, shown; a value naming none is ignored. */
function pickStory(event: Event, show: (story: DecisionStoryKey) => void): void {
    const { target } = event;
    const key = target instanceof HTMLSelectElement ? target.value : "";
    const picked = STORY_KEYS.find((candidate) => candidate === key);
    if (picked !== undefined) {
        show(picked);
    }
}

/** The settings menu's choices kept on the page: the language, the wind letters, the tiles' labels. */
interface PageLanguageHandlers {
    readonly onLanguage: (locale: Locale) => void;
    readonly onWinds: (script: WindScript) => void;
    readonly onBoardAppearance: SetBoardAppearance;
}

/** The page's controls: the story picker's and the board's. */
interface StoryHandlers extends PageLanguageHandlers {
    readonly show: (story: DecisionStoryKey) => void;
    readonly onCommand: (command: PlayCommand) => void;
}

function storyBoard(
    { state, ui }: StoryScreen,
    onCommand: (command: PlayCommand) => void,
    { onLanguage, onBoardAppearance, onWinds }: PageLanguageHandlers,
): TemplateResult {
    return PlayBoard({
        clock: browserClock,
        display: playDisplay(state, ui),
        links: {
            achievements: STORYBOOK_INDEX,
            confirm: STORYBOOK_INDEX,
            replay: replayPageUrl(state.table.gameId, state.viewerSeat),
        },
        onBoardAppearance,
        onCommand,
        onLanguage,
        onWinds,
    });
}

const GALLERY_PATH = "/play/storybook/decisions";

function storybookTemplate(
    screen: StoryScreen,
    { onCommand, onLanguage, onBoardAppearance, onWinds, show }: StoryHandlers,
): TemplateResult {
    const { sent, story } = screen;
    return html`
    <div class="board-page decisions-storybook">
      <div class="board-page__board">
        ${storyBoard(screen, onCommand, { onBoardAppearance, onLanguage, onWinds })}
      </div>
      <div class="board-page__aside">
        <a class="board-storybook__btn" href="${STORYBOOK_INDEX}">Back</a>
        <a class="board-storybook__btn" href="${GALLERY_PATH}">All decisions</a>
        <div class="board-storybook__picker">
          <select
            class="board-storybook__select"
            aria-label="Story"
            @change=${(event: Event) => pickStory(event, show)}
          >
            ${STORY_KEYS.map(
                (key) =>
                    html`<option value=${key} ?selected=${key === story}>
                  ${DECISION_STORIES[key].title}
                </option>`,
            )}
          </select>
        </div>
        ${describeSent(sent)}
      </div>
    </div>
  `;
}

/** Stories the gallery leaves out: what tells them from another story lies outside its crop, or nothing does. */
const GALLERY_HIDDEN: ReadonlySet<DecisionStoryKey> = new Set([
    "anchor_call_expired",
    "anchor_turn",
    "chankan_prompt",
    "faces_missing",
    "move_refused",
    "notices_stacked",
    "player_back",
    "player_left",
    "turn_in_bank",
]);

/** The stories whose board owes an open decision under no panel: the gallery's, in the page's order. */
function galleryScreens(): readonly StoryScreen[] {
    const shown = STORY_KEYS.filter((key) => !GALLERY_HIDDEN.has(key));
    return shown.map(storyScreen).filter(({ state, ui }) => {
        const display = playDisplay(state, ui);
        return display.decisionStanding !== null && display.overlay === null;
    });
}

/** Every decision story at once, each a desktop board cropped to its own hand, melds and controls. */
function galleryTemplate(
    screens: readonly StoryScreen[],
    onCommand: (story: DecisionStoryKey, command: PlayCommand) => void,
    language: PageLanguageHandlers,
): TemplateResult {
    const { onLanguage } = language;
    return html`
    <div class="decisions-gallery">
      ${storybookNav(GALLERY_PATH)}
      <div
        class="decisions-gallery__languages"
        role="group"
        aria-label="Language"
      >
        ${LOCALES.map(
            (locale) =>
                html`<button
              type="button"
              class="board-storybook__btn ${locale === pageLocale() ? "board-storybook__btn--active" : ""}"
              aria-pressed=${String(locale === pageLocale())}
              @click=${() => onLanguage(locale)}
            >
              ${locale}
            </button>`,
        )}
      </div>
      ${screens.map(
          (screen) =>
              html`<section class="decisions-gallery__item">
            <h2 class="decisions-gallery__title">
              <a href="?state=${screen.story}"
                >${DECISION_STORIES[screen.story].title}</a
              >
            </h2>
            <div class="decisions-gallery__crop">
              <div class="decisions-gallery__board">
                ${storyBoard(screen, (command) => onCommand(screen.story, command), language)}
              </div>
            </div>
            ${describeSent(screen.sent)}
          </section>`,
      )}
    </div>
  `;
}

/** The screen after the board's command: an intent stepped through the client's dispatcher, the rest the view's. */
function commanded(screen: StoryScreen, command: PlayCommand): StoryScreen {
    const { state, ui } = screen;
    if (command.kind !== "intent") {
        return { ...screen, ui: stepPlayUi(state, ui, command) };
    }
    const step = stepGameClient(state, {
        at: state.now,
        intent: command.intent,
        kind: "intent",
    });
    return {
        ...screen,
        sent: step.effects,
        state: step.state,
        ui: stepPlayUi(step.state, ui, command),
    };
}

/**
 * Mount the decisions storybook: the live board at labelled checkpoints of the generated seat transcripts, in the
 * story the page's `?state=` names, or, without one, every story owing a decision at once. Its controls step the
 * client's own dispatcher, so a tap shows the answer the live game would send and the state it leaves, with no socket
 * behind it.
 */
export function mountStorybookDecisions(host: HTMLElement): () => void {
    const named = parseStory(window.location.search);
    const gallery = named === null;
    let screens = named === null ? galleryScreens() : [storyScreen(named)];
    const page: PageLanguageHandlers = {
        onBoardAppearance: (change) => {
            applyBoardAppearanceChange(change);
            draw();
        },
        onLanguage: (locale) => {
            applyPageLocale(locale);
            draw();
        },
        onWinds: (script) => {
            applyWindScript(script);
            draw();
        },
    };

    function draw(): void {
        const [first] = screens;
        if (gallery) {
            render(galleryTemplate(screens, onStoryCommand, page), host);
        } else if (first !== undefined) {
            render(
                storybookTemplate(first, {
                    ...page,
                    onCommand: (command) => onStoryCommand(first.story, command),
                    show,
                }),
                host,
            );
        }
    }

    function show(key: DecisionStoryKey): void {
        syncStoryParam(key);
        screens = [storyScreen(key)];
        draw();
    }

    function onStoryCommand(story: DecisionStoryKey, command: PlayCommand): void {
        screens = screens.map((screen) =>
            screen.story === story ? commanded(screen, command) : screen,
        );
        draw();
    }

    draw();
    return () => {
        render(nothing, host);
    };
}
