# petate-cookbook

A personal cookbook and shopping list, used from a kitchen iPad and a phone. The interface is in French.

## Stack

- [Astro](https://astro.build) with the `@astrojs/cloudflare` adapter, served by a Cloudflare Worker
- Cloudflare D1 (SQLite) for data, with migrations in `migrations/`
- One owner, one passphrase: PBKDF2 hash, HMAC-signed session cookie, no accounts
- React for the shopping list, hydrated from a JSON block in the page rather than as an Astro island, so the strict CSP needs no inline script
- Vitest (inside workerd, plus a Node project for the scripts) and Playwright (WebKit, iPad and iPhone viewports)

## Local setup

You need Node (see `engines` in `package.json`) and `openssl`. No Cloudflare account is needed to run it locally.

```sh
npm install
npm run db:migrate:local
```

Create `.dev.vars` with a random session secret. The file is gitignored and must stay that way. This replaces any existing `.dev.vars`, so run it on a fresh clone only. The `umask` makes the file readable by you alone from the start.

```sh
(umask 077; echo "SESSION_SECRET='$(openssl rand -base64 32)'" > .dev.vars)
```

Set a passphrase. `--generate` picks six random words, shows them once and asks you to type them back. It writes only the hash, to `.dev.vars`.

```sh
npm run auth:set-password -- --local --generate
```

Start the site and sign in at http://localhost:4321/connexion:

```sh
npm run dev
```

The dev server reads `.dev.vars` when it starts: restart it after changing a secret.

React components don't hot-reload in dev (no Fast Refresh, see `astro.config.mjs`): saving one reloads the page. The shopping list is at http://localhost:4321/liste; it can be added to a phone's home screen as "Apisserie".

## Tests

```sh
npm run check       # astro check and tsc
npm test            # Vitest: unit, integration and scripts
npm run test:e2e    # Playwright against the built Worker
```

The first e2e run needs the browser: `npx playwright install webkit`. The e2e suite builds the site and serves it with made-up secrets, never the ones in `.dev.vars`, and with its own local D1 in `.wrangler/e2e-state`, recreated and migrated at each run, so tests never write into the dev database.

All e2e tests share that one D1 and one shopping list, so each test uses product names of its own and only looks at its own rows. `tests/e2e/liste-budget.spec.ts` fills the list with 50 entries, so it runs last, in its own Playwright project that depends on the phone tests: running that file alone runs them too, and it's skipped if one of them fails.

Every page needs a deliberate access decision: a new file in `src/pages` fails `tests/unit/routes.test.ts` until it's added to the table there. Pages are private unless listed in `src/lib/server/auth/routes.ts`.

## Deploying

Deploys are manual. `wrangler.jsonc` names the Worker and the D1 database; a copy of this repo needs its own database id there (`npx wrangler d1 create <name>`).

### Once: production secrets

```sh
npx wrangler login
openssl rand -base64 32 | npx wrangler secret put SESSION_SECRET
npm run auth:set-password -- --remote --generate
```

Setting a new passphrase or a new `SESSION_SECRET` signs out every device.

### Each deploy

```sh
npm run db:migrate:remote   # only when migrations/ has something new
npm run deploy
```

`npm run deploy` stops at the first failing step. In order, it runs:

1. `npm run check`
2. `npm test`
3. `npm run test:e2e`
4. `astro build`, the real build
5. `scripts/check-public-assets.mjs`, which stops the deploy if the build contains a static file that isn't listed in `scripts/lib/public-assets.mjs`. Cloudflare serves static files before the Worker runs, so the sign-in check never applies to them.
6. `wrangler deploy`

### Rollback

```sh
npx wrangler deployments list
npx wrangler rollback <version-id>
```

A rollback brings back that version's code, static files and secrets. If a secret has changed since that version, Wrangler asks first. So rolling back past a new passphrase or `SESSION_SECRET` restores the old one: set it again afterwards. A rollback doesn't undo D1 migrations.

## License

MIT
