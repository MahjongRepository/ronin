import {
    type ControlSlots,
    type Counters,
    FIELD_GAP,
    FURITEN_GAP,
    FURITEN_H,
    FURITEN_RESERVE,
    NOTICE_TEXT_MIN,
    PHONE_SWITCH_COLUMNS,
    SHORT_BLOCK_ROWS,
    countersAt,
    countersLengths,
    doraFitting,
    leaveLengths,
    noticeText,
    stickersLengths,
    switchBlockColumns,
    switchRows,
    switchesForm,
} from "./board-geometry-controls";
import { phoneActions, phoneCallsEnd, phoneTimer } from "./board-geometry-decisions";
import {
    type BoardShell,
    PANEL_GAP,
    type ShellRoom,
    type SwitchesForm,
    menuSize,
    phoneChrome,
} from "./board-geometry-frame";
import {
    RAIL_GAP,
    REPLAY_GROUP_GAPS,
    phoneReplayColumn,
    phoneReplayPlace,
} from "./board-geometry-replay";
import {
    STRIP_CONTROL_CLEAR,
    opponentStrips,
    ownRowSlot,
    topHandEnd,
} from "./board-geometry-table";

/**
 * A phone's stickers' button's top: at the right rail's foot where the rail holds it, else at the right bar's foot
 * above the own row (px).
 */
function phoneStickersTop({ at, frame }: ShellRoom, left: number): number {
    const foot = frame.box.height - at("m");
    const inRail = left >= at("felt-right") - 0.001;
    return (inRail ? foot : Math.min(foot, at("lines-end"))) - at("menu-size");
}

/** A phone's notices' field is at least this tall where the play switches stand in a column (px): two lines of its least text. */
const PHONE_FIELD_LEAST =
    2 * Math.ceil(1.3 * NOTICE_TEXT_MIN) + 2 * Math.ceil(0.3 * NOTICE_TEXT_MIN);

/**
 * A phone's play switches: at the left rail's foot, their right edge on the rail's own (`railRight`, a gap off the
 * felt's border), the widest block the rail holds, else a column, each where it leaves the notices' field over the
 * furiten mark `PHONE_FIELD_LEAST` tall under `fieldTop`; else the block at the left bar's foot above the own row, at
 * `lineEnd`, at the felt's edge, the short block, without the locked sorting, where the whole one leaves no such field.
 * Their form, columns and box (px).
 */
function phoneSwitches({
    fieldTop,
    lineEnd,
    m,
    railFoot,
    railRight,
    switchH,
}: Readonly<
    Record<"fieldTop" | "lineEnd" | "m" | "railFoot" | "railRight" | "switchH", number>
>): Readonly<Record<"bottom" | "columns" | "left" | "top", number> & { form: SwitchesForm }> {
    function leavesField(top: number): boolean {
        return top - 2 * FURITEN_GAP - FURITEN_H - fieldTop >= PHONE_FIELD_LEAST;
    }
    const railColumns = switchBlockColumns(railRight - m, switchH) ?? 1;
    const railTop = railFoot - switchRows(railColumns) * switchH;
    if (railRight - m >= switchH && leavesField(railTop)) {
        return {
            bottom: railFoot,
            columns: railColumns,
            form: switchesForm(railColumns),
            left: Math.floor(railRight - railColumns * switchH),
            top: railTop,
        };
    }
    const foot = Math.max(m, lineEnd);
    const wholeTop = foot - switchRows(PHONE_SWITCH_COLUMNS) * switchH;
    const whole = leavesField(wholeTop);
    return {
        bottom: foot,
        columns: PHONE_SWITCH_COLUMNS,
        form: whole ? "block" : "short-block",
        left: m,
        top: whole ? wholeTop : foot - SHORT_BLOCK_ROWS * switchH,
    };
}

/**
 * A phone's counters at the felt's top-left corner, at the larger dora of two places, inside it from its edge (`m` in)
 * and straddling the edge, each at most the chrome's wanted and ending at `barRight`, short of the left strip; inside
 * where both are as large, straddling centred on the edge where the margin and `barRight` allow (px).
 */
