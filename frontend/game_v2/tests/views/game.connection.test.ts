import { describe, expect, it, onTestFinished, vi } from "vitest";

import { type ManualClock } from "#tests/fixtures/clock";
import {
    CONTINUE_URL,
    FakeConnection,
    JOIN,
    mountWithFakes,
    openCallPrompt,
    press,
    seeFirstDeal,
    seeGameStart,
    waitingNotices,
} from "#tests/fixtures/game-view";
import { GAME_ID, HANDOFF } from "#tests/fixtures/scenario";
import {
    WIRE_GAME_END,
    WIRE_GAME_JOINED,
    WIRE_GAME_RECONNECTED,
    WIRE_GAME_STARTED,
    WIRE_ROUND_STARTED,
    wireMeld,
    wireRoundEnd,
    wireSeatDiscard,
    wireSessionError,
} from "#tests/fixtures/wire";
import { mountOutsideCache } from "@/shared/lib";
import {
    type FreezeCause,
    type FreezeLink,
    type FreezeOutcome,
    WIRE_KEY,
    buildFreezeMessage,
    buildReconnectMessage,
    buildResyncMessage,
} from "@/shared/protocol";
import { type Stall } from "@/shared/websocket";

/** The first deal of a game that started, then its end. */
function endGame(socket: FakeConnection): void {
    socket.handlers.onMessage(WIRE_ROUND_STARTED);
    socket.handlers.onMessage(wireRoundEnd(null));
    socket.handlers.onMessage(WIRE_GAME_END);
}

/** Join a game that already started, then get told to retry the RECONNECT later. */
function waitOutRetryLater(socket: FakeConnection): void {
    socket.handlers.onOpen();
    socket.handlers.onMessage(wireSessionError("join_game_already_started"));
    socket.handlers.onMessage(wireSessionError("reconnect_retry_later"));
}

const RECONNECT = buildReconnectMessage(HANDOFF);

function gameWithMenuOpen(): ReturnType<typeof mountWithFakes> {
    const mounted = mountWithFakes();
    seeFirstDeal(mounted.connections[0]);
    press(mounted.host, ".game-menu__toggle");
    return mounted;
}

function roundTrip(host: HTMLElement): string | null | undefined {
    return host.querySelector(".game__play .game-menu__round-trip")?.textContent;
}

function stallNotice(host: HTMLElement): string | null | undefined {
    return host.querySelector(".game__play .board-notice--warning .board-notice__body")
        ?.textContent;
}

function uprightPlayState(host: HTMLElement): string | undefined {
    return host.querySelector(".game__rotate .rotate-panel__play-state")?.textContent.trim();
}

function slowBadge(host: HTMLElement): Element | null {
    return host.querySelector(".game__play .game-menu__slow");
}

function firePageEvent(type: "pagehide" | "pageshow", persisted: boolean): void {
    window.dispatchEvent(Object.assign(new Event(type), { persisted }));
}

function openStorablePage(): ReturnType<typeof mountWithFakes>[] {
    const mounts: ReturnType<typeof mountWithFakes>[] = [];
    const unmount = mountOutsideCache(window, () => {
        const view = mountWithFakes();
        mounts.push(view);
        return view;
    });
    onTestFinished(unmount);
    return mounts;
}

