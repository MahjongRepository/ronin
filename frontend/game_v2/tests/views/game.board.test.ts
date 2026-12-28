import { type MockInstance, assert, describe, expect, it, onTestFinished, vi } from "vitest";

import {
    FULL_TURN_TILE,
    type FakeConnection,
    type FakeOverrides,
    JOIN,
    PROMPT_WAIT_ID,
    mountInDocument,
    mountInDocumentAtCallPrompt,
    mountWithFakes,
    openCallPrompt,
    openFullTurn,
    press,
    riverTile,
} from "#tests/fixtures/game-view";
import {
    loadSeatScenario,
    receivedPayload,
    receivedThrough,
} from "#tests/fixtures/seat-transcripts";
import { wireRonPrompt } from "#tests/fixtures/wire";
import {
    type ClientMessage,
    EVENT_TYPE,
    NUM_TILES,
    WIRE_KEY,
    buildChiAction,
    buildConfirmRoundAction,
    buildDecisionStepMessage,
    buildDiscardAction,
    buildPassAction,
} from "@/shared/protocol";

/** The first tile of the turn's hand that kuikae lets go, 4m, and the turn's wait id. */
const FIRST_FREE_TILE = 12;
const TURN_WAIT_ID = 3;
const ROUND_END_WAIT_ID = 3;

/** Join, then receive the double ron scenario's messages through its round end. */
function openDoubleRonEnd(socket: FakeConnection): void {
    const { transcript } = loadSeatScenario("double_ron_seat_1");
    socket.handlers.onOpen();
    socket.receiveAtServerPace(receivedThrough(transcript, "round end"));
}

function endPanelHold(host: HTMLElement): void {
    host.querySelector(".game__play .board-overlay")?.dispatchEvent(
        new AnimationEvent("animationend", { animationName: "overlay-held" }),
    );
}

/** Join, then receive the call prompt scenario's messages through its turn after the chi (kuikae blocks 3m). */
function openKuikaeTurn(socket: FakeConnection): void {
    const { transcript } = loadSeatScenario("call_prompt_seat_1");
    socket.handlers.onOpen();
    socket.receiveAtServerPace(receivedThrough(transcript, "turn"));
}

function openPlainRiichiDraw(connection: FakeConnection): ClientMessage {
    const { transcript } = loadSeatScenario("own_turn_seat_1");
    connection.handlers.onOpen();
    connection.receiveAtServerPace(receivedThrough(transcript, "furiten"));

    const { [WIRE_KEY.AVAILABLE_ACTIONS]: _offers, ...plain } = receivedPayload(
        transcript,
        "tsumo draw",
    );
    connection.receiveAtServerPace([plain]);
    return buildDiscardAction(
        Number(plain[WIRE_KEY.PACKED_MOVE]) % NUM_TILES,
        Number(plain[WIRE_KEY.WAIT_ID]),
    );
}

function openAutoDiscardDraw(connection: FakeConnection, host: HTMLElement): ClientMessage {
    const { transcript } = loadSeatScenario("anchor_seat_1");
    connection.handlers.onOpen();
    connection.receiveAtServerPace(receivedThrough(transcript, "own turn").slice(0, -1));

    press(host, '.play-switch[title="Auto discard"]');
    const draw = receivedPayload(transcript, "own turn");
    connection.receiveAtServerPace([draw]);
    return buildDiscardAction(
        Number(draw[WIRE_KEY.PACKED_MOVE]) % NUM_TILES,
        Number(draw[WIRE_KEY.WAIT_ID]),
    );
}

function animationsSetting(animations: boolean): FakeOverrides {
    return { motionSetting: { load: () => ({ animations }), save: () => true } };
}

interface SentTileShows {
    readonly selected: number;
    readonly inRiver: number;
}

function sentTileShows(host: HTMLElement, discard: ClientMessage): SentTileShows {
    const tileId = WIRE_KEY.TILE_ID in discard ? discard[WIRE_KEY.TILE_ID] : Number.NaN;
    return {
        inRiver: riverTile(host, tileId),
        selected: host.querySelectorAll(".board-local .hand-tile--selected").length,
    };
}

function measureByArea(this: HTMLElement): DOMRect {
    const area = this.closest<HTMLElement>("[data-area]")?.dataset.area ?? "";
    return new DOMRect(0, area.endsWith("hand") ? 600 : 300, 30, 40);
}

