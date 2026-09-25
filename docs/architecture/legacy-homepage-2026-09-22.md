# Preserved homepage: DesignPlay

Date: 22 September 2026  
Replacement base: `f2cf217bc197b0c3f5dacad1c3f9895928bafdde`  
Replacement branch: `ola/homepage-rent-rewards-events`

## Status

The former public homepage implementation is preserved in
`src/components/marketing/designs/DesignPlay.tsx` and its existing supporting
components and scoped styles. It is no longer imported by `src/app/page.tsx`,
and no public legacy route was added. This keeps the previous work recoverable
without exposing a second marketing position to visitors or search engines.

The public root now renders
`src/components/marketing/rewards-home/RewardsEventsHomepage.tsx`. The existing
`/rent-rewards` journey remains available, and the authenticated Events journey
remains under `/app/events`.

## Rollback

To restore the previous homepage in a reviewed change:

1. Change `src/app/page.tsx` to import and render `DesignPlay` again.
2. Restore the former root metadata and Open Graph positioning from the base
   commit above.
3. Keep the new implementation in place until the rollback is verified; do not
   delete either component as part of an emergency route swap.

No backend, database, Rewards ledger, identity, payment or deployment setting
is changed by the homepage replacement.
