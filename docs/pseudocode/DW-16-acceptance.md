# DW-16: acceptance run and submission

Step 16 · branch `test/dw-16-acceptance`.

**Goal.** Prove the three journeys work on the public URL, finish the README
and write-up, check for secrets, record the video and submit.

## Steps

```
1. Automated, local (PGlite, Stripe and WhatsApp mocked, scripted AI):
     pnpm typecheck && pnpm lint && pnpm test && pnpm build
     Playwright: journey 1 (new buyer pays), journey 2 (bulk quote approved and paid
     through a mocked link), journey 3 (signed-in repeat buyer gets a quote, not a discount)
2. AC-01 … AC-15 from the PRD: one row each in TEST-PLAN.md with the test that proves it,
   or "manual" with the date checked.
3. On the public URL, real sandbox:
     journey 1 with card 4242…; journey 1 with 4000 0027 6000 3184 (authentication);
     a declined card 4000 0000 0000 0002 → order stays payable;
     journey 2 with the real Payment Link; journey 3 on WhatsApp from a verified phone;
     Billing: start the plan, advance the clock, see the invoice.
4. Data check script: every email ends in .example; every phone is in the reserved
   ranges; no real brand names in product text.
5. Secrets scan: git log -p for sk_, whsec_, EAA (Meta tokens), long base64;
   .next/static for sk_; .env not tracked.
6. README: replace the URL placeholder; status table to Done; the scripted-mode and
   mock-mode notes; passwords only in the submission notes.
7. Video: the three journeys plus the Billing page, under the length the rules allow.
8. Submit: URL, repository (public or shared as the rules say), video, write-up.
```

## Done when

All automated checks are green, every AC row has evidence, the public demo
completes journeys 1 and 2 with test cards, and the submission form is sent.