function recordTileMotion(): MockInstance<HTMLElement["animate"]> {
    const { animate: nativeAnimate } = HTMLElement.prototype;
    const animate = vi
        .spyOn(HTMLElement.prototype, "animate")
        .mockImplementation(function animateQuietly(this: HTMLElement, frames, options) {
            const animation = nativeAnimate.call(this, frames, options);
            void animation.finished.catch(() => {});
            return animation;
        });
    const measure = vi
        .spyOn(HTMLElement.prototype, "getBoundingClientRect")
        .mockImplementation(measureByArea);
    onTestFinished(() => {
        animate.mockRestore();
        measure.mockRestore();
    });
    return animate;
}

/** Let the motion a render queued play, then count only what plays from here on. */
async function restartMotionCount(animate: MockInstance<HTMLElement["animate"]>): Promise<void> {
    await Promise.resolve();
    animate.mockClear();
}

interface FlightShows {
    readonly animations: number;
    readonly flyingTile: Element | null;
    readonly inRiver: number;
}

async function flightShows(
    host: HTMLElement,
    animate: MockInstance<HTMLElement["animate"]>,
): Promise<FlightShows> {
    await Promise.resolve();
    return {
        animations: animate.mock.calls.length,
        flyingTile: host.querySelector(".board-motion__tile"),
        inRiver: riverTile(host, FULL_TURN_TILE),
    };
}

interface PacedBoard {
    readonly inRivers: number;
    readonly playable: boolean;
}

function pacedBoard(host: HTMLElement, tileIds: readonly number[]): PacedBoard {
    return {
        inRivers: tileIds.filter(
            (tileId) =>
                host.querySelector(
                    `.game__play [data-area$="-discards"] [data-tile-id="${tileId}"]`,
                ) !== null,
        ).length,
        playable: host.querySelector(".board-local .hand-tile--selectable") !== null,
    };
}

function decisionControls(host: HTMLElement): number {
    return host.querySelectorAll(".game__play .decision-controls__action").length;
}

/**
 * Discard on the full turn, then receive at one instant, as a stall delivers them, every message the server sent after
 * it through the player's next draw; returns the tiles the opponents discarded in it.
 */
function receiveBacklogAfterOwnDiscard(connection: FakeConnection, host: HTMLElement): number[] {
    const backlog = openFullTurn(connection);
    press(host, `.board-local [data-tile-id="${FULL_TURN_TILE}"]`);
    for (const payload of backlog) {
        connection.handlers.onMessage(payload);
    }
    return backlog
        .slice(1)
        .filter((payload) => payload[WIRE_KEY.EVENT_TYPE] === EVENT_TYPE.DISCARD)
        .map((payload) => Number(payload[WIRE_KEY.PACKED_MOVE]) % NUM_TILES);
}

