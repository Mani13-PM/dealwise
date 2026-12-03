## Summary

<!-- State the user-visible outcome and the problem this PR solves. -->

## Ticket

Closes #

- Stable ticket: `DW-`
- PRD requirements: 

## Scope

- Included:
- Explicitly deferred:

## Contract and data impact

- [ ] No schema, route, webhook, state-machine, Stripe payload, or money-calculation change.
- [ ] Schema or migration change is described below and approved where required.
- [ ] API, route, webhook, state-machine, Stripe payload, or money-calculation change is described below and approved where required.

<!-- Describe compatibility, data migration/backfill, idempotency behavior, and rollback for any checked item. -->

## Security and privacy review

- [ ] Buyer-facing messages and quotes require persisted exporter approval.
- [ ] External input is treated as untrusted; no supplied URL, HTML, script, or archive is executed or fetched.
- [ ] Money remains integer minor units with an explicit currency.
- [ ] New webhook handling verifies the raw-body signature and records an idempotency key before acknowledgement.
- [ ] No secret, real buyer data, raw webhook payload, or full phone number appears in this PR.

## Verification

- [ ] `pnpm typecheck`
- [ ] `pnpm lint`
- [ ] `pnpm test`
- [ ] Task-specific acceptance evidence is included below.

<!-- Paste concise command output, test names, or screenshots using fictional data. -->

## Rollout and rollback

- Rollout:
- Rollback:
- External configuration required:

## Review

- [ ] Linked issue acceptance criteria reviewed.
- [ ] Arnold development review run or intentionally skipped with a reason.
- [ ] Arnold findings, if any, were verified and triaged by a human.
