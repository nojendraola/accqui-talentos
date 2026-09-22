# `local/` — running the whole Events stack on one machine

Start here: **[docs/LOCAL_STRIPE_HANDOFF.md](../docs/LOCAL_STRIPE_HANDOFF.md)**.
It is the step-by-step version and assumes no prior knowledge of this stack.

```
bin/01-postgres-up.sh    a disposable PostgreSQL cluster on its own port
bin/02-migrate.sh        both migration chains, each by its own repository's runner
bin/03-seed.sh           one published event, created through the staff API
bin/04-ticket-key.sh     the DEVELOPMENT ticket signing key (outside the repo, mode 600)
bin/05-check-keys.sh     are the Stripe keys test-mode, and in the right files?
                         (never prints a key, or any part of one)
bin/09-status.sh         what is running, what is in the database, what is queued
bin/99-stop.sh           stop everything; --destroy also deletes the cluster

env/*.env.example        one template per process, placeholders only
```

Two things worth knowing before you start:

**The four processes do not share configuration.** Only the website reads
`.env.local`. The booking service, the worker and the Rewards harness read
`process.env` and nothing else — no dotenv, no `.env` file of any kind. Each
start command sources its own template.

**Nothing here touches a PostgreSQL you already run.** The cluster lives in
`~/.accqui-local`, listens on port 55433, and has unix sockets switched off, so
it cannot collide with an existing install. `99-stop.sh --destroy` removes it
and nothing else.

Copies of `env/*.env` (without `.example`) are gitignored. Never commit one, and
never paste a Stripe secret key into a chat, an issue or a commit.