describe("mountGameView board", () => {
    it("plays a backlog delivered at once one move per beat on the timer alone, the player's drawn tile playable only after the last", () => {
        const { clock, connections, host } = mountWithFakes();
        const opponentTiles = receiveBacklogAfterOwnDiscard(connections[0], host);
        const receivedAt = clock.elapsedNow();

        const seen = [0, 300, 600, 900, 1199, 1200].map((after) => {
            clock.advanceTo(receivedAt + after);
            return pacedBoard(host, opponentTiles);
        });

        expect(seen).toEqual([
            { inRivers: 0, playable: false },
            { inRivers: 1, playable: false },
            { inRivers: 2, playable: false },
            { inRivers: 3, playable: false },
            { inRivers: 3, playable: false },
            { inRivers: 3, playable: true },
        ]);
    });

    it("flies the first beat's discard of a played backlog instead of snapping it in with the draw notice behind it", async () => {
        const animate = recordTileMotion();
        const { clock, connections, host } = mountInDocument();
        receiveBacklogAfterOwnDiscard(connections[0], host);
        const receivedAt = clock.elapsedNow();
        await restartMotionCount(animate);

        clock.advanceTo(receivedAt + 300);
        const firstBeat = await flightShows(host, animate);

        expect(firstBeat.flyingTile).toBeInstanceOf(HTMLElement);
    });

    it("shows a backlog at once when the next move resolves the call prompt queued in it, the prompt's controls never shown", () => {
        const { clock, connections, host } = mountWithFakes();
        const [echo, notice, discard, nextNotice] = openFullTurn(connections[0]);
        const offered = Number(discard[WIRE_KEY.PACKED_MOVE]) % NUM_TILES;
        press(host, `.board-local [data-tile-id="${FULL_TURN_TILE}"]`);
        for (const payload of [echo, notice, discard, wireRonPrompt(1, 2, offered, TURN_WAIT_ID)]) {
            connections[0].handlers.onMessage(payload);
        }
        const receivedAt = clock.elapsedNow();
        const beforeResolution = decisionControls(host);

        clock.advanceTo(receivedAt + 100);
        connections[0].handlers.onMessage(nextNotice);
        const seen = [100, 300, 600].map((after) => {
            clock.advanceTo(receivedAt + after);
            return {
                controls: decisionControls(host),
                offeredInRiver: pacedBoard(host, [offered]).inRivers,
            };
        });

        expect(beforeResolution).toBe(0);
        expect(seen).toEqual([
            { controls: 0, offeredInRiver: 1 },
            { controls: 0, offeredInRiver: 1 },
            { controls: 0, offeredInRiver: 1 },
        ]);
    });

    it("shows a backlog too old to play by the time its wake comes in one go, the player's turn with it", () => {
        const { clock, connections, host } = mountWithFakes();
        const opponentTiles = receiveBacklogAfterOwnDiscard(connections[0], host);

        clock.advanceTo(clock.elapsedNow() + 1200);

        expect(pacedBoard(host, opponentTiles)).toEqual({ inRivers: 3, playable: true });
    });

    it.each([
        { animations: true, shows: { inRiver: 1, selected: 0 } },
        { animations: false, shows: { inRiver: 0, selected: 1 } },
    ])(
        "holds an Auto discard draw for one second before the driver sends it, its tile then selected and in the river as $shows with animations $animations",
        ({ animations, shows }) => {
            const { connections, clock, host } = mountWithFakes(animationsSetting(animations));
            const [connection] = connections;
            const discard = openAutoDiscardDraw(connection, host);
            const drawnAt = clock.elapsedNow();
            expect(connection.sent).toEqual([JOIN]);
            expect(host.querySelectorAll(".board-local .hand-tile--selectable")).toHaveLength(14);

            clock.advanceTo(drawnAt + 999);
            expect(connection.sent).toEqual([JOIN]);

            clock.advanceTo(drawnAt + 1000);
            expect(connection.sent).toEqual([JOIN, discard]);
            expect(sentTileShows(host, discard)).toEqual(shows);
        },
    );

    it.each([
        { animations: true, shows: { inRiver: 1, selected: 0 } },
        { animations: false, shows: { inRiver: 0, selected: 1 } },
    ])(
        "shows a post-riichi draw for one second before the driver sends its discard, its tile then selected and in the river as $shows with animations $animations",
        ({ animations, shows }) => {
            const { connections, clock, host } = mountWithFakes(animationsSetting(animations));
            const [connection] = connections;
            const discard = openPlainRiichiDraw(connection);
            const drawnAt = clock.elapsedNow();
            expect(connection.sent).toEqual([JOIN]);
            expect(host.querySelectorAll(".board-local .hand-tile--selectable")).toHaveLength(1);

            clock.advanceTo(drawnAt + 999);
            expect(connection.sent).toEqual([JOIN]);

            clock.advanceTo(drawnAt + 1000);
            expect(connection.sent).toEqual([JOIN, discard]);
            expect(sentTileShows(host, discard)).toEqual(shows);
        },
    );

    it("flies a tapped discard at once and keeps that one flight through the server's matching answer", async () => {
        const animate = recordTileMotion();
        const { connections, host } = mountInDocument();
        const [answer] = openFullTurn(connections[0]);
        await restartMotionCount(animate);
        press(host, `.board-local [data-tile-id="${FULL_TURN_TILE}"]`);
        const launched = await flightShows(host, animate);
        connections[0].handlers.onMessage(answer);
        const adopted = await flightShows(host, animate);

        expect(launched).toMatchObject({ animations: 1, inRiver: 1 });
        expect(launched.flyingTile).toBeInstanceOf(HTMLElement);
        expect(adopted).toMatchObject({ animations: 1, inRiver: 1 });
        expect(adopted.flyingTile).toBe(launched.flyingTile);
    });

    it("sends one discard with the turn's wait id for a tapped tile, and nothing for a kuikae-blocked one or a second tap", () => {
        const { connections, host } = mountWithFakes(animationsSetting(false));
        openKuikaeTurn(connections[0]);

        for (const tile of ["disabled", "selectable", "selected"]) {
            press(host, `.board-local .hand-tile--${tile}`);
        }

        expect(connections[0].sent).toEqual([
            JOIN,
            buildDiscardAction(FIRST_FREE_TILE, TURN_WAIT_ID),
        ]);
        expect(
            host.querySelectorAll('.game__play button.hand-tile:not([aria-disabled="true"])'),
        ).toHaveLength(0);
    });

    it("stands the leave question over a result still held, which Stay finds as it was", () => {
        const { connections, host } = mountInDocument();
        openDoubleRonEnd(connections[0]);
        const result = host.querySelector(".game__play .board-overlay--held");
        assert(result !== null);

        press(host, ".leave-button");
        expect(result.isConnected).toBe(true);
        expect(result.hasAttribute("inert")).toBe(true);
        expect(host.querySelector(".leave-confirm")?.closest(".board-overlay--held")).toBeNull();
        press(host, ".leave-confirm__stay");

        expect(host.querySelector(".game__play .board-overlay--held")).toBe(result);
        expect(result.hasAttribute("inert")).toBe(false);
    });

    it("pages a double ron by the next winner's name, its button focused once the held panel shows, sends one confirm on OK, then waits for the others, counting down", async () => {
        const { connections, host } = mountInDocument();
        openDoubleRonEnd(connections[0]);
        await Promise.resolve();
        endPanelHold(host);

        const labels = [0, 1].map(() => {
            const label = host.querySelector(
                ".game__play .round-end-result__confirm-label",
            )?.textContent;
            const focused = document.activeElement?.classList.contains("round-end-result__confirm");
            press(host, ".round-end-result__confirm");
            return [label?.trim(), focused];
        });

        expect(labels).toEqual([
            ["Bob›", true],
            ["OK", true],
        ]);
        expect(connections[0].sent).toEqual([JOIN, buildConfirmRoundAction(ROUND_END_WAIT_ID)]);
        expect(
            host.querySelector(
                ".game__play .round-end-result__confirm:not(.round-end-result__ghost)",
            ),
        ).toBeNull();
        expect(
            [".round-end-result__waiting", ".round-end-result__countdown"].map(
                (part) =>
                    host.querySelector(
                        `.game__play .round-end-result__wait:not(.round-end-result__ghost) ${part}`,
                    )?.textContent,
            ),
        ).toEqual(["Waiting for others", expect.stringMatching(/^\d+s left$/)]);
    });

    it("lets a seat that confirmed a double ron turn back to the first winner and on again, sending nothing more", async () => {
        const { connections, host } = mountInDocument();
        openDoubleRonEnd(connections[0]);
        await Promise.resolve();
        press(host, ".round-end-result__confirm");
        press(host, ".round-end-result__confirm");

        press(host, ".round-end-result__prev");
        const onFirst = host
            .querySelector(".game__play .round-end-result__confirm:not(.round-end-result__ghost)")
            ?.getAttribute("aria-label");
        press(host, ".round-end-result__confirm");

        expect(onFirst).toBe("Show Bob's win");
        expect(host.querySelector(".game__play .round-end-result__prev")).not.toBeNull();
        expect(connections[0].sent).toEqual([JOIN, buildConfirmRoundAction(ROUND_END_WAIT_ID)]);
    });

    it("sends a pass with the prompt's wait id when the call prompt's Pass is pressed", () => {
        const { connections, host } = mountWithFakes();
        openCallPrompt(connections[0]);

        press(host, ".decision-controls__action--pass");

        expect(connections[0].sent).toEqual([JOIN, buildPassAction(PROMPT_WAIT_ID)]);
    });

    it("sends the picker's step, then the selected chi once, and stays quiet while the meld is pending", () => {
        const { connections, host, sound } = mountInDocumentAtCallPrompt();
        press(host, '.decision-controls__action[aria-label="Chii"]');
        press(host, '.decision-controls__action[aria-label="Chii 2-man and 4-man"]');
        expect(host.querySelector(".decision-controls")).toBeNull();
        expect(host.querySelector(".board-callout")).toBeNull();
        expect(sound.played.filter((cue) => cue.endsWith(".chi"))).toEqual([]);

        expect(connections[0].sent).toEqual([
            JOIN,
            buildDecisionStepMessage(PROMPT_WAIT_ID),
            buildChiAction(8, [4, 12], PROMPT_WAIT_ID),
        ]);
    });

    it("sends riichi's step when its pick opens, and nothing when it is undone", () => {
        const { connections, host } = mountWithFakes();
        const [socket] = connections;
        const { transcript } = loadSeatScenario("own_turn_seat_1");
        socket.handlers.onOpen();
        socket.receiveAtServerPace(receivedThrough(transcript, "rinshan"));
        const sentBefore = socket.sent.length;

        press(host, '[data-focus-key~="riichi-pick"]');
        press(host, '[data-focus-key~="riichi-pick"]');

        const waitId = Number(receivedPayload(transcript, "rinshan")[WIRE_KEY.WAIT_ID]);
        expect(socket.sent.slice(sentBefore)).toEqual([buildDecisionStepMessage(waitId)]);
    });
});
