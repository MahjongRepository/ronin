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
    WIRE_GAME_STARTED,
    WIRE_ROUND_STARTED,
    wireRoundEnd,
    wireSessionError,
} from "#tests/fixtures/wire";
import { WIRE_KEY, buildReconnectMessage, buildResyncMessage } from "@/shared/protocol";

/** Join, see the game start, then its end. */
function endGame(socket: FakeConnection): void {
    socket.handlers.onOpen();
    seeGameStart(socket);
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

function slowBadge(host: HTMLElement): Element | null {
    return host.querySelector(".game__play .game-menu__slow");
}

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

    it("clears the handoff at the game end, so a return to the page joins with no dead ticket, and confirms on to the continue route", () => {
        const { connections, host, sink } = mountWithFakes();
        endGame(connections[0]);
        expect(sink.clearHandoff).toHaveBeenCalledExactlyOnceWith(GAME_ID);

        press(host, ".round-end-result__confirm");

        expect(host.querySelector(`.game__play a[href="${CONTINUE_URL}"]`)).not.toBeNull();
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
        ).toBe("2 messages unread");
        expect(host.querySelector(".log-entry")).toBeNull();
        expect(socket.sent).toEqual([JOIN, buildResyncMessage()]);
        expect(socket.disconnected).toBe(false);
    });

    it("ignores a late callback from a socket it already replaced", () => {
        const { clock, connections } = mountWithFakes();
        const [first] = connections;
        first.handlers.onClose(1006, "");
        clock.advanceTo(1000);

        first.handlers.onClose(1006, "");

        const armed = clock.timers.filter((timer) => !timer.cancelled).map((timer) => timer.at);
        expect(armed).toEqual([11_000]);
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

    it("says on the board that the server stopped answering, with the menu's slow round trip kept and the cog's slow badge off, until it answers", () => {
        const { connections, host } = gameWithMenuOpen();
        connections[0].handlers.onRoundTrip(520);
        expect(slowBadge(host)).not.toBeNull();

        connections[0].handlers.onStall(true);
        expect(stallNotice(host)).toBe("Connection interrupted");
        expect(roundTrip(host)).toBe("520 ms");
        expect(host.querySelector(".game__play .game-menu__round-trip--slow")).not.toBeNull();
        expect(slowBadge(host)).toBeNull();

        connections[0].handlers.onStall(false);
        expect(stallNotice(host)).toBeUndefined();
        expect(slowBadge(host)).not.toBeNull();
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

        expect(socket.silenceLimitMs).toBe(215_000);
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

    it("gives up on a socket that never opens after 10 s and opens another on the retry", () => {
        const { clock, connections, host } = mountWithFakes();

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
