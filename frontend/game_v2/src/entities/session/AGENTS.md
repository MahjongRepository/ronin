# Session entity

One machine owns finding the handoff, joining, playing, reconnecting and the end.

- Credentials come only from the lobby's handoff in the tab's session storage or its recovery endpoint, never the URL.
- Every JOIN_GAME and RECONNECT of a handoff sends its seat claim unchanged; only a new handoff (a recovery) makes a
  new claim. A retry that made a new claim could take the seat back from a newer tab
  (`docs/architecture.md`, Seat claims).
- Other slices ask the session through the queries its `index.ts` exports, never read its status, identity or retry
  fields: lint checks only the import path, not field reads. A new need is a new query here, named for what the
  asker wants to know (`leavingHandsSeatToAi`, `canRequestResync`), not for a session status.
- A transport retry (reopen a dropped socket) and a session retry (resend the identity on the open socket) are
  distinct, each with its own backoff and budget (`RETRY_BUDGETS`, `model/policy.ts`); a drop supersedes a waiting
  session retry. The first retry after the loss of a seat goes at once, since the seat's AI plays the player's own turn a
  second after the drop. A seat held only a moment (`SETTLED_SEAT_MS`) is the exception, unless its client gave the
  socket up for its silence: a server that keeps closing the seat's sockets would be reconnected to in a loop.
- A transport retry waits at most 5 s, since a network that comes back without an `online` event is found only by
  trying; the attempts are many so the page still holds out for about four minutes of waits. A socket slow to open is told
  to the player after `CONNECT_NOTICE_MS`, before its attempt fails.
- `resumed` (the browser back online, the page back in view, the device awake) reopens a socket awaiting its retry at
  once, and one that has been opening for `STALE_ATTEMPT_MS`, maybe on a route now gone, and starts the backoff over, so
  a flapping network never spends the budget. It does so at most once per `HURRY_INTERVAL_MS`, seats won in between
  included, so it never hammers the server either. A socket already open is only probed, never dropped for it.
- Stop policy follows `docs/architecture.md` (Game client contract); `model/policy.ts` and `forgetsHandoff`
  (`model/transition.ts`) are its code, and their docstrings say which server answers admit, refuse or resend.
