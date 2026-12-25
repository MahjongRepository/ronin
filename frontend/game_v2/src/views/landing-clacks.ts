import { CHARACTER_IDS, type CharacterName, characterName } from "@ronin/shared/characters";

import {
    type GameSound,
    type PreviewOutcome,
    type SoundCue,
    type VoiceKind,
} from "@/entities/client";
import {
    type CallGather,
    KAN_SETTLE_MS,
    NORTH_SETTLE_MOST_MS,
    discardLanding,
    drawTickWait,
    landingWait,
} from "@/entities/table";
import { type CancelTimer, type Clock } from "@/shared/clock";

/** Tile sounds due closer together than this sound as one: a burst of moves handled at once clacks once, not stacked. */
export const TILE_SOUND_MERGE_MS = 80;

const TILE_CUES: ReadonlySet<SoundCue> = new Set(["discard", "draw"]);
/** How long each character's yakuman announcement waits after its winning voice. */
const YAKUMAN_VOICE_DELAY_MS: Readonly<Record<CharacterName, number>> = {
    hiroshi: 520,
    yuki: 440,
};
const YAKUMAN_DELAY_MS: ReadonlyMap<SoundCue, number> = new Map(
    CHARACTER_IDS.map((id) => {
        const name = characterName(id);
        return [`${name}.yakuman`, YAKUMAN_VOICE_DELAY_MS[name]] as const;
    }),
);

function near(at: number, other: number): boolean {
    return Math.abs(at - other) < TILE_SOUND_MERGE_MS;
}

/** Cues that sound together, led by the first. */
type SoundCues = readonly [SoundCue, ...SoundCue[]];

interface PendingCues {
    readonly cancel: CancelTimer;
    readonly dueAt: number;
    readonly lead: SoundCue;
    readonly cues: Set<SoundCue>;
}

export type DiscardLanding =
    | { readonly kind: "motionless" }
    | { readonly kind: "flight" }
    | { readonly kind: "adopted"; readonly sentAt: number }
    | { readonly kind: "replaced" };

export function discardLandingOf(
    motion: boolean,
    outcome: PreviewOutcome = "none",
    sentAt: number | null = null,
): DiscardLanding {
    if (!motion) {
        return { kind: "motionless" };
    }
    if (outcome === "replaced") {
        return { kind: "replaced" };
    }
    return outcome === "adopted" && sentAt !== null
        ? { kind: "adopted", sentAt }
        : { kind: "flight" };
}

function clackAnchor(landing: DiscardLanding, now: number): number | null {
    if (landing.kind === "adopted") {
        return discardLanding(landing.sentAt);
    }
    if (landing.kind === "replaced") {
        return null;
    }
    return landing.kind === "flight" ? discardLanding(now) : now;
}

function calls(cues: readonly SoundCue[], voice: VoiceKind): boolean {
    return cues.some((cue) => cue.endsWith(`.${voice}`));
}

export class LandingClacks {
    private readonly clock: Clock;
    private readonly sound: GameSound;
    private pending: readonly PendingCues[] = [];
    private clackAt: number | null = null;
    private callSettledAt: number | null = null;
    private callLandsAt: number | null = null;
    private readonly heardAt = new Map<SoundCue, number>();

    constructor(clock: Clock, sound: GameSound) {
        this.clock = clock;
        this.sound = sound;
    }

    /**
     * Play a step's cues, its draw's tick as its tile shows: the draw hold after the latest landing. A decision the
     * step's own draw opens chimes with that tick while the board holds the tile; any other waits for a landing clack,
     * or for a kan's tile to land.
     */
    play(cues: readonly SoundCue[], landing: DiscardLanding): void {
        const setsNorthAside = calls(cues, "kita");
        if (landing.kind !== "motionless" && (setsNorthAside || calls(cues, "kan"))) {
            this.callSettledAt =
                this.clock.now() + (setsNorthAside ? NORTH_SETTLE_MOST_MS : KAN_SETTLE_MS);
            this.callLandsAt = this.callSettledAt;
            this.withdraw("draw");
        }
        const draws = cues.includes("draw");
        const chimesWithDraw = landing.kind !== "motionless" && draws && cues.includes("decision");
        const tickCues: SoundCues = chimesWithDraw ? ["draw", "decision"] : ["draw"];
        for (const cue of chimesWithDraw ? cues.filter((other) => other !== "decision") : cues) {
            const delay = YAKUMAN_DELAY_MS.get(cue);
            const landingClack = this.pending.findLast((pending) => pending.lead === "discard");
            if (delay !== undefined) {
                this.playAfter(delay, [cue]);
            } else if (cue === "discard" && setsNorthAside) {
                this.clackNorth(landing);
            } else if (cue === "discard") {
                this.clack(landing);
            } else if (cue === "draw") {
                this.drawAfterClack(tickCues);
            } else if (cue === "decision" && !draws && landingClack !== undefined) {
                landingClack.cues.add(cue);
            } else if (cue === "decision" && !draws) {
                this.chimeAsCallLands();
            } else {
                this.sound.play(cue);
            }
        }
    }