function phoneCounters({
    barRight,
    feltLeft,
    m,
    rw,
}: Readonly<Record<"barRight" | "feltLeft" | "m" | "rw", number>>): {
    readonly counters: Counters;
    readonly left: number;
} {
    const wanted = phoneChrome(rw).doraW;
    const insideLeft = feltLeft + m;
    const inside = doraFitting({ room: barRight - insideLeft, wanted });
    const straddling = doraFitting({ room: barRight - m, wanted });
    if (inside >= straddling) {
        return { counters: countersAt(inside), left: insideLeft };
    }
    const counters = countersAt(straddling);
    return {
        counters,
        left: Math.max(m, Math.min(feltLeft - counters.width / 2, barRight - counters.width)),
    };
}

/**
 * A phone's leave button: on the cog's left where the right rail holds both off the felt, else under it where the rail's controls
 * below leave it the height, else, beside a replay's full rail, at the left rail's foot.
 */
function phoneLeave(
    { at }: ShellRoom,
    {
        cogLeft,
        controlsTop,
        leftFoot,
    }: Readonly<Record<"cogLeft" | "controlsTop" | "leftFoot", number>>,
): Readonly<Record<"beside" | "left" | "top", number>> {
    const m = at("m");
    const cog = at("menu-size");
    const step = cog + RAIL_GAP;
    const railHoldsBoth = cogLeft - step >= at("felt-right") - 0.001;
    if (railHoldsBoth && m + cog <= controlsTop) {
        return { beside: step, left: cogLeft - step, top: m };
    }
    return m + step + cog + RAIL_GAP <= controlsTop
        ? { beside: 0, left: cogLeft, top: m + step }
        : { beside: 0, left: m, top: leftFoot - cog };
}

/**
 * A phone's controls in the rails beside its felt and the bars beside the table column. The left side: the counters at
 * the felt's top-left corner (`phoneCounters`), the play switches at the rail's foot (`phoneSwitches`), and the furiten
 * mark and the notices' field between them, reaching over the felt's edge to short of the left strip. The right rail:
 * the cog at its top, the leave button by it (`phoneLeave`), and a replay's controls (`phoneReplayColumn`) at its foot,
 * or at the right bar's foot above the own row (`phoneReplayPlace`), a replay's panel clear of them; over a panel the notices keep their field, over it. Live
 * play's decisions stand in the band the layout holds them in (`phoneActions`), but ending at the own hand's
 * thirteenth tile, as a desktop's, over the right strip's foot where its lane stands above the own row, their controls
 * wrapping up from its bottom right over the own river and the plates, and their timer over the drawn tile
 * (`phoneTimer`).
 */
