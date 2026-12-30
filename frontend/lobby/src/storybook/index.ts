import { type RankCode } from "@ronin/shared/rank-names";
import { type MountedView } from "@ronin/shared/router";
import { type TemplateResult, html, render } from "lit-html";

import { FOUR_PLAYER, SANMA } from "@/game-modes";
import { t } from "@/i18n";
import { type RankNextStep, type RankedGame, type RankedMode } from "@/lobby/ranked";
import { rankedTemplate } from "@/lobby/ranked-ui";
import { modeFilterTemplate, modeSwitchTemplate } from "@/mode-switch";
import { type RankedState, createRankedState } from "@/ranked/state";
import { rankedPageTemplate } from "@/ranked/ui";
import { turboBadge } from "@/turbo-badge";

const STORYBOOK_TITLE = "Lobby storybook";

function rankedGameSample(
    schedule: readonly number[],
    step: RankNextStep,
    drop?: RankCode,
): RankedGame {
    return { lastDropsTo: drop ?? null, nextStep: step, schedule };
}

const TO_TWO_DAN = { pointsMissing: 250, rank: "2d", worstPlace: null } as const;

const TO_FIVE_DAN = { pointsMissing: 600, rank: "5d", worstPlace: null } as const;

const ONE_DAN: RankedMode = {
    games: new Map([
        ["hanchan", rankedGameSample([200, 100, 0, -100], { ...TO_TWO_DAN, firstPays: 200 })],
        ["tonpusen", rankedGameSample([100, 50, 0, -50], { ...TO_TWO_DAN, firstPays: 100 })],
    ]),
    progressUnlessGuest: { bar: { end: 700, start: 100 }, rank: "1d", total: 450 },
};

const FOUR_DAN_ON_THE_LINE: RankedMode = {
    games: new Map([
        [
            "sanma_hanchan",
            rankedGameSample([200, 100, -200], { ...TO_FIVE_DAN, firstPays: 200 }, "3d"),
        ],
        [
            "sanma_tonpusen",
            rankedGameSample([100, 50, -100], { ...TO_FIVE_DAN, firstPays: 100 }, "3d"),
        ],
    ]),
    progressUnlessGuest: { bar: { end: 1600, start: 1000 }, rank: "4d", total: 1000 },
};

function rankedWaitSample(change: Partial<RankedState>): TemplateResult {
    const now = Date.now();
    const state = {
        ...createRankedState({ length: "hanchan", mode: FOUR_PLAYER }),
        queue: {
            botsAvailable: true,
            botsJoinAt: now + 47_000,
            players: ["dev", "Nanashi-0421"],
            seats: 4,
        },
        ...change,
    };
    const actions = {
        cancel: () => {},
        reopenGame: () => {},
        startWithBots: () => {},
        waitAgain: () => {},
    };
    return rankedPageTemplate(state, actions, now);
}

