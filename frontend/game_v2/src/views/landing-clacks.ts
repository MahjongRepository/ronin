import { type GameSound, type SoundCue } from "@/entities/client";
import { DRAW_HOLD_MS, discardLanding, drawTickWait, landingWait } from "@/entities/table";
import { type CancelTimer, type Clock } from "@/shared/clock";

interface PendingCues {
    readonly cancel: CancelTimer;
    readonly lead: SoundCue;
    readonly cues: Set<SoundCue>;
}

export class LandingClacks {
    private readonly clock: Clock;
    private readonly sound: GameSound;
    private pending: readonly PendingCues[] = [];
    private clackAt: number | null = null;

    constructor(clock: Clock, sound: GameSound) {
        this.clock = clock;
        this.sound = sound;
    }

    /** Play a step's cues, its draw's tick as its tile shows: the draw hold after the latest clack. */
    play(cues: readonly SoundCue[], clackAtLanding: boolean): void {
        for (const cue of cues) {
            const landing = this.pending.findLast((pending) => pending.lead === "discard");
            if (cue === "discard") {
                this.clack(clackAtLanding);
            } else if (cue === "draw") {
                this.drawAfterClack();
            } else if (cue === "decision" && landing !== undefined) {
                landing.cues.add(cue);
            } else {
                this.sound.play(cue);
            }
        }
    }

    cancelDecision(): void {
        for (const pending of this.pending) {
            pending.cues.delete("decision");
        }
    }

    landNow(): void {
        const landings = this.pending.filter((pending) => pending.lead === "discard");
        if (landings.length === 0) {
            return;
        }
        const waiting = this.pending.filter((pending) => pending.lead !== "discard");
        this.cancel();
        this.clackAt = this.clock.now();
        for (const landing of landings) {
            landing.cues.forEach(this.sound.play);
        }
        for (const pending of waiting) {
            pending.cues.forEach((cue) => this.playLater(DRAW_HOLD_MS, cue));
        }
    }

    cancel(): void {
        for (const pending of this.pending) {
            pending.cancel();
        }
        this.pending = [];
        this.clackAt = null;
    }

    private clack(atLanding: boolean): void {
        const now = this.clock.now();
        this.clackAt = atLanding ? discardLanding(now) : now;
        this.playAfter(landingWait(this.clackAt, now), "discard");
    }

    private drawAfterClack(): void {
        this.playAfter(drawTickWait(this.clackAt, this.clock.now()), "draw");
    }

    private playAfter(waitMs: number, cue: SoundCue): void {
        if (waitMs > 0) {
            this.playLater(waitMs, cue);
        } else {
            this.sound.play(cue);
        }
    }

    private playLater(delayMs: number, cue: SoundCue): void {
        const cues = new Set([cue]);
        const pending: PendingCues = {
            cancel: this.clock.setTimer(delayMs, () => {
                this.pending = this.pending.filter((other) => other !== pending);
                cues.forEach(this.sound.play);
            }),
            cues,
            lead: cue,
        };
        this.pending = [...this.pending, pending];
    }
}