function phoneControls(room: ShellRoom): ControlSlots {
    const { at, frame, tier } = room;
    const { height, width } = frame.box;
    const m = at("m");
    const replaying = frame.slots.band === "replay";
    const feltLeft = at("felt-left");
    const feltRight = at("felt-right");
    const lanesBeside = at("lines-end") >= height - m - 0.001;
    const leftBarRight = at("col-left") - FIELD_GAP;
    const railFoot = height - m;
    const place = phoneReplayPlace({
        beside: lanesBeside,
        chrome: { ...tier, m },
        feltRight,
        height,
        lineEnd: at("lines-end"),
        rw: at("rw"),
        width,
    });
    const widestControl = Math.max(menuSize(at("rw")), place.inRail ? place.block.width : 0);
    const rightRail = {
        left: Math.min(feltRight + RAIL_GAP, width - m - widestControl),
        right: width - m,
    };
    const replay = phoneReplayColumn(place, width - m);
    const band = { ...phoneActions(at), right: phoneCallsEnd(at) };
    const actions = replaying ? replay.rect : band;
    const counters = phoneCounters({
        barRight: leftBarRight,
        feltLeft,
        m,
        rw: at("rw"),
    });
    const fieldTop = m + counters.counters.height + FIELD_GAP;
    const switches = phoneSwitches({
        fieldTop,
        lineEnd: at("lines-end"),
        m,
        railFoot,
        railRight: feltLeft - RAIL_GAP,
        switchH: tier.switchH,
    });
    const blockRight = switches.left + switches.columns * tier.switchH;
    const furitenBottom = switches.top - FURITEN_GAP;
    const furitenLeft = Math.max(m, (switches.left + blockRight - FURITEN_RESERVE) / 2);
    const field = {
        bottom: furitenBottom - FURITEN_H - FURITEN_GAP,
        left: m,
        right: leftBarRight,
        top: fieldTop,
    };
    const panelRight = replaying
        ? width - Math.min(feltRight, replay.rect.left) + PANEL_GAP
        : at("overlay-right");
    const stickersLeft = rightRail.right - at("menu-size");
    const stickersTop = phoneStickersTop(room, stickersLeft);
    const leave = phoneLeave(room, {
        cogLeft: stickersLeft,
        controlsTop: replaying ? replay.rect.top : stickersTop,
        leftFoot: switches.bottom,
    });
    const timer = phoneTimer(at);
    const timerLengths: [string, number][] = replaying
        ? []
        : [
              ["timer-shift", timer.right - band.right],
              ["timer-w", timer.right - timer.left],
          ];
    return {
        areas: {
            actions,
            corner: { bottom: height, left: rightRail.left, right: rightRail.right, top: m },
            field,
            furiten: {
                bottom: furitenBottom,
                left: furitenLeft,
                right: Math.min(leftBarRight, furitenLeft + FURITEN_RESERVE),
                top: furitenBottom - FURITEN_H,
            },
            switches: {
                bottom: switches.bottom,
                left: switches.left,
                right: blockRight,
                top: switches.top,
            },
        },
        lengths: [
            ...countersLengths(counters.counters, { left: counters.left, top: m }),
            ["actions-bottom", actions.bottom],
            ["actions-left", actions.left],
            ["actions-right", width - actions.right],
            ["decision-bottom", band.bottom],
            ["decision-top", band.top],
            ["field-height", Math.max(0, field.bottom - field.top)],
            ["notice-text", noticeText(tier.text, field.right - field.left)],
            ["replay-b", tier.movesH],
            ["replay-gap", tier.replayGap],
            ["replay-group-gap", REPLAY_GROUP_GAPS * tier.replayGap],
            ["overlay-right", panelRight],
            ["replay-w", replay.width],
            ...leaveLengths(leave),
            ...stickersLengths(room, { left: stickersLeft, top: stickersTop }),
            ...timerLengths,
        ],
        replay: replay.form,
        sideNameRail: {
            bottom: replaying ? replay.rect.top : furitenBottom - FURITEN_H,
            left: 0,
            right: Math.min(feltLeft, width - feltRight),
            top: m + Math.max(counters.counters.height, menuSize(at("rw"))),
        },
        switches: switches.form,
    };
}

/**
 * A phone's slots: the side strips at the table column's
 * edges, their lines from the top margin to the bars' foot, the top one between their lanes; the own row in the felt,
 * from a full hand centred on the board to the felt's air short of its right edge under both lanes, or between them
 * where they stand beside it; and the controls in the rails and bars and the decisions' band over the own row
 * (`phoneControls`).
 */
function phoneShell(room: ShellRoom): BoardShell {
    const { at } = room;
    const m = at("m");
    const ownStart = at("own-start");
    const lineEnd = at("lines-end");
    const strips = opponentStrips(room, {
        leftEnd: lineEnd,
        leftStart: m,
        lineClear: STRIP_CONTROL_CLEAR,
        ownStart,
        rightEnd: lineEnd,
        rightStart: m,
        topEnd: topHandEnd(at),
    });
    const controls = phoneControls(room);
    const own = ownRowSlot(at, { end: at("own-end"), lineEnd, start: ownStart });
    return {
        areas: { ...controls.areas, hand: own.area, ...strips.areas },
        lengths: [...controls.lengths, ...own.lengths],
        replay: controls.replay,
        sideNameRail: controls.sideNameRail,
        strips: strips.strips,
        switches: controls.switches,
    };
}

export { phoneShell };