function storybookTemplate(): TemplateResult {
    return html`
        <h1 class="storybook-title">Lobby storybook</h1>

        <section class="lobby-section storybook-section">
            <div class="lobby-section-header">
                <h2>Typography</h2>
                <small class="lobby-table-count">text roles</small>
            </div>
            <p>Body text: the quick brown fox jumps over the lazy dog.</p>
            <p class="lobby-muted">Muted text (<code>.lobby-muted</code>): hints, counts and empty states.</p>
            <p><small class="lobby-muted">Small muted text: timestamps and field rules.</small></p>
            <p>Room name: <strong class="lobby-table-name">Jade Torii</strong></p>
            <p><a href="#">Link: navigational text</a></p>
        </section>

        <section class="lobby-section storybook-section">
            <div class="lobby-section-header">
                <h2>Buttons</h2>
                <small class="lobby-table-count">.lobby-button-row</small>
            </div>
            <div class="lobby-button-row">
                <button type="button">Primary</button>
                <button type="button" class="secondary">Secondary</button>
                <button type="button" class="outline">Outline</button>
                <button type="button" class="outline secondary">Outline secondary</button>
                <button type="button" disabled>Disabled</button>
                <a href="#" class="lobby-link-btn outline">Link as button</a>
            </div>
            <p class="lobby-muted storybook-caption">Small buttons (<code>.lobby-small-btn</code>): the nav and the room header.</p>
            <div class="lobby-button-row">
                <button type="button" class="outline secondary lobby-small-btn">Log out</button>
                <a href="#" class="lobby-link-btn outline lobby-small-btn">Register</a>
                <button type="button" class="outline secondary lobby-small-btn">Leave table</button>
            </div>
        </section>

        <section class="lobby-section storybook-section">
            <div class="lobby-section-header">
                <h2>Alerts</h2>
                <small class="lobby-table-count">.lobby-alert</small>
            </div>
            <div class="lobby-alert" role="alert">
                <p>Wrong username or password.</p>
            </div>
            <div class="lobby-alert warning" role="alert">
                <p>That table is no longer open: its game started or everyone left.</p>
            </div>
            <div class="lobby-alert" role="alert">
                <p>You're already seated at another table. Leave it before joining this one.</p>
                <p class="lobby-alert-actions"><a href="#">Go to your table</a><a href="#">Back to lobby</a></p>
            </div>
            <div class="lobby-alert warning" role="alert">
                <p>The connection to the table was lost. Reload the page to rejoin.</p>
                <p class="lobby-alert-actions"><a href="#">Reload</a><a href="#">Back to lobby</a></p>
            </div>
        </section>

        <section class="lobby-section storybook-section">
            <div class="lobby-section-header">
                <h2>Form</h2>
                <small class="lobby-table-count">auth card</small>
            </div>
            <article class="auth-card storybook-auth-card">
                <form>
                    <label for="sg-username">Username
                        <input type="text" id="sg-username" value="dev" aria-describedby="sg-username-help">
                        <small id="sg-username-help">3–16 letters, numbers or underscores.</small>
                    </label>
                    <label for="sg-password">Password
                        <input type="password" id="sg-password" placeholder="Your password">
                    </label>
                    <label for="sg-confirm">Confirm password
                        <input type="password" id="sg-confirm" value="mismatch" aria-invalid="true">
                    </label>
                    <button type="button">Submit</button>
                </form>
                <p class="auth-note">Helper text with <a href="#">a link</a></p>
            </article>
        </section>

        <section class="lobby-section storybook-section">
            <div class="lobby-section-header">
                <h2>Lobby actions</h2>
                <small class="lobby-table-count">.lobby-return-btn, .lobby-choices</small>
            </div>
            <div class="lobby-actions">
                <button type="button" class="lobby-return-btn">
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                        <path d="M8 5l11 7-11 7z" stroke-linejoin="round"/>
                    </svg>
                    <span class="lobby-action-text">
                        <span class="lobby-action-label">Return to game</span>
                        <span class="lobby-action-hint">Continue playing in this tab</span>
                    </span>
                </button>
            </div>
            <div class="lobby-choices">
                <div class="lobby-choice">
                    <span class="lobby-action-text">
                        <span class="lobby-action-label">Easy bots</span>
                        <span class="lobby-action-hint">1-kyu</span>
                    </span>
                    <button type="button" class="lobby-choice-btn" data-level="easy">Play</button>
                </div>
                <div class="lobby-choice">
                    <span class="lobby-action-text">
                        <span class="lobby-action-label">Medium bots</span>
                        <span class="lobby-action-hint">3 free</span>
                    </span>
                    <button type="button" class="lobby-choice-btn" data-level="medium">Play</button>
                </div>
                <div class="lobby-choice">
                    <span class="lobby-action-text">
                        <span class="lobby-action-label">Hard bots</span>
                        <span class="lobby-action-hint">1 free</span>
                    </span>
                    <button type="button" class="lobby-choice-btn" data-level="hard" disabled>Play</button>
                </div>
                <div class="lobby-choice">
                    <span class="lobby-action-text">
                        <span class="lobby-action-label">Custom table</span>
                        <span class="lobby-action-hint">Set it up your way</span>
                    </span>
                    <button type="button" class="secondary lobby-choice-btn">Create</button>
                </div>
            </div>
            <div class="last-table">
                <h3 class="last-table-title">Last table · 4 players</h3>
                <p class="last-table-about">
                    <span class="last-table-mix"><span class="last-table-mix-part">1 Hard</span> <span class="last-table-mix-part">1 Medium</span> <span class="last-table-mix-part">1 Easy</span></span>
                    <span class="lobby-room-label"><span class="lobby-label-parts"><span class="lobby-label-part">Hanchan</span><span class="lobby-label-part">600+0s</span><span class="lobby-label-part">Hints off</span><span class="lobby-label-part"><span class="room-live-warning">Spectators see all hands live.</span></span></span></span>
                </p>
                <button type="button" class="secondary last-table-btn">Play again</button>
                <button type="button" class="last-table-remove" aria-label="Remove last table">
                    <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M1 1l10 10M11 1 1 11"/></svg>
                </button>
            </div>
        </section>

        <section class="lobby-section storybook-section">
            <div class="lobby-section-header">
                <h2>Ranked</h2>
                <small class="lobby-table-count">.lobby-ranked, .ranked-wait</small>
            </div>
            ${rankedTemplate(FOUR_PLAYER, { closed: false, isGuest: false, modeUnlessLoading: ONE_DAN, waiting: { hanchan: 2 } })}
            <p class="lobby-muted storybook-caption">On the line after two last places.</p>
            ${rankedTemplate(SANMA, { closed: false, isGuest: false, modeUnlessLoading: FOUR_DAN_ON_THE_LINE, waiting: {} })}
            <p class="lobby-muted storybook-caption">The waiting page, and a start that failed.</p>
            ${rankedWaitSample({})}
            ${rankedWaitSample({ pageError: { code: "game_server_full", seatedRoomId: null } })}
        </section>

        <section class="lobby-section storybook-section">
            <div class="lobby-section-header">
                <h2>Player count</h2>
                <small class="lobby-table-count">.mode-switch, .games-switch</small>
            </div>
            <div class="stats-tools">${modeSwitchTemplate(FOUR_PLAYER, () => {})}</div>
            <div class="games-tools">
                ${modeFilterTemplate(SANMA, () => {})}
                <button type="button" class="games-switch" role="switch" aria-checked="true"><span class="games-switch-track" aria-hidden="true"></span>Tournaments only</button>
            </div>
        </section>

        <section class="lobby-section storybook-section">
            <div class="lobby-section-header">
                <h2>Table rows</h2>
                <small class="lobby-table-count">5 open</small>
            </div>
            <ul class="lobby-room-list">
                <li class="lobby-room-row">
                    <span class="lobby-room-lead">
                        <span class="lobby-room-title"><span class="lobby-table-name">Jade Torii</span></span>
                        <span class="lobby-room-label"><span class="lobby-label-parts"><span class="lobby-label-part">5+20s</span></span></span>
                    </span>
                    <span class="seat-names"><span class="seat-name" title="dev">dev</span><span class="seat-name seat-name--free"><span class="lobby-visually-hidden">Open seat</span></span><span class="seat-name seat-name--free"><span class="lobby-visually-hidden">Open seat</span></span><span class="seat-name seat-name--free"><span class="lobby-visually-hidden">Open seat</span></span></span>
                    <button type="button" class="lobby-join-btn lobby-join-btn--ghost">Join</button>
                </li>
                <li class="lobby-room-row">
                    <span class="lobby-room-lead">
                        <span class="lobby-room-title"><span class="lobby-table-name">Misty Onsen</span></span>
                        <span class="lobby-room-label"><span class="lobby-label-parts"><span class="lobby-label-part">600+0s</span><span class="lobby-label-part">Live</span><span class="lobby-label-part">Hints off</span></span></span>
                    </span>
                    <span class="seat-names"><span class="seat-name" title="a_very_long_username_for_tests">a_very_long_username_for_tests</span><span class="seat-name seat-name--free"><span class="lobby-visually-hidden">Open seat</span></span><span class="seat-name seat-name--free"><span class="lobby-visually-hidden">Open seat</span></span><span class="seat-name seat-name--free"><span class="lobby-visually-hidden">Open seat</span></span></span>
                    <button type="button" class="lobby-join-btn lobby-join-btn--ghost">Join</button>
                </li>
                <li class="lobby-room-row lobby-room-row--mine">
                    <span class="lobby-room-lead">
                        <span class="lobby-room-title"><span class="lobby-table-name">Crimson Origami</span></span>
                        <span class="lobby-room-label"><span class="lobby-label-parts"><span class="lobby-label-part">3+5s</span><span class="lobby-label-part">Live</span></span></span>
                    </span>
                    <span class="seat-names"><span class="seat-name" title="dev">dev</span><span class="seat-name" title="dev2">dev2</span><span class="seat-name seat-name--free"><span class="lobby-visually-hidden">Open seat</span></span><span class="seat-name" title="dev3">dev3</span></span>
                    <a href="#" class="lobby-link-btn lobby-join-btn">Back to your table</a>
                </li>
                <li class="lobby-room-row">
                    <span class="lobby-room-lead">
                        <span class="lobby-room-title"><span class="lobby-table-name">Silver Koi</span> ${turboBadge()}</span>
                        <span class="lobby-room-label"><span class="lobby-label-parts"><span class="lobby-label-part">Custom rules</span></span></span>
                    </span>
                    <span class="seat-names"><span class="seat-name" title="dev">dev</span><span class="seat-name" title="dev2">dev2</span><span class="seat-name" title="dev3">dev3</span><span class="seat-name" title="dev4">dev4</span></span>
                    <span class="lobby-join-btn lobby-full-badge">Full</span>
                </li>
                <li class="lobby-room-row">
                    <span class="lobby-room-lead">
                        <span class="lobby-room-title"><span class="lobby-table-name">Amber Crane</span></span>
                        <span class="lobby-room-label"><span class="lobby-label-parts"><span class="lobby-label-part">5+20s</span></span></span>
                    </span>
                    <span class="seat-names"><span class="seat-name" title="dev">dev</span><span class="seat-name" title="dev2">dev2</span><span class="seat-name seat-name--free"><span class="lobby-visually-hidden">Open seat</span></span></span>
                    <button type="button" class="lobby-join-btn lobby-join-btn--ghost">Join</button>
                </li>
            </ul>
        </section>

        <section class="lobby-section storybook-section">
            <div class="lobby-section-header">
                <h2>Empty state</h2>
                <small class="lobby-table-count">.lobby-empty</small>
            </div>
            <div class="lobby-empty lobby-empty--boxed">
                <p class="lobby-empty-title">No games played yet</p>
                <p class="lobby-empty-hint">Finished games and their replays show up here.</p>
            </div>
        </section>

        <section class="lobby-section storybook-section">
            <div class="lobby-section-header">
                <h2>Table room</h2>
                <small class="lobby-table-count">.room</small>
            </div>
            <div class="room">
                <header class="room-header">
                    <h2>Jade Torii</h2>
                    <button type="button" class="outline secondary lobby-small-btn room-leave-btn">Leave table</button>
                </header>
                <div class="lobby-tabs room-tabs" role="tablist">
                    <button type="button" role="tab" id="sb-tab-players" aria-controls="sb-tabpanel-players sb-tabpanel-chat" aria-selected="true">Players <span class="room-tab-count">2/4</span></button>
                    <button type="button" role="tab" id="sb-tab-settings" aria-selected="false">Table settings</button>
                </div>
                <div class="room-views">
                    <div class="room-view room-view--players" id="sb-tabpanel-players" role="tabpanel" aria-labelledby="sb-tab-players">
                        <div class="room-panel room-players-panel">
                            <ul class="room-player-list">
                                <li class="room-player-item me">
                                    <span class="room-player-status room-seat-mark person" role="img" title="Host" aria-label="Host">D</span>
                                    <span class="room-player-name">dev</span>
                                    <span class="room-player-badge">Host</span>
                                </li>
                                <li class="room-player-item">
                                    <span class="room-player-status room-seat-mark person" role="img" title="Not ready" aria-label="Not ready">D</span>
                                    <span class="room-player-name">dev2</span>
                                    <span class="room-player-state not-ready" aria-hidden="true">Not ready</span>
                                    <button type="button" class="room-seat-remove-btn room-kick-ask-btn" title="Kick dev2" aria-label="Kick dev2">
                                        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                                            <path d="M2.5 2.5l7 7M9.5 2.5l-7 7" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
                                        </svg>
                                    </button>
                                </li>
                                <li class="room-player-item picked-bot">
                                    <span class="room-player-status room-seat-mark bot" role="img" title="Easy bot" aria-label="Easy bot">AI</span>
                                    <span class="room-player-name">Easy bot</span>
                                    <button type="button" class="room-seat-remove-btn" title="Remove bot" aria-label="Remove bot">
                                        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                                            <path d="M2.5 2.5l7 7M9.5 2.5l-7 7" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
                                        </svg>
                                    </button>
                                </li>
                                <li class="room-player-item open">
                                    <span class="room-player-status room-seat-mark open" role="img" title="Open seat" aria-label="Open seat"></span>
                                    <div class="room-seat-picks">
                                        <button type="button" class="room-seat-pick-btn"><span class="room-seat-pick-name">Easy bot</span><span class="room-seat-pick-note">1-kyu</span></button>
                                        <button type="button" class="room-seat-pick-btn"><span class="room-seat-pick-name">Medium bot</span><span class="room-seat-pick-note">4-dan</span><span class="room-seat-pick-note">2 free</span></button>
                                        <button type="button" class="room-seat-pick-btn" disabled><span class="room-seat-pick-name">Hard bot</span><span class="room-seat-pick-note">7-dan+</span><span class="room-seat-pick-note">none free</span></button>
                                    </div>
                                </li>
                            </ul>
                        </div>
                    </div>
                    <div class="room-view room-view--chat" id="sb-tabpanel-chat" role="region" aria-label="Chat">
                        <div class="room-panel room-chat-panel">
                            <div class="room-chat-messages" role="log">
                                <div class="room-chat-entry system">
                                    <span class="room-chat-time">12:04 PM</span>
                                    <span class="room-chat-text">You joined the table</span>
                                </div>
                                <div class="room-chat-entry system">
                                    <span class="room-chat-time">12:04 PM</span>
                                    <span class="room-chat-text">dev2 joined</span>
                                </div>
                                <div class="room-chat-entry">
                                    <span class="room-chat-time">12:05 PM</span>
                                    <span class="room-chat-sender">dev2</span>
                                    <span class="room-chat-text">Ready when you are.</span>
                                </div>
                            </div>
                            <form class="room-chat-input" role="group">
                                <input type="text" aria-label="Chat message" autocomplete="off" placeholder="Type a message…">
                                <button type="button" class="outline">Send</button>
                            </form>
                        </div>
                    </div>
                </div>
                <div class="room-action">
                    <div class="room-table-summary">
                        <button type="button" class="room-table-summary-line" title="Table settings"><span class="room-table-summary-part">Hanchan</span><span class="room-table-summary-part">5+20s</span><span class="room-table-summary-part">Hints on</span><span class="room-table-summary-part room-table-summary-warning"><span class="room-live-warning">Spectators see all hands live.</span></span><span class="room-table-summary-part room-table-summary-change">Change</span></button>
                    </div>
                    <div class="room-action-buttons">
                        <button type="button" class="room-start-btn" disabled aria-describedby="sb-action-hint">Start game</button>
                    </div>
                    <div class="room-action-notes">
                        <p class="room-start-failure">The game server couldn't be reached. Try starting again.</p>
                        <p class="room-action-hint" id="sb-action-hint">1 seat open. Add a bot or wait for a player</p>
                    </div>
                </div>
            </div>
            <p class="lobby-muted storybook-caption">A guest's Table settings view, with a new chat message.</p>
            <div class="room">
                <div class="lobby-tabs room-tabs" role="tablist">
                    <button type="button" role="tab" id="sb-guest-tab-players" aria-selected="false">Players <span class="room-tab-count">2/4</span><span class="room-tab-unread"><span class="lobby-visually-hidden">New chat messages</span></span></button>
                    <button type="button" role="tab" id="sb-guest-tab-settings" aria-controls="sb-tabpanel-settings" aria-selected="true">Table settings</button>
                </div>
                <div class="room-views">
                    <div class="room-view room-view--settings" id="sb-tabpanel-settings" role="tabpanel" aria-labelledby="sb-guest-tab-settings">
                        <div class="settings table-settings">
                            <div class="settings__group">
                                <div class="settings__row">
                                    <span class="settings__name">Length</span>
                                    <span class="settings__value">Hanchan</span>
                                    <span class="settings__hint">Hanchan: East and South rounds. Tonpuu: East only.</span>
                                </div>
                                <div class="settings__row">
                                    <span class="settings__name">Timer</span>
                                    <span class="settings__value">5+20s</span>
                                    <span class="settings__hint">Seconds per turn + time bank per round.</span>
                                </div>
                                <div class="settings__row">
                                    <span class="settings__name">Live delay</span>
                                    <span class="settings__value">0 min</span>
                                    <span class="settings__hint"><span class="table-hint-variants"><span class="inactive">Spectators watch 5 minutes behind.</span><span class="room-live-warning">Spectators see all hands live.</span></span></span>
                                </div>
                                <div class="settings__row">
                                    <span class="settings__name">Hints</span>
                                    <span class="settings__value">On</span>
                                    <span class="settings__hint">Marks waits, dora and matching tiles.</span>
                                </div>
                            </div>
                            <section class="settings__section" aria-label="Rules">
                                <h3 class="settings__heading" aria-hidden="true">Rules</h3>
                                <div class="settings__group">
                                    <div class="settings__row">
                                        <span class="settings__name">Uma</span>
                                        <span class="settings__value">30/10</span>
                                        <span class="settings__hint">1st to 4th place: +30, +10, −10, −30.</span>
                                    </div>
                                    <div class="settings__row">
                                        <span class="settings__name">Busting</span>
                                        <span class="settings__value">Off</span>
                                        <span class="settings__hint">The game plays on when a player falls below 0 points. Bots may play oddly: they aren't built for this setting.</span>
                                    </div>
                                </div>
                            </section>
                        </div>
                    </div>
                </div>
            </div>
            <p class="lobby-muted storybook-caption">The host's kick, asking to confirm (<code>.room-kick-confirm</code>).</p>
            <ul class="room-player-list">
                <li class="room-player-item">
                    <span class="room-player-status room-seat-mark person" role="img" title="Ready" aria-label="Ready">N</span>
                    <span class="room-player-name">Nanashi-0421</span>
                    <span class="room-kick-confirm">
                        <button type="button" class="lobby-small-btn room-kick-btn" title="They can't rejoin this table">Kick</button>
                        <button type="button" class="outline secondary lobby-small-btn room-kick-cancel-btn">Cancel</button>
                    </span>
                </li>
            </ul>
        </section>

        <section class="lobby-section storybook-section">
            <div class="lobby-section-header">
                <h2>History card</h2>
                <small class="lobby-table-count">.games-card</small>
            </div>
            <div class="games-list">
                <article class="games-card">
                    <header class="games-card-header">
                        <div class="games-card-label">
                            <span class="games-wind" aria-hidden="true">南</span>
                            <span class="games-type">Hanchan</span>
                            ${turboBadge()}
                        </div>
                        <time class="games-time" datetime="2026-10-24T03:09:00+00:00">Oct 24, 03:09 UTC</time>
                    </header>
                    <div class="games-standings">
                        <div class="games-standings-legend" aria-hidden="true">
                            <span>Points</span>
                            <span>Result</span>
                        </div>
                        <div class="games-standing games-standing--winner">
                            <span class="games-rank">1</span>
                            <span class="games-name">dev2</span>
                            <span class="games-score" title="Points">41,200</span>
                            <span class="games-pts games-pts--positive" title="Result">+51</span>
                        </div>
                        <div class="games-standing games-standing--me">
                            <span class="games-rank">2</span>
                            <span class="games-name">dev</span>
                            <span class="games-you">You</span>
                            <span class="games-score" title="Points">27,900</span>
                            <span class="games-pts games-pts--positive" title="Result">+8</span>
                        </div>
                        <div class="games-standing">
                            <span class="games-rank">3</span>
                            <span class="games-name">ai-easy-1</span>
                            <span class="games-score" title="Points">19,400</span>
                            <span class="games-pts games-pts--negative" title="Result">-21</span>
                        </div>
                        <div class="games-standing">
                            <span class="games-rank">4</span>
                            <span class="games-name">ai-easy-2</span>
                            <span class="games-score" title="Points">11,500</span>
                            <span class="games-pts games-pts--negative" title="Result">-38</span>
                        </div>
                    </div>
                    <footer class="games-card-footer">
                        <div class="games-meta">
                            <span class="games-copy-status" role="status"></span>
                            <span class="games-meta-tag">42m 10s</span>
                            <span class="games-meta-tag">9 rounds</span>
                        </div>
                        <div class="games-card-actions">
                            <button class="games-copy-btn" title="Copy for AI review (JSON)" aria-label="Copy for AI review (JSON)" type="button">
                                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                                    <rect x="5.5" y="5.5" width="9" height="9" rx="1.5" stroke="currentColor" stroke-width="1.5"/>
                                    <path d="M11 1.5H3A1.5 1.5 0 0 0 1.5 3v8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
                                </svg>
                            </button>
                            <a class="games-card-link" href="#">View replay</a>
                        </div>
                    </footer>
                </article>
            </div>
        </section>
    `;
}

export function mountStorybookView(host: HTMLElement): MountedView {
    function draw(): void {
        document.title = t("page.title.with_page", { page: STORYBOOK_TITLE });
        render(storybookTemplate(), host);
    }
    draw();
    return { rerender: draw, unmount: () => {} };
}