describe("mountOutsideCache", () => {
    it("lets the seat go only as the browser stores the page, and takes it again once on the way back", () => {
        const mounts = openStorablePage();
        const [{ clock, connections }] = mounts;
        connections[0].handlers.onOpen();
        seeGameStart(connections[0]);

        firePageEvent("pagehide", false);
        firePageEvent("pageshow", false);
        expect(connections[0].disconnected).toBe(false);

        firePageEvent("pagehide", true);
        clock.advanceTo(60_000);
        expect(connections[0].disconnected).toBe(true);
        expect(connections).toHaveLength(1);

        firePageEvent("pageshow", true);
        firePageEvent("pageshow", true);
        expect(mounts).toHaveLength(2);
        mounts[1].connections[0].handlers.onOpen();
        expect(mounts[1].connections[0].sent).toEqual([JOIN]);
    });

    it("keeps a finished game's results for the way back", () => {
        const mounts = openStorablePage();
        const [{ connections, host }] = mounts;
        connections[0].handlers.onOpen();
        seeGameStart(connections[0]);
        endGame(connections[0]);

        firePageEvent("pagehide", true);
        firePageEvent("pageshow", true);

        expect(mounts).toHaveLength(1);
        expect(host.querySelector(".round-end-result__confirm")).not.toBeNull();
    });
});

describe("mountGameView", () => {
    it("reopens a dropped socket when its retry comes due and resumes the seat on it", () => {
        const { clock, connections } = mountWithFakes();
        connections[0].handlers.onOpen();
        seeGameStart(connections[0]);

        connections[0].handlers.onClose(1006, "");
        clock.advanceTo(999);
        expect(connections).toHaveLength(1);
        clock.advanceTo(1000);
        expect(connections).toHaveLength(2);

        connections[1].handlers.onOpen();
        expect(connections[1].sent).toEqual([RECONNECT]);
    });

    it("lets no retry callback reopen a socket after dispose", () => {
        const { clock, connections, dispose, host } = mountWithFakes();
        connections[0].handlers.onOpen();
        connections[0].handlers.onClose(1006, "");
        const retry = clock.lastTimer();

        dispose();
        retry.callback();

        expect(retry.cancelled).toBe(true);
        expect(connections).toHaveLength(1);
        expect(host.childElementCount).toBe(0);
    });

    it("lets no retry callback resend RECONNECT after a terminal close", () => {
        const { clock, connections, sink } = mountWithFakes();
        const [socket] = connections;
        waitOutRetryLater(socket);
        const retry = clock.lastTimer();

        socket.handlers.onClose(4002, "replaced_by_new_connection");
        retry.callback();

        expect(retry.cancelled).toBe(true);
        expect(socket.sent).toEqual([JOIN, RECONNECT]);
        expect(connections).toHaveLength(1);
        expect(sink.clearHandoff).toHaveBeenCalledExactlyOnceWith(GAME_ID);
    });

    it("clears the handoff and a standing stall at the game end, so a return to the page joins with no dead ticket, and confirms on to the continue route, with no tap to play upright", () => {
        const { connections, host, sink } = mountWithFakes({ canEnterLandscape: true });
        const [socket] = connections;
        socket.handlers.onOpen();
        seeGameStart(socket);
        socket.handlers.onStall(stalledSince(0));
        endGame(socket);
        expect(boardNotices(host)).toEqual([]);
        socket.handlers.onClose(1000, "game_ended");
        expect(boardNotices(host)).toEqual([]);
        expect(sink.clearHandoff).toHaveBeenCalledExactlyOnceWith(GAME_ID);
        expect(host.querySelector(".game__rotate .rotate-panel__play")).toBeNull();

        press(host, ".round-end-result__confirm");

        expect(host.querySelector(`.game__play a[href="${CONTINUE_URL}"]`)).not.toBeNull();
    });

    it("tells an upright phone that the game keeps running only between its first deal and its end", () => {
        const { connections, host } = mountWithFakes();
        const [socket] = connections;
        const keepsRunning = "The game keeps running meanwhile.";
        socket.handlers.onOpen();
        socket.handlers.onMessage(WIRE_GAME_JOINED);
        expect(uprightPlayState(host)).toBe("");

        socket.handlers.onMessage(WIRE_GAME_STARTED);
        socket.handlers.onMessage(WIRE_ROUND_STARTED);
        expect(uprightPlayState(host)).toBe(keepsRunning);

        socket.handlers.onMessage(wireRoundEnd(null));
        socket.handlers.onMessage(WIRE_GAME_END);
        socket.handlers.onClose(1000, "game_ended");
        expect(uprightPlayState(host)).toBe("");
    });

    it("treats a socket factory that throws as a failed connection and retries it", () => {
        const { clock, connections, host } = mountWithFakes({
            connect: (url, handlers) => {
                if (clock.now() === 0) {
                    throw new Error("refused URL");
                }
                const connection = new FakeConnection(url, handlers, clock);
                connections.push(connection);
                return connection;
            },
            debug: true,
        });
        expect(host.querySelector(".log-entry .log-raw")?.textContent).toContain("connect_failed");

        clock.advanceTo(1000);

        expect(connections).toHaveLength(1);
    });

    it("ends as failed, shown on the page, when running an effect throws, and keeps taking input", () => {
        const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
        onTestFinished(() => consoleError.mockRestore());
        const { connections, host, sink } = mountWithFakes({
            clearHandoff: () => {
                throw new Error("storage blocked");
            },
        });
        connections[0].handlers.onOpen();

        connections[0].handlers.onMessage(wireSessionError("reconnect_no_session"));
        expect(host.querySelector(".game-menu__status-label")?.textContent).toBe(
            "Something went wrong",
        );
        expect(host.querySelector(".game-menu__toggle")?.getAttribute("aria-label")).toBe(
            "Settings, Error",
        );

        press(host, ".failure-panel__reload");
        host.querySelector<HTMLElement>(".game__rotate .failure-panel__leave")?.click();
        expect(sink.reload).toHaveBeenCalledOnce();
        expect(sink.clearHandoff).toHaveBeenCalledTimes(2);
    });

    it("reports a server message it cannot read on the console and the board, without the debug log, and asks the open socket for a snapshot", () => {
        const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
        onTestFinished(() => consoleError.mockRestore());
        const {
            connections: [socket],
            host,
        } = mountWithFakes();
        seeFirstDeal(socket);

        socket.handlers.onMessage({ [WIRE_KEY.EVENT_TYPE]: 999 });
        socket.handlers.onUndecodableFrame("Received a non-binary frame");

        expect(consoleError).toHaveBeenCalledTimes(2);
        expect(
            host.querySelector(".game__play .board-notice--error .board-notice__body")?.textContent,
        ).toBe("2 unreadable messages");
        expect(host.querySelector(".log-entry")).toBeNull();
        expect(socket.sent).toEqual([JOIN, buildResyncMessage()]);
        expect(socket.disconnected).toBe(false);
    });

    it("ignores a late callback from a socket it already replaced, its 4002 included", () => {
        const { clock, connections, host } = mountWithFakes();
        const [first] = connections;
        first.handlers.onClose(1006, "");
        clock.advanceTo(1000);

        first.handlers.onClose(1006, "");
        first.handlers.onClose(4002, "replaced_by_new_connection");

        const armed = clock.timers.filter((timer) => !timer.cancelled).map((timer) => timer.at);
        expect(armed).toEqual([4500]);
        expect(host.querySelector(".failure-panel__title")).toBeNull();
    });
});

