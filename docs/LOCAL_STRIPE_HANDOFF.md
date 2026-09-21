# Running Events checkout locally, with Stripe test mode

This is the whole setup for taking a real booking on your own Mac and paying for
it with a Stripe **test** card. It assumes no prior knowledge of this stack.

**Nothing here touches production.** No deployment, no hosted infrastructure, no
live keys, no real money. Test mode only — Stripe rejects a test key against
live data and a `sk_live_` key is refused by the booking service outright.

**You will never paste a secret into a chat, an issue or a commit.** Keys go
into files that are already gitignored, or into your shell. §7 is precise about
which file, and there is a check at the end of it.

---

## 0. What you are about to run

> **These steps run on YOUR machine.** A Claude Code session in the cloud cannot
> do them for you: it is not your Mac, it has no Stripe CLI, its egress policy
> refuses `CONNECT` to `api.stripe.com` and `js.stripe.com` with **403**, and
> there is nowhere for you to type a key into it that would not be a chat
> message. The runbook below was rehearsed end to end in that environment —
> database, both migration chains, all four processes, hydration, and a
> **simulated** checkout that really moved points in the Rewards ledger — so the
> mechanics are known to work. Everything involving Stripe itself is yours.



Four processes, each doing one job:

| Process | Port | What it is |
| --- | --- | --- |
| **PostgreSQL** | 55433 | A disposable database cluster, created by these scripts, deleted by these scripts |
| **Rewards** | 8200 | The points ledger, from `accqui-mobile`. The authority for what a member can spend |
| **Events** | 8100 | The booking service: events, inventory, orders, payments, the outbox |
| **Worker** | — | Drains the outbox. No port; it just works the queue |
| **Website** | 3000 | TalentOS. The screens a customer sees |

Plus **`stripe listen`**, a Stripe-provided command that forwards test webhooks
from Stripe to your machine. Without it Stripe cannot reach you, because your
laptop has no public address.

The shape of a booking: the website asks Events to reserve seats; Events commits
that reservation and then holds points through Rewards; Stripe takes the money
and tells Events **server to server**; Events settles the order. The browser
returning to a success page is never what makes an order paid.

---

## 1. Exact branches and commits

Everything below is on branches. Nothing is merged, and nothing here asks you to
merge anything.

