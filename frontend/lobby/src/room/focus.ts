import { type ActionCallbacks } from "@/room/handlers";
import { type RoomState } from "@/room/state";

export interface RoomActions extends ActionCallbacks {
    handleOpenTableSettings: () => void;
}

export function withFocus(
    container: HTMLElement,
    state: RoomState,
    actions: ActionCallbacks,
): RoomActions {
    function focus(selector: string): void {
        container.querySelector<HTMLElement>(selector)?.focus();
    }
    function refocus(act: () => void, replacement: string): void {
        const focused = document.activeElement;
        act();
        if (focused?.isConnected === false) {
            focus(replacement);
        }
    }
    return {
        ...actions,
        handleAskKick: (name) =>
            refocus(() => actions.handleAskKick(name), ".room-kick-cancel-btn"),
        handleCancelKick: () => {
            const seat = state.players.findIndex(({ name }) => name === state.kickCandidate);
            refocus(actions.handleCancelKick, `[data-seat="${seat}"] .room-kick-ask-btn`);
        },
        handleKickPlayer: (name) =>
            refocus(() => actions.handleKickPlayer(name), ".room-player-list"),
        handleOpenTableSettings: () => {
            actions.handleSelectTab("settings");
            focus("#room-tab-settings");
        },
        handlePickSeat: (seat, pick) =>
            refocus(() => actions.handlePickSeat(seat, pick), `[data-seat="${seat}"]`),
        handleUnpickSeat: (seat) =>
            refocus(() => actions.handleUnpickSeat(seat), `[data-seat="${seat}"]`),
    };
}