describe("mountGameView round trip", () => {
    it("shows the socket's round trip in the settings menu while connected, and forgets it with the socket", () => {
        const { clock, connections, host } = gameWithMenuOpen();

        connections[0].handlers.onRoundTrip(47.6);
        expect(roundTrip(host)).toBe("48 ms");

        connections[0].handlers.onClose(1006, "");
        expect(roundTrip(host)).toBeUndefined();

        clock.advanceTo(1000);
        connections[0].handlers.onRoundTrip(30);
        connections[1].handlers.onOpen();
        expect(roundTrip(host)).toBeUndefined();
    });

    it("marks the cog of a closed menu when the round trip turns slow, and shows the latest one in a menu opened later", () => {
        const { connections, host } = mountWithFakes();
        seeFirstDeal(connections[0]);

        connections[0].handlers.onRoundTrip(520);
        expect(slowBadge(host)).not.toBeNull();
        connections[0].handlers.onRoundTrip(50);
        expect(slowBadge(host)).toBeNull();
        connections[0].handlers.onRoundTrip(60);
        press(host, ".game-menu__toggle");

        expect(roundTrip(host)).toBe("60 ms");
    });

    it("says on the board that the link is slow from a second's round trip until it is well below it, for a new socket anew", () => {
        const { clock, connections, host } = mountWithFakes();
        seeFirstDeal(connections[0]);

        const shown = [999, 1000, 800, 650, 1200].map((roundTripMs) => {
            connections[0].handlers.onRoundTrip(roundTripMs);
            return boardNotices(host);
        });
        const slow = ["Slow connection"];
        expect(shown).toEqual([[], slow, slow, [], slow]);

        connections[0].handlers.onClose(1006, "");
        clock.advanceTo(1000);
        connections[1].handlers.onOpen();
        connections[1].handlers.onMessage(WIRE_GAME_RECONNECTED);
        expect(boardNotices(host)).toEqual(["Reconnected"]);
    });

    it("says on the board that the server stopped answering, with the menu's slow round trip kept and the cog's slow badge off, until it answers", () => {
        const { connections, host } = gameWithMenuOpen();
        connections[0].handlers.onRoundTrip(520);
        expect(slowBadge(host)).not.toBeNull();

        connections[0].handlers.onStall(stalledSince(0));
        expect(stallNotice(host)).toBe("Connection interrupted");
        expect(roundTrip(host)).toBe("520 ms");
        expect(host.querySelector(".game__play .game-menu__round-trip--slow")).not.toBeNull();
        expect(slowBadge(host)).toBeNull();

        connections[0].handlers.onStall(null);
        expect(stallNotice(host)).toBeUndefined();
        expect(slowBadge(host)).not.toBeNull();
    });
});