    followGather({ clacks, landsIn, settlesIn }: CallGather): void {
        if (this.callSettledAt === null) {
            return;
        }
        const now = this.clock.now();
        this.callSettledAt = now + settlesIn;
        this.callLandsAt = now + landsIn;
        const clack = clacks ? this.withdraw("discard") : null;
        if (clack !== null) {
            this.playLater(landsIn, now + landsIn, clack);
        }
        if (this.withdraw("decision") !== null) {
            this.chimeAsCallLands();
        }
        const tick = this.withdraw("draw");
        if (tick !== null) {
            this.drawAfterClack(tick);
        }
    }

    private withdraw(lead: SoundCue): SoundCues | null {
        const withdrawn = this.pending.findLast((pending) => pending.lead === lead);
        if (withdrawn === undefined) {
            return null;
        }
        withdrawn.cancel();
        this.pending = this.pending.filter((pending) => pending !== withdrawn);
        return [lead, ...[...withdrawn.cues].filter((cue) => cue !== lead)];
    }

    playVolumeSample(): void {
        this.hear(new Set(["discard"]));
    }

    cancelDecision(): void {
        this.withdraw("decision");
        for (const pending of this.pending) {
            pending.cues.delete("decision");
        }
    }

    /** A replay's step on: the clacks still landing sound now, and a tick still waiting from before the step is dropped. */
    landNow(): void {
        const landings = this.pending.filter((pending) => pending.lead === "discard");
        const clackAt = this.clackAt === null ? null : Math.min(this.clackAt, this.clock.now());
        this.cancel();
        this.clackAt = clackAt;
        const cues = new Set<SoundCue>();
        for (const landing of landings) {
            for (const cue of landing.cues) {
                cues.add(cue);
            }
        }
        this.hear(cues);
    }

    cancel(): void {
        for (const pending of this.pending) {
            pending.cancel();
        }
        this.pending = [];
        this.clackAt = null;
        this.callSettledAt = null;
        this.callLandsAt = null;
    }

    private clack(landing: DiscardLanding): void {
        const now = this.clock.now();
        this.clackAt = clackAnchor(landing, now);
        if (this.callSettledAt !== null) {
            this.withdraw("draw");
            this.callSettledAt = null;
            this.callLandsAt = null;
        }
        this.playAfter(landingWait(this.clackAt ?? now, now), ["discard"]);
    }

    private clackNorth(landing: DiscardLanding): void {
        const now = this.clock.now();
        this.playAfter(landingWait(clackAnchor(landing, now) ?? now, now), ["discard"]);
    }

    private chimeAsCallLands(): void {
        const now = this.clock.now();
        this.playAfter(landingWait(this.callLandsAt ?? now, now), ["decision"]);
    }

    private drawAfterClack(cues: SoundCues): void {
        const now = this.clock.now();
        const settles = landingWait(this.callSettledAt ?? now, now);
        this.playAfter(Math.max(drawTickWait(this.clackAt, now), settles), cues);
    }

    /** Sound the cues together after the wait, led by the first: one due near a pending one of the same lead joins it. */
    private playAfter(waitMs: number, [lead, ...rest]: SoundCues): void {
        const dueAt = this.clock.now() + Math.max(0, waitMs);
        const merged = this.pending.find(
            (pending) => pending.lead === lead && near(pending.dueAt, dueAt),
        );
        if (merged !== undefined) {
            for (const cue of rest) {
                merged.cues.add(cue);
            }
        } else if (waitMs > 0) {
            this.playLater(waitMs, dueAt, [lead, ...rest]);
        } else {
            this.hear(new Set([lead, ...rest]));
        }
    }

    private hear(cues: ReadonlySet<SoundCue>): void {
        const now = this.clock.now();
        for (const cue of cues) {
            if (this.claimSound(cue, now)) {
                this.sound.play(cue);
            }
        }
    }

    /** Claim the cue's turn to sound at `now`; refused to a tile sound already heard within the merge window. */
    private claimSound(cue: SoundCue, now: number): boolean {
        if (!TILE_CUES.has(cue)) {
            return true;
        }
        const heardAt = this.heardAt.get(cue);
        if (heardAt !== undefined && near(heardAt, now)) {
            return false;
        }
        this.heardAt.set(cue, now);
        return true;
    }

    private playLater(delayMs: number, dueAt: number, sounded: SoundCues): void {
        const cues = new Set<SoundCue>(sounded);
        const pending: PendingCues = {
            cancel: this.clock.setTimer(delayMs, () => {
                this.pending = this.pending.filter((other) => other !== pending);
                this.hear(cues);
            }),
            cues,
            dueAt,
            lead: sounded[0],
        };
        this.pending = [...this.pending, pending];
    }
}