| Repository | Branch | Commit | What it carries |
| --- | --- | --- | --- |
| `nojendraola/accqui-talentos` | `claude/events-ticketing-v1-stripe` | `70b6800` at the time of writing | Events service, payments, worker, website, this document ([PR #39](https://github.com/nojendraola/accqui-talentos/pull/39)) |
| `nojendraola/accqui-mobile` | `claude/events-points-operations` | `421e7f505f98` | Rewards points operations, migration 015 ([PR #7](https://github.com/nojendraola/accqui-mobile/pull/7)) |

Two further branches are context, not things you need to run:
`claude/events-ticketing-v1-rewards-client` (`23733aa9e57e`) is PR #39's base,
and `claude/events-points-contract` (`509f73aead37`) is the contract document.

The talentos branch is stacked on the rewards-client branch, so checking out
`claude/events-ticketing-v1-stripe` gives you everything.

**Take the branch, not the commit.** A document that cites its own commit is
always one commit behind; the commits above are what existed when this was
written, so you can tell whether you are looking at something newer. After
checking out, `git log -1` tells you what you actually have.

---

## 2. Tools you need

| Tool | Version | Check with | If missing |
| --- | --- | --- | --- |
| Node.js | 22.x | `node --version` | `brew install node@22`, or nvm |
| npm | 10.x | `npm --version` | comes with Node |
| PostgreSQL client + server | 16 or 17 (**15+ required**) | `/opt/homebrew/opt/postgresql@16/bin/postgres --version` | `brew install postgresql@16` |
| git | any recent | `git --version` | Xcode command line tools |
| Stripe CLI | any recent | `stripe --version` | `brew install stripe/stripe-cli/stripe`, or Stripe's signed release archive (§12) |

**You do not need to start PostgreSQL as a service.** The setup script runs its
own cluster on port 55433, in its own directory, and leaves any PostgreSQL you
already have completely alone.

Node 22 matters: the Rewards backend declares `>=22 <23`, and the Events service
runs TypeScript through Node's own type stripping, which needs 22.

---

## 3. Getting the code without disturbing what you have

`git worktree` checks a branch out into a **separate directory** while leaving
your current checkout exactly as it is — same clone, same history, different
folder. Your existing work, uncommitted changes included, is untouched.

```bash
# In your existing accqui-talentos clone:
git fetch origin claude/events-ticketing-v1-stripe
git worktree add ../accqui-events-stripe claude/events-ticketing-v1-stripe

# In your existing accqui-mobile clone:
git fetch origin claude/events-points-operations
git worktree add ../accqui-mobile-points claude/events-points-operations
```

If you do not have these clones yet, clone them first — `git clone` then the
same two commands.

Check nothing moved:

```bash
git worktree list     # lists every checkout, including the one you were on
git status            # your original working directory, unchanged
```

To remove a worktree later: `git worktree remove ../accqui-events-stripe`. That
deletes only that directory.

From here on, **`cd ../accqui-events-stripe`** — every path below is relative to
it. Then:

```bash
npm install                                   # the website
cd services/events-ticketing && npm install && cd ../..
cd ../accqui-mobile-points/backend && npm install && cd -
```

---

## 4. Which file does each process read?

This trips people up, so it is worth being blunt about. **The four processes do
not share configuration.**

| Process | Reads an env file? | Which |
| --- | --- | --- |
| Website (`next dev`) | **Yes, automatically** | `.env.local` at the repository root (also `.env`, `.env.development`) |
| Events booking service | **No** | `process.env` only. No dotenv. It has never read `.env.local` and does not |
| Recovery worker | **No** | `process.env` only |
| Rewards dev harness | **No** | `process.env` only |

So a variable in `.env.local` reaches the website and **nothing else**. The
other three get their configuration from the shell you start them in. That is
why each has its own template and each start command begins by sourcing one.

Templates, placeholders only, safe to read and safe to commit:

```
local/env/events.env.example           -> copy to local/env/events.env
local/env/worker.env.example           -> copy to local/env/worker.env
local/env/rewards.env.example          -> copy to local/env/rewards.env
local/env/website.env.local.example    -> copy to .env.local  (repository root)
```

`local/env/*.env` and `.env.local` are both gitignored. The `.example` files are
not, and contain no real values.

---

## 5. Setup, step by step

Each step is one command. Run them in order.

### 1. Start the disposable database

```bash
local/bin/01-postgres-up.sh
```

Creates a cluster in `~/.accqui-local`, starts it on port 55433, creates
`events_ticketing_dev` and `accqui_rewards_dev`, and prints the two
`DATABASE_URL` values you need next.

### 2. Fill in the environment files

```bash
cp local/env/events.env.example  local/env/events.env
cp local/env/worker.env.example  local/env/worker.env
cp local/env/rewards.env.example local/env/rewards.env
cp local/env/website.env.local.example .env.local
```

Open each and replace the `REPLACE_WITH_...` placeholders. For this first pass:

* both `DATABASE_URL`s — paste what step 1 printed;
* `EVENTS_DEV_STAFF_TOKEN` — invent any string of 24+ characters. It is a local
  development password, not a credential from anywhere real;
* leave the Stripe lines commented out for now. §7 turns them on.

### 3. Apply both migration chains

```bash
export ACCQUI_MOBILE_DIR=~/path/to/accqui-mobile-points
local/bin/02-migrate.sh
```

Runs each repository's own complete runner, from the first migration file:
6 for Events, 15 plus the grant contract for Rewards. Safe to re-run — it
reports what it skipped.

### 4. Start Rewards *(terminal 1)*

```bash
cd ~/path/to/accqui-mobile-points
set -a; . ~/path/to/accqui-events-stripe/local/env/rewards.env; set +a
node backend/dev/events-points-dev-server.ts
```

Node 22.18+ strips the TypeScript types by itself. On an older Node 22, add
`--experimental-strip-types`.

It prints one JSON line containing **`localMemberToken`**. Copy that value into
`EVENTS_REWARDS_MEMBER_TOKEN` in `local/env/events.env`, and switch that file
from the in-memory stand-in (option a) to the real service (option b).

That token is generated by this process, signed with a keypair it made at boot,
and expires in 12 hours. It is not a credential from any real system — but it
still belongs only in your gitignored env file, never in a commit or a message.

*Skipping this?* Leave option (a) on and points move in the Events service's
memory instead. Everything else works; you just are not exercising the real
ledger.

### 5. Start Events *(terminal 2)*

```bash
cd ~/path/to/accqui-events-stripe
set -a; . local/env/events.env; set +a
cd services/events-ticketing && npm start
```

The first line it prints names every seam it resolved — `rewards`,
`payments`, `webhookVerification`. Read it. It is how you tell a simulated
setup from a real one.

### 6. Start the worker *(terminal 3)*

```bash
cd ~/path/to/accqui-events-stripe
set -a; . local/env/events.env; . local/env/worker.env; set +a
cd services/events-ticketing && npm run worker
```

Source **both** files, in that order: the worker performs the same operations as
the service and must resolve the same seams, or the two will disagree about what
is held for an order.

### 7. Start the website *(terminal 4)*

```bash
cd ~/path/to/accqui-events-stripe
npm run dev
```

It reads `.env.local` by itself. No sourcing.

### 8. Create an event

```bash
cd ~/path/to/accqui-events-stripe
set -a; . local/env/events.env; set +a
local/bin/03-seed.sh
```

Prints a URL. Open it.

### 9. Check the keys before starting anything that uses them

```bash
local/bin/05-check-keys.sh
```

Skip this on a first pass with the simulator — it will simply tell you nothing
Stripe-shaped is configured yet, which is correct. Run it after §7.

### 10. Check the browser is actually running the app

Open <http://localhost:3000/hydration-probe> and press the button.

**MOUNTED, and a number that goes up** — good, continue.
**Anything else** — stop and read §9. Nothing on any page will respond until
that is fixed, and the pages will still *look* fine.

### 11. Check everything at once, whenever you want

```bash
local/bin/09-status.sh
```

---

## 6. Use `localhost`, not `127.0.0.1`

Next 16 blocks cross-origin access to dev resources. Reaching the dev server at
`127.0.0.1:3000` when it thinks it is `localhost:3000` counts as cross-origin,
and the failure is invisible: pages render and nothing is interactive.

`next.config.ts` now lists both spellings in `allowedDevOrigins`, so either
works in this repository. Other tooling may not be configured the same way, so
`localhost` is the habit worth having. §9 has the full story.

---

## 7. Stripe test credentials, entered safely

### What you need

Three values, all from the Stripe Dashboard in **test mode** (there is a
Test/Live switch at the top — check it every time):

| Value | Where | Secret? | Which process |
| --- | --- | --- | --- |
| `sk_test_…` | Developers → API keys → *Secret key* | **Yes** | Events service |
| `pk_test_…` | same page, *Publishable key* | No, designed to be public | Website |
| `whsec_…` | printed by `stripe listen` | **Yes** | Events service |

### Getting them onto your machine without pasting them anywhere shared

```bash
stripe login
```

This opens a browser and you approve there. **No key is typed or pasted.**

Then, in `local/env/events.env`:

* comment out `EVENTS_DEV_PAYMENTS=true` and
  `EVENTS_DEV_PAYMENTS_WEBHOOK_SECRET`;
* uncomment `STRIPE_SECRET_KEY` and paste your `sk_test_…` value;
* leave `STRIPE_WEBHOOK_SECRET` until the next step.

In `.env.local`:

* uncomment `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` and paste your `pk_test_…`.

**The secret key must never go in `.env.local`.** Anything named `NEXT_PUBLIC_`
is compiled into the page and shipped to every visitor. That is correct for a
publishable key and catastrophic for a secret one.

### Forwarding webhooks

*(terminal 5)*

```bash
stripe listen --forward-to http://127.0.0.1:8100/v1/payments/webhook
```

It prints `Your webhook signing secret is whsec_…`. Put that in
`STRIPE_WEBHOOK_SECRET` in `local/env/events.env` and **restart the Events
service and the worker** — neither re-reads its environment while running.

Leave `stripe listen` running the whole time. When it stops, webhooks stop, and
orders stay at PENDING_PAYMENT.

### Check them without looking at them

```bash
local/bin/05-check-keys.sh
```

**It never prints a key, or any fragment of one.** A script that helpfully
echoed the last four characters would put those four characters in your
terminal history, your scrollback, and any screenshot of either. It reports a
verdict and nothing else, and it checks five things:

| Check | Why |
| --- | --- |
| each value is present in the file that process actually reads | the four processes do not share configuration (§4) |
| each is **test** mode, by prefix | `sk_test_`, `pk_test_`, `whsec_` |
| **no live key anywhere** | hard failure, non-zero exit |
| no secret key in `.env.local` | anything there is compiled into the page and served to every visitor |
| nothing key-shaped is staged for commit | the last chance to catch it |

Exit code 0 means safe to start the services; anything else, read the output.

If a key ever does reach a commit or a chat: roll it in the Stripe Dashboard
immediately. Rolling is free and takes seconds.

**Never use a live key.** The service refuses `sk_live_` unless explicitly
overridden, and so does this script. Do not override either.

---

## 8. The Stripe test scenarios to run

These are the ones that matter, and none of them has been run against Stripe
yet — no key exists in the environment this branch was built in, and `CONNECT`
to `api.stripe.com` is refused there. Everything below is for you, on your Mac.

Watch three things during each: the browser, the `stripe listen` window, and the
Events service log.

| # | Scenario | Card / how | What should happen |
| --- | --- | --- | --- |
| 1 | Successful payment | `4242 4242 4242 4242`, any future expiry, any CVC | Order reaches PAID, `fulfilment_status` PENDING, screen says "Payment received. Your tickets are not issued yet." |
| 2 | Decline, then retry | `4000 0000 0000 0002`, then `4242…` | The decline **keeps the seat and the points**. The retry succeeds on the same order |
| 3 | Authentication required (3-D Secure) | `4000 0025 0000 3155` | A challenge appears; completing it settles the order; abandoning it leaves the seat held and nothing charged |
| 4 | Browser closed before the success page | Pay, then close the tab immediately | The order still reaches PAID — the webhook settled it. Reopen the confirmation URL and it says so |
| 5 | Duplicate webhook | `stripe events resend <evt_id>` | Second delivery is a no-op. One ticket committed, not two |
| 6 | Delayed / out-of-order delivery | Stop `stripe listen`, pay, restart it | Events arrive late and still settle correctly; a late `processing` never overwrites a `succeeded` |
| 7 | Rewards outage after a successful payment | Stop the Rewards process, pay, restart it | The webhook is accepted, settlement is **queued**, and the worker completes it when Rewards returns. Nothing is released |
| 8 | Cancellation / late success race | Start a payment, cancel it in the Dashboard, then pay | The order is never left both cancelled and paid; committed truth wins |
| 9 | Amount or currency mismatch | `stripe trigger payment_intent.succeeded` (an intent we have no record of) | Recorded for review, never guessed at. No order is settled |

Full list of Stripe's test cards: <https://docs.stripe.com/testing>

**Record which of these you actually ran.** "Tested against Stripe" and "tested
against the simulator" are different claims, and §8 of
[Events payments](architecture/events-payments.md) keeps them apart on purpose.

### Watching what happened

```bash
local/bin/09-status.sh
```

Or directly:

```bash
psql -h 127.0.0.1 -p 55433 -d events_ticketing_dev \
  -c "select id, status, fulfilment_status, points_hold_status from ticketing.orders order by created_at desc limit 5"
```

Note the `-h` and `-p`: this cluster has unix sockets turned off, so `psql` with
no host will not find it.

### Tickets: development issuance, off unless you switch it on

Without the ticket switches, a paid order stays at **paid / awaiting issuance**,
and its `ISSUE_TICKETS` item waits in the queue. That is correct for an instance
with no issuer. To issue **test** tickets, see §13.

---

## 9. When nothing on the page responds

The symptom is unmistakable once you have seen it: every page renders, and
nothing works. Buttons do nothing, the quantity control will not change,
client-only things like the cookie banner never appear.

**Check the probe first**: <http://localhost:3000/hydration-probe>.

If it says `not-mounted`, look in the **dev server's own output** for a line
beginning `Blocked cross-origin request to Next.js dev resource`. That is the
cause. Next 16 blocks cross-origin access to dev resources, and reaching the
server at a different host spelling than it uses for itself is cross-origin.

Fixes, in order of preference: browse to `localhost`; or add your host to
`allowedDevOrigins` in `next.config.ts` and restart.

**A failing HMR WebSocket in the browser console is a consequence, not the
cause.** This was chased down the wrong path once already. The evidence that
settled it: a stock two-file Next app failed the same way, its production build
did not, both Turbopack and webpack failed, stubbing `window.WebSocket` to
succeed changed nothing, and a raw WebSocket from Node to the same dev server
got `HTTP/1.1 101 Switching Protocols`. The server was fine throughout.

### Other things that go wrong

| Symptom | Cause |
| --- | --- |
| Events pages 404 | `EVENTS_SURFACE_ENABLED=true` missing from `.env.local`. `EVENTS_PREVIEW_ENABLED` alone no longer opens the routes — it only permits sample data |
| Events pages show sample data and say so | `EVENTS_API_BASE_URL` missing from `.env.local` |
| `Another next dev server is already running` | Next 16 allows one per directory. Stop the first |
| Service exits with `DATABASE_URL is required` | You did not `set -a; . local/env/events.env; set +a` in *that* terminal |
| `EVENTS_DEV_STAFF_TOKEN must be at least 24 characters` | Placeholder not replaced |
| Payment page says payment could not be started | No payment provider configured — neither `EVENTS_DEV_PAYMENTS=true` nor `STRIPE_SECRET_KEY` |
| Orders stick at PENDING_PAYMENT | `stripe listen` is not running, or `STRIPE_WEBHOOK_SECRET` does not match what it printed |
| Orders stick at RESERVED with `points_hold_status=PENDING` | Rewards is unreachable. The worker keeps trying; this is the system working |
| `role "..." does not exist` | You are running as a different user than the one who created the cluster |
| `npx tsc --noEmit` errors in `.next/dev/types/validator.ts` | The dev server is running and rewriting that generated file mid-typecheck. Stop it, `rm -rf .next`, run again |

---

## 10. Stopping and cleaning up

```bash
local/bin/99-stop.sh              # stop the processes, keep the data
local/bin/99-stop.sh --destroy    # also delete the cluster and everything in it
```

`--destroy` is irreversible and meant to be: it is invented test data, and a
local database you are afraid to delete has stopped being a test database.

Neither touches your own PostgreSQL, your worktrees, or `stripe listen` (Ctrl-C
that in its own window).

---

## 11. What is honest to claim afterwards

Once you have run §8 against Stripe test mode, these become true and can be
said:

* the request shapes this code constructs are accepted by Stripe;
* the Payment Element renders and takes a card;
* declines, 3-D Secure and duplicate deliveries behave as designed.

These stay **untrue** and must not be claimed:

* anything about live payments — none has been taken and none is authorised;
* anything about hosted identity — the local Rewards harness signs tokens with a
  key it generates itself. The *verifier* is production code; the *key* is not;
* anything about production tickets. Tickets issued here are TEST tickets under a
  development key that production verifiers are built to refuse. Scanning,
  admission and refunds do not exist;
* anything about deployment — nothing here is deployed.

The tested-versus-simulated table in
[Events payments §8](architecture/events-payments.md) is the place to record
what you ran. Keep the two columns apart.

---

## 12. Run on a Mac, 16 September 2026: what was measured

This runbook was run on a real Mac (Apple Silicon, macOS 26.6.2), not in the
cloud sandbox. These findings changed the scripts or this document.

| Finding | What happened | What changed |
| --- | --- | --- |
| PostgreSQL 14 on PATH | `01-postgres-up.sh` used it; Events 001–006 applied; Rewards failed at `012_member_personal_data_erasure.sql` (`NULLS NOT DISTINCT` needs 15+) | The script now prefers versioned 17/16 installs over PATH and refuses a major version below 15 |
| Homebrew PostgreSQL 16 failed to start | `FATAL: postmaster became multithreaded during startup` | The script sets `LC_ALL=en_US.UTF-8` for itself on macOS when no locale is set |
| Node | Machine default was Node 24; Rewards declares `>=22 <23` | `nvm install 22` alongside it; run every process under 22 |
| `brew install stripe/stripe-cli/stripe` | Refused: "Your Xcode is too outdated" | Installed Stripe's own release archive `stripe_<version>_mac-os_arm64.tar.gz` from github.com/stripe/stripe-cli, verified against the published `stripe-mac-checksums.txt` |
| `99-stop.sh` | Stopped any `next dev`/`node src/index.js` holding the ports, whichever project started it | It now stops only processes whose working directory is inside this checkout or `ACCQUI_MOBILE_DIR`, and names what it left alone |
| Banner and checkout copy | They still said points were held by the "development adapter" after switching to the real Rewards service | Copy now follows the `source` the booking service reports |
| Confirmation page amounts | A paid order that applied 800 points showed "470 points, £21.65" once redemption lowered the balance to 470 (it charged £20.00). The page re-quoted the order against the member's *current* balance and the event's *current* price | A real order is now drawn from its frozen `pointsApplied`, `regularPence` and `minimumPence` |
| Rewards member token | Printed by the harness; it expires after 12 hours | Restarting Rewards issues a new token; copy it into `events.env` again and restart Events and the worker |

### Verified on that Mac, with SIMULATED payments

Real: PostgreSQL 16 (both complete chains: Events 6, Rewards 15 plus grants),
the Rewards service (`rewards: "rewards-service"` in the Events and worker
startup lines), the booking service, the worker and the website.
Simulated: the payment provider (`payments: "development"`).

* `/hydration-probe` reported MOUNTED and counted clicks.
* The events list and detail page were read from `events_ticketing_dev`.
* 3 tickets with the Maximum points control produced
  `checkout?quantity=3&points=1200`, and checkout showed £30.00 and 1,200 points.
* Reserving placed a real hold: `accqui.event_points_holds` = `held 1200`, and
  the balance showed 2,470 confirmed with 1,270 available.
* "Simulate succeeded" took the order to `PAID`, fulfilment `PENDING`. The
  payment intent was `DEVELOPMENT` / `SUCCEEDED`, `SETTLE_ORDER` was `DONE`,
  inventory was 0 held / 3 committed, the Rewards hold was `redeemed 1200`, and
  the balance was 1,270 confirmed.
* No ticket existed and no real payment was taken.

**None of this is Stripe evidence.** The Stripe scenarios in §8 remain unrun
until test keys are configured.

---

## 13. Development test tickets and My tickets

Design and limits: [Events tickets](architecture/events-tickets.md).

```bash
local/bin/04-ticket-key.sh      # creates ~/.accqui-local/keys/ticket-signing-development.pem (mode 600)
```

Add the three lines it prints to `local/env/events.env`, then restart **both** the
Events service and the worker. Their first log line should now include
`"tickets":"development (DEVELOPMENT, dev-…)"` and `"ticketMail":"development-capture"`.

Book and pay as before. The worker, or the Simulate button's inline drain, issues
the tickets once the payment is observed and Rewards reports the points redeemed.
The confirmation page then reads "Your test tickets are issued", and **My tickets**
(`/app/events/tickets`) shows one QR code per ticket, each labelled not valid for
entry.

* **Preview the email:** open `~/.accqui-local/mail/<orderId>.html` in a browser.
  Nothing is sent. The message has no QR codes in it, on purpose.
* **Delivery failure:** set `EVENTS_DEV_MAIL_CAPTURE_FAIL=true` for the worker. The
  delivery row records the error and retries. The tickets are unaffected.
* **Check a credential:** `POST /v1/staff/tickets/verify` with
  `{"credential": "...", "eventId": "..."}` and the staff token. It checks the
  signature and the event only. It is **not** admission.
* **Public keys:** `GET /v1/ticket-verification-keys`, labelled DEVELOPMENT.
* `99-stop.sh --destroy` deletes the key and the captured mail along with the
  database.

Verified on the Mac (16 September 2026), with **simulated** payments and the
**real** local Rewards service: 2 tickets issued for an order that applied 800
points (Rewards `redeemed 800` before issuance). The browser's `BarcodeDetector`
decoded both codes to the stored credentials. Staff verification returned `ok` for
the right event, `wrong_event` for another event and `bad_signature` when tampered.
Another member got `404` and no member got `401`. The email was captured once, with
no credential in it.

---

## 14. The first real Stripe test payment (16 September 2026)

**Configuration, verified without printing any secret:**
- `05-check-keys.sh`: every check passes (test keys only, nothing secret in `.env.local` or git).
- The secret key, publishable key and Stripe CLI login are the same test account,
  "Accqui sandbox" (`acct_…tg5Z`, GB, GBP). The publishable key was proven to belong to it
  by reading back a test £1.00 intent, which was then cancelled.
- The running `stripe listen` signing secret equals `STRIPE_WEBHOOK_SECRET`, compared by
  hash. Helper: `run/stripe-same-account.mjs`, kept outside the repository.
- The booking service ran as `ticketing_api_local` and the worker as `ticketing_worker_local`
  (`local/bin/06-runtime-roles.sh`), never as the owner.

**The payment:** order `f14707d1`, 3 × £12.00 minus 1,200 points (£6.00) = £30.00, paid by
a person with test card 4242 in the real Payment Element.

| Check | Source | Result |
| --- | --- | --- |
| One successful test payment of £30 | Stripe API | 1 PaymentIntent for the order: `succeeded`, 3000 GBP, `livemode: false`, `card` only, automatic capture. 1 charge: succeeded, 3000 captured, 0 refunded, test Visa •4242. The only charge on the account that day |
| Webhook received and processed | Stripe API, `stripe listen` log, `ticketing.payment_events` | One `payment_intent.succeeded` event (`evt_…U6fxJ0w`) in Stripe, forwarded once, answered 200, recorded once as APPLIED |
| Settled, hold redeemed exactly once | `ticketing.outbox`, `ticketing.orders`, Rewards `event_points_holds` and ledger | `SETTLE_ORDER` done on the first attempt; order `PAID`, `points_hold_status = REDEEMED`; Rewards hold `redeemed`, one `event_ticket_redeem` entry of −1,200 (pending → confirmed) |
| Three signed tickets, correct owner | `ticketing.ticket_issuances` and `tickets`, verified with `verifyCredential` | 1 issuance of 3; ordinals 1–3; `member_ref = dev:preview-customer` (the order's owner); signatures valid for the event; refused by a PRODUCTION verifier and for a wrong event |
| Email captured | `ticketing.ticket_deliveries`, `~/.accqui-local/mail` | 1 delivery, `CAPTURED` on attempt 1; message marked "NOT sent", lists the 3 references, contains no credential |
| No duplicates | All of the above | 1 intent, 1 charge, 1 succeeded event, 1 settle, 1 redemption entry, 1 issuance, 3 tickets, 1 delivery; no outbox retries; no service errors |

**Balances afterwards** (Rewards): confirmed 2,200, held 400, available **1,800**. The 400
is still held by an earlier, unpaid checkout (`53b9a917`, 2 tickets, £22.00) created before
the 2,930-point development top-up. That is why confirmed is 2,200 rather than 1,800.
Nothing was released.

**Defects the real payment exposed, now fixed:**
1. The Stripe payment step rendered the Payment Element with no Pay button. It is now
   added, with busy, decline and retry handling (`events-pay-button.spec.ts`).
2. `charge.succeeded` (sent for every payment) was keyed on the charge id and escalated as
   "no payment intent row", a false alarm in the attention queue. Refunds and disputes
   would also have been escalated for that wrong reason, or, once keyed correctly, discarded
   as stale. Charge and dispute events now resolve `payment_intent` and are decided
   before the ordering checks. The one false escalation from this payment remains in the
   append-only log (`evt_…GWywE91:ESCALATED`), recording what happened.

**Still not tested against Stripe:** declines, 3-D Secure, duplicate or delayed webhook
redelivery, refunds, disputes, cancellation races (scenarios 2–9 in §8).

---

## 15. Bounded Stripe test-mode verification (16 September 2026)

Every scenario used a **dedicated test order** on the event "Stripe Verification — scenarios"
(or, for scenario 1, "… decline and retry"). The booking service ran as `ticketing_api_local` and
the worker as `ticketing_worker_local`. Payments were confirmed server-side with Stripe's
documented test PaymentMethods (`pm_card_visa`, `pm_card_chargeDeclined`,
`pm_card_authenticationRequired`), so no card number was typed. Raw evidence is kept outside the
repository in `run/scenario-evidence.json`.

**Legend.** REAL means a real Stripe test-mode API call, event or redelivery. FAULT means a
synthetic fault injected locally around real Stripe activity.

| # | Scenario | Kind | Result |
| --- | --- | --- | --- |
| 1 | Decline, then successful retry on the same order | REAL (decline via `pm_card_chargeDeclined`; events replayed late with `stripe events resend`; retry with `pm_card_visa`) | Late `payment_failed` applied: attempt **kept open**, intent `REQUIRES_PAYMENT`, nothing cleared. Resume **reused the same intent**. Success settled once and issued 1 ticket. Stripe: 1 failed + 1 succeeded charge. Local: 1 intent row |
| 2a | Authentication required, abandoned | REAL (`pm_card_authenticationRequired`, never completed) | Stripe `requires_action` (`redirect_to_url`); release attempted **refused** (409 `payment_outcome_uncertain`); cancel through Stripe → `canceled`; release then succeeded; 0 charges |
| 2b | Authentication required, completed in a browser | REAL (user completed the challenge, 21:53 BST) | **Passed.** Order `7c79ccf8`, intent `pi_3UGPYpJPm3x4tg5Z0Jym2kBf`: Stripe `succeeded`, £12.00 received, 1 charge captured, 0 refunded; charge 3-D Secure `authenticated`, flow `challenge`, v2.1.0. Stripe events `created` → `requires_action` → `charge.succeeded` + `payment_intent.succeeded`, each delivered once with 200 and claimed once (4 claim rows, 3 outcome rows, no duplicates). Outbox SETTLE/ISSUE/DELIVER once each, DONE. Order `PAID`, points `NOT_REQUIRED` (no Rewards hold), fulfilment `ISSUED`; 1 ticket for `dev:preview-customer`, verifies under DEVELOPMENT and is refused by a PRODUCTION verifier; 1 email captured, not sent. Balance unchanged 400/0/400; £30 order unchanged. Checked by `run/verify-s2b.mjs` against the Stripe API and both databases, not the browser. Note: the reservation had passed its expiry (overdue, by design not released) before payment |
| 3 | Browser closed before confirmation | REAL (server-side confirm; no browser before settlement) | Settled from the webhook alone: `PAID`, 400 points `REDEEMED`, 2 tickets `ISSUED`. The confirmation page, opened afterwards, reads "Your test tickets are issued" |
| 4 | Duplicate / redelivered webhooks | REAL redelivery (`stripe events resend`; success event delivered 3× and charge event 2×, all 200 per listener log) | No change: payment events 5→5, outbox 4→4, tickets 2→2, redemption entries 1→1, issuances 1, deliveries 1, Stripe charges 1, balance unchanged |
| 5 | Delayed webhook processing and worker restart | REAL payment + REAL late redelivery; FAULT: listener stopped, worker stopped, worker `SIGKILL` | While delivery was down: Stripe `succeeded`, local `PENDING_PAYMENT`, points `HELD`, **release refused** (409). After late delivery with no worker: intent `SUCCEEDED`, `SETTLE_ORDER` queued, nothing settled. The worker was started and `SIGKILL`ed after 0.4 s: the kill landed **between** items (settled, issuance queued), not inside one; mid-item crashes stay covered by the synthetic test. Restart: issued once; 1 redemption, 1 issuance, 1 charge |
| 6 | Rewards outage after successful payment, then recovery | REAL payment (800 points); FAULT: settlement worker pointed at an unreachable Rewards address | During the outage: order `PAID` (seats committed), points still `HELD`, `SETTLE_ORDER` retrying with backoff (4 attempts), issuance not queued, nothing released. After restoring: `REDEEMED` with **1** redemption entry, 1 issuance, 1 delivery, 1 charge (£20.00) |
| 7a | Cancellation wins the race | REAL | Staff cancel → Stripe `canceled`; a later confirm on that intent was **rejected by Stripe** (`payment_intent_unexpected_state`); 0 charges; release succeeded |
| 7b | Payment success wins the race | REAL (success, then staff cancel before the webhook was processed) | Cancel reported `succeeded_instead`; release **refused** (`already_paid`); exactly 1 `SETTLE_ORDER`, 1 redemption (200 points), 1 issuance, 1 charge (£11.00); audit records `payment.cancel_lost_race` |

**Synthetic only, not Stripe:**
- A success webhook for an intent recorded `CANCELLED` is escalated (unit test).
- Provider `processing`, `requires_action` or unreachable during cancel retains every hold (unit tests with a scripted provider).
- Crashes inside an issuance transaction.
- Concurrent issuers.

**Webhook mapping, checked against Stripe's documentation and real payloads.** Payloads came
from two standalone test PaymentIntents linked to no order: one refunded, one confirmed with
`pm_card_createDispute`. At api_version `2026-08-26.dahlia`:
- `charge.*` objects are charges (`ch_`).
- `charge.refund.updated` and `refund.*` objects are refunds (`re_`, with `charge`).
- `charge.dispute.*` objects are disputes (`du_`, with `charge`).
- All carry `payment_intent` as a string; a dispute's is documented nullable.

**Refunds and disputes are NOT handled.** They are escalated to the staff attention queue with
that stated plainly. Refunds are handled manually and no feature is to be built; the proposal in
`architecture/events-refunds-proposal.md` is deferred.

**CLI note.** At 18:43 the running `stripe listen` exited with "expired OAuth token" after "Session
expired, reconnecting". The stored CLI authorisation was **not** expired: `stripe listen
--print-secret` and `stripe get /v1/account` still worked for Accqui sandbox, and the signing
secret matched `STRIPE_WEBHOOK_SECRET` by hash. The listener now runs under a supervisor loop that
restarts it. Missed events are replayed with `stripe events resend`.

**Development member balance after the scenarios:** confirmed 400, held 0, available 400.
That is 2,200 minus the points spent by scenarios 3 (400), 5 (400), 6 (800) and 7b (200).