function stalledSince(since: number): Stall {
    return { heardFrom: null, lateAnswerFrom: null, since };
}

function freeze(
    cause: FreezeCause,
    durationMs: number,
    outcome: FreezeOutcome,
    { endedAgoMs = 0, link = null as FreezeLink | null, omitted = 0 } = {},
) {
    const told = cause === "network" ? (link ?? "dead") : null;
    return buildFreezeMessage({ cause, durationMs, link: told, outcome }, endedAgoMs, omitted);
}

function boardNotices(host: HTMLElement): (string | undefined)[] {
    return [...host.querySelectorAll(".game__play .board-notice__body")].map((body) =>
        body.textContent?.trim(),
    );
}

/** Take a pong on `socket` and return what the page sent on it for that. */
function sentAfterPong(socket: FakeConnection): unknown[] {
    const before = socket.sent.length;
    socket.handlers.onRoundTrip(50);
    return socket.sent.slice(before);
}

describe("mountGameView connection trouble", () => {
    it("keeps telling the player from the stall through the reconnect to the seat's return, closing the dead socket only then, and reports the freeze", () => {
        const { clock, connections, host } = mountWithFakes();
        seeFirstDeal(connections[0]);

        clock.advanceTo(3000);
        connections[0].handlers.onStall(stalledSince(0));
        expect(boardNotices(host)).toEqual(["Connection interrupted"]);

        clock.advanceTo(8000);
        connections[0].handlers.onClose(1006, "pings_unanswered");
        expect(boardNotices(host)).toEqual(["Reconnecting…"]);
        clock.advanceTo(8000);
        expect(connections).toHaveLength(2);
        expect(sentAfterPong(connections[1])).toEqual([]);

        connections[1].handlers.onOpen();
        clock.advanceTo(9200);
        expect(boardNotices(host)).toEqual(["Reconnecting…"]);
        expect(connections[0].disconnected).toBe(false);
        connections[1].handlers.onMessage(WIRE_GAME_RECONNECTED);
        expect(connections[0].disconnected).toBe(true);
        expect(boardNotices(host)).toEqual(["Reconnected"]);
        expect(sentAfterPong(connections[1])).toEqual([freeze("network", 9200, "reconnected")]);
        expect(sentAfterPong(connections[1])).toEqual([]);
    });

    it("reports a stall its socket recovered from and a page freeze as the causes they are, one per pong", () => {
        const { clock, connections, page } = mountWithFakes();
        seeFirstDeal(connections[0]);

        clock.advanceTo(4500);
        connections[0].handlers.onStall(stalledSince(500));
        connections[0].handlers.onStall(null);
        page.onFreeze(1700, 4000);

        expect(sentAfterPong(connections[0])).toEqual([freeze("network", 4000, "recovered")]);
        expect(sentAfterPong(connections[0])).toEqual([
            freeze("page", 1700, "recovered", { endedAgoMs: 500 }),
        ]);
    });

    it("tells a page that loads into an outage that the game is out of reach once its open socket gets no answer", () => {
        const { connections, host } = mountWithFakes();
        connections[0].handlers.onOpen();
        connections[0].handlers.onStall(stalledSince(0));

        expect(waitingNotices(host)).toEqual(["Can't reach the game. Retrying…"]);
    });

    it.each([
        ["dead", { heardFrom: 19_500, lateAnswerFrom: 19_500, since: 10_000 }],
        ["one_way", { heardFrom: 14_000, lateAnswerFrom: 19_500, since: 10_000 }],
        ["slow", { heardFrom: 14_000, lateAnswerFrom: 15_000, since: 10_000 }],
    ] as const)(
        "reports a stall as %s by what still came over its link, not by the backlog as it ended",
        (link, stall) => {
            const { clock, connections } = mountWithFakes();
            seeFirstDeal(connections[0]);
            clock.advanceTo(20_000);

            connections[0].handlers.onStall(stall);
            connections[0].handlers.onStall(null);

            expect(sentAfterPong(connections[0])).toEqual([
                freeze("network", 10_000, "recovered", { link }),
            ]);
        },
    );

    it("counts no time out of view into a freeze, and none for one the player never saw", () => {
        const { clock, connections, page } = mountWithFakes();
        seeFirstDeal(connections[0]);

        page.onHidden();
        connections[0].handlers.onStall(stalledSince(0));
        clock.advanceTo(60_000);
        connections[0].handlers.onStall(null);
        connections[0].handlers.onStall(stalledSince(60_000));
        clock.advanceTo(600_000);
        page.onShown();
        clock.advanceTo(603_500);
        connections[0].handlers.onStall(null);

        expect(sentAfterPong(connections[0])).toEqual([freeze("network", 3500, "recovered")]);
        expect(sentAfterPong(connections[0])).toEqual([]);
    });

    it("counts a stall from the page's return when it began before that, and from its corrected start", () => {
        const { clock, connections, page } = mountWithFakes();
        seeFirstDeal(connections[0]);
        const { handlers } = connections[0];

        page.onHidden();
        clock.advanceTo(2900);
        page.onShown();
        clock.advanceTo(3000);
        handlers.onStall(stalledSince(0));
        clock.advanceTo(3100);
        handlers.onStall(null);
        expect(sentAfterPong(connections[0])).toEqual([]);

        handlers.onStall(stalledSince(3200));
        clock.advanceTo(120_000);
        handlers.onStall(stalledSince(115_000));
        handlers.onStall(null);
        expect(sentAfterPong(connections[0])).toEqual([freeze("network", 5000, "recovered")]);
    });

    it("keeps the outcome a page freeze ended with when its socket drops before it is told", () => {
        const { clock, connections, page } = mountWithFakes();
        seeFirstDeal(connections[0]);
        page.onFreeze(1700, 0);
        connections[0].handlers.onClose(1006, "");
        clock.advanceTo(1000);
        connections[1].handlers.onOpen();
        connections[1].handlers.onMessage(WIRE_GAME_RECONNECTED);

        expect(sentAfterPong(connections[1])).toEqual([
            freeze("page", 1700, "recovered", { endedAgoMs: 1000 }),
        ]);
    });

    it("judges a page freeze by the seat as it ended, and a stall's link by what came since the page's return", () => {
        const { clock, connections, page } = mountWithFakes();
        seeFirstDeal(connections[0]);
        connections[0].handlers.onStall({ heardFrom: 1000, lateAnswerFrom: 1500, since: 0 });
        clock.advanceTo(9000);
        page.onShown();
        clock.advanceTo(10_000);
        connections[0].handlers.onClose(1006, "");
        page.onFreeze(1700, 9900);
        clock.advanceTo(10_000);
        connections[1].handlers.onOpen();
        clock.advanceTo(13_000);
        connections[1].handlers.onMessage(WIRE_GAME_RECONNECTED);

        expect(sentAfterPong(connections[1])).toEqual([
            freeze("page", 1700, "recovered", { endedAgoMs: 3100 }),
        ]);
        expect(sentAfterPong(connections[1])).toEqual([freeze("network", 4000, "reconnected")]);
    });

    it("leaves a socket given up open while a move it brought is still shown ahead of its close", () => {
        const { clock, connections } = mountWithFakes();
        seeFirstDeal(connections[0]);
        clock.advanceTo(20_000);
        connections[0].handlers.onMessage(wireSeatDiscard(3, 40, {}));
        connections[0].handlers.onMessage(wireMeld(0));
        connections[0].handlers.onClose(1006, "pings_unanswered");
        expect(connections[0].disconnected).toBe(false);

        clock.advanceTo(20_000);
        connections[1].handlers.onOpen();
        connections[1].handlers.onMessage(WIRE_GAME_RECONNECTED);
        expect(connections[0].disconnected).toBe(true);
    });

    it("holds on to a socket given up only until it closes by itself, and to none that closed", () => {
        const { clock, connections } = mountWithFakes();
        seeFirstDeal(connections[0]);
        connections[0].handlers.onClose(1006, "pings_unanswered");
        clock.advanceTo(0);
        connections[1].handlers.onClose(1006, "");
        clock.advanceTo(2000);
        connections[0].handlers.onReleased();
        connections[2].handlers.onOpen();
        connections[2].handlers.onMessage(WIRE_GAME_RECONNECTED);

        expect(connections.map(({ disconnected }) => disconnected)).toEqual([false, false, false]);
    });

    it("keeps the latest ten freezes and says how many it dropped", () => {
        const { connections, page } = mountWithFakes();
        seeFirstDeal(connections[0]);

        for (let ms = 1001; ms <= 1013; ms += 1) {
            page.onFreeze(ms, 0);
        }

        expect(sentAfterPong(connections[0])).toEqual([
            freeze("page", 1004, "recovered", { omitted: 3 }),
        ]);
        expect(sentAfterPong(connections[0])).toEqual([freeze("page", 1005, "recovered")]);
    });

    it("reopens a dropped socket at once and probes a held one when the browser is back online, and does nothing after the end", () => {
        const { clock, connections, page } = mountWithFakes();
        seeFirstDeal(connections[0]);
        page.onOnline();
        expect(connections[0].probes).toBe(1);
        expect(connections).toHaveLength(1);

        connections[0].handlers.onClose(1006, "");
        page.onOnline();
        expect(connections).toHaveLength(2);

        connections[1].handlers.onClose(4002, "replaced_by_new_connection");
        page.onOnline();
        page.onShown();
        clock.advanceTo(60_000);
        expect(connections).toHaveLength(2);
        expect(connections[1].probes).toBe(0);
    });
});

