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
  session retry.
- Stop policy follows `docs/architecture.md` (Game client contract); `model/policy.ts` and `forgetsHandoff`
  (`model/transition.ts`) are its code, and their docstrings say which server answers admit, refuse or resend.
