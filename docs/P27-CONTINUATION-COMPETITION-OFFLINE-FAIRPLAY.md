# P27 — Continuation across competition and offline systems

This workstream stays on `p27-dev`. Do not merge into `main` as part of this task.

## Implementation sequence and acceptance criteria

### 1. Offline COC shootout handoff
- Preserve the match score after regulation/extra time separately from the shootout score.
- Store the local shootout result as provisional and enqueue it with a unique operation/match identifier.
- On reconnection, submit it for authoritative validation; never let a client-supplied winner directly finalize an official fixture.
- Retry safely and deduplicate repeated submissions. Do not delete an outbox operation before server acknowledgement.
- Keep the universal goalkeeper rule: a human goalkeeper controls their own career avatar during penalties; no player switching.

### 2. Shared season calendar: league + COC
- Keep league fixtures and COC fixtures in one season timeline.
- Generate an alternating competition cadence automatically; avoid scheduling a club in overlapping fixtures or violating the configured rest interval.
- Treat postponements and offline completion as fixture state transitions, not as a second independent calendar.
- Audit the calendar after generation and after fixture rescheduling.

### 3. Human/system clubs and player availability
- Apply the same fixture, roster and eligibility rules to human clubs and system clubs.
- Human players must be checked for availability before being assigned to a lineup; unavailable humans are not silently duplicated.
- System players fill valid vacant roster slots, preserving positional balance and the player's career identity.
- Offline matches are eligible only under the existing one-human-participant rule; 2+ human participants require connectivity.

### 4. Offline career and official result synchronization
- Local play remains possible when a fixture and roster snapshot are available.
- Mark locally completed matches as provisional until the server validates the fixture, match identity, participant, score/performance payload and season state.
- Reject stale, duplicated, mismatched or already-settled operations without replacing a newer valid save.
- Preserve pending operations across connectivity loss and account switching; scope them to the correct career/account identity.

### 5. Abandonment and network-loss fairness
- Distinguish voluntary leave/forfeit from connection loss and temporary reconnect attempts.
- Use the existing reconnect grace period and system takeover; do not penalize a player merely for a transient outage.
- Apply progressive consequences only to confirmed repeated intentional abandonments, with clear match outcome and recorded reason.
- Prevent repeated reconnect/leave toggling from resetting the penalty counter.

## Validation gate
For each implementation batch: add targeted regression tests, run the complete project test suite and P27 CI/validation workflows, inspect the final branch head, and report only verified results. No APK or deployment is included unless explicitly requested.