describe("mountGameView after a sleep", () => {
    it.each([
        ["elapsed time ran through it", (clock: ManualClock) => clock.advanceTo(60_000)],
        [
            "elapsed time paused, as a forward wall step looks",
            (clock: ManualClock) => clock.stepWall(60_000),
        ],
    ])(
        "shows the open prompt expired on the first tick after the device wakes from a sleep past its time (%s)",
        (_sleep, sleep) => {
            const { clock, connections, host } = mountWithFakes();
            openCallPrompt(connections[0]);

            sleep(clock);
            clock.advanceTo(clock.elapsedNow() + 1000);

            expect(
                host.querySelector(".game__rotate .rotate-panel__decision--expired"),
            ).not.toBeNull();
            expect(connections[0].sent).toEqual([JOIN]);
        },
    );
});

describe("mountGameView connection", () => {
    it("sets the socket's silence limit past the longest wait the server names: the pending game's once joined, then the game's timer settings", () => {
        const { connections } = mountWithFakes();
        const [socket] = connections;
        socket.handlers.onOpen();
        expect(socket.silenceLimitMs).toBe(90_000);

        socket.handlers.onMessage({ ...WIRE_GAME_JOINED, [WIRE_KEY.PENDING_GAME_TIMEOUT]: 300 });
        expect(socket.silenceLimitMs).toBe(325_000);

        const timer = {
            [WIRE_KEY.BANK_SECONDS]: 120,
            [WIRE_KEY.GAME_START_CONFIRM]: 3,
            [WIRE_KEY.MAX_BANK_SECONDS]: 180,
            [WIRE_KEY.ROUND_ADVANCE_TIMEOUT]: 15,
            [WIRE_KEY.BASE_TURN_SECONDS]: 10,
        };
        socket.handlers.onMessage({
            ...WIRE_GAME_STARTED,
            [WIRE_KEY.SEAT]: 0,
            [WIRE_KEY.TIMER_SETTINGS]: timer,
        });

        expect(socket.silenceLimitMs).toBe(225_000);
    });

    it("stamps a close on running time after the wall clock stepped back an hour, so its retry comes due on time", () => {
        const { clock, connections } = mountWithFakes();
        connections[0].handlers.onOpen();
        seeGameStart(connections[0]);

        clock.stepWall(-3_600_000);
        clock.advanceTo(500);
        connections[0].handlers.onClose(1006, "");
        clock.advanceTo(1499);
        expect(connections).toHaveLength(1);
        clock.advanceTo(1500);
        expect(connections).toHaveLength(2);
    });

    it("tells of a socket that does not open after 3.5 s, gives up on it after 10 s and opens another on the retry", () => {
        const { clock, connections, host } = mountWithFakes();

        clock.advanceTo(3499);
        expect(waitingNotices(host)).toEqual([]);
        clock.advanceTo(3500);
        expect(waitingNotices(host)).toEqual(["Can't reach the game. Retrying…"]);
        clock.advanceTo(9999);
        expect(connections[0].disconnected).toBe(false);
        clock.advanceTo(10_000);
        expect(connections[0].disconnected).toBe(true);
        expect(waitingNotices(host)).toEqual(["Can't reach the game. Retrying…"]);
        clock.advanceTo(11_000);

        expect(connections).toHaveLength(2);
    });

    it("blocks the board with why a terminal close ended the session, and leaves only on its button", () => {
        const { connections, host, sink } = mountWithFakes();
        connections[0].handlers.onOpen();
        seeGameStart(connections[0]);

        connections[0].handlers.onClose(4002, "replaced_by_new_connection");
        expect(sink.leaveToLobby).not.toHaveBeenCalled();
        const titles = [".game__play", ".game__rotate"].map(
            (place) => host.querySelector(`${place} .failure-panel__title`)?.textContent,
        );
        expect(titles).toEqual(["Opened elsewhere", "Opened elsewhere"]);

        press(host, ".failure-panel__leave");
        expect(sink.leaveToLobby).toHaveBeenCalledOnce();
    });
});
