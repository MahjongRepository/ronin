# Session entity

One machine owns finding the handoff, joining, playing, reconnecting and the end.

- Credentials come only from the lobby's handoff in the tab's session storage or its recovery endpoint, never the URL.
- Every JOIN_GAME and RECONNECT of a handoff sends its seat claim unchanged; only a new handoff (a recovery) makes a
  new claim. A retry that made a new claim could take the seat back from a newer tab
  (`docs/architecture.md`, Seat claims).
- Other slices ask the session through the queries its `index.ts` exports, never read its status, identity or retry
  fields: lint checks only the import path, not field reads. A new need is a new query here, named for what the
  asker wants to know (`leavingHandsSeatToAi`, `canRequestResync`), not for a session status.
- Retry timing (`RETRY_BUDGETS`, `SETTLED_SEAT_MS`, `HURRY_INTERVAL_MS`, `STALE_ATTEMPT_MS`; the reasons are their
  docstrings in `model/policy.ts`) balances two limits: win the seat back before its AI plays the player's own turn, a
  second after the drop, and never reconnect in a loop to a server that keeps closing the seat's sockets or on a flapping
  network. A socket already open is only probed when the browser returns, never dropped for it.
- Stop policy follows `docs/architecture.md` (Game client contract); `model/policy.ts` and `forgetsHandoff`
  (`model/transition.ts`) are its code, and their docstrings say which server answers admit, refuse or resend.
