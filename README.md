# petate-cookbook

A personal cookbook and shopping list, used from a kitchen iPad and a phone. Recipes are written on a PC. The interface is in French.

## Stack

- [Astro](https://astro.build) with the `@astrojs/cloudflare` adapter, served by a Cloudflare Worker
- Cloudflare D1 (SQLite) for data, with migrations in `migrations/`
- One owner, one passphrase: PBKDF2 hash, HMAC-signed session cookie, no accounts
- React for the shopping list and the recipe editor, hydrated from a JSON block in the page rather than as an Astro island, so the strict CSP needs no inline script
- Vitest (inside workerd, plus a Node project for the scripts) and Playwright (WebKit, iPad, iPhone and desktop viewports)

## Specs and agent instructions

The specs (`spec/`), the agent instructions (`CLAUDE.md`) and the project's agent skills (`.claude/skills/`) aren't published: this repo is public, so they're gitignored here and kept in the owner's private documentation repository. Before working on the project, get them from the owner and copy them into the clone at the same paths. `spec/capability-map.md` then says which modules are built and what comes next, and `CLAUDE.md` describes the workflow and the gotchas. One skill is the exception: `.claude/skills/recette/` is public (see "Adding a recipe with Claude Code"); each other skill is private.

## Code map

```
src/pages/         Routes: the public recipe pages (/ and /recettes/<slug>), /connexion, /inventaire (catalog), /liste (shopping list), /editeur (recipe editor), and the JSON APIs: api/liste/, api/recettes/ (save and delete a recipe), api/produits/ (create a product or a variant)
src/layouts/       Base.astro: the HTML shell, with a "head" slot for page-specific links. Editor.astro: the recipe editor's page, for a new recipe and for a saved one
src/components/    MouseOnly.astro: the CSS that shows the links to the editor only with a mouse or a trackpad, and only in the owner's pages. PageTop.astro: the top of a page, with the navigation for the owner, a way back and the actions of the page. Mark.astro: the CSS of the mark "Brouillon", only in the owner's pages. Icon.astro: an icon of src/lib/icons.ts (Icon.tsx in src/islands/ is the same one for React)
src/islands/       The React UIs, never Astro islands: the shopping list, hydrated by src/scripts/shopping-list.tsx, and the recipe editor (editor/), hydrated by src/scripts/recipe-editor.tsx
src/scripts/       Browser scripts, served as files from /_astro/ (the CSP forbids inline script). recipe-view.ts: ×2 and the read mode of a recipe, on the public page too
src/lib/           Shared by server and browser, no server imports: name normalisation, search, list logic (list/), and recipes (recipes/): addresses, "add to list", the rules for a valid recipe (rules.ts), how a quantity is read and shown, the state of the read mode (reading.ts), the editor's state
src/lib/server/    Server only: auth (access rules in guard.ts and routes.ts), db, catalog, list (D1 access and API handlers), recipes (D1 access and API handlers)
src/middleware.ts  Applies guard.ts's access rules and security headers to every request
src/styles/        Plain CSS: the design system (tokens.css, the only file with raw colours and sizes; fonts.css; global.css, on every page; owner.css, icon-button.css and mark.css, only for the owner; navigation.css and add-to-list.css, written inline for the owner by PageTop.astro and by the page of a recipe), and one file per large page
src/fonts/         The font files, which the site serves itself, and their licences
docs/              design-system.md: the source for the look, with each token and each component
migrations/        D1 migrations, applied in order: the only source of the schema, locally and in production
public/            Static files, served before the Worker; each must be listed in scripts/lib/public-assets.mjs
scripts/           The owner's command-line scripts (dev servers, local migrations, sandbox data, import, push, set-password, CPU check), the deploy's checks, and recette.mjs, which only Claude Code runs, for the skill /recette
scripts/lib/       What those scripts share; the import's and the push's rules, and those of a recipe file (recipe-file.mjs), are pure functions, tested in tests/unit/
tests/             unit/ and integration/ (Vitest in workerd, real local D1), e2e/ (Playwright, WebKit), scripts/ (Node). support/recettes/ has made-up sources to try the skill /recette by hand
.claude/skills/recette/  The Claude Code skill /recette: the instructions to add a recipe from any source
```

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

### The local databases

Each one is a folder that git ignores, and each has its own dev command and port, so they can run side by side:

| Data | Folder | Start the site | Port | Apply migrations |
| --- | --- | --- | --- | --- |
| The real data | `data/d1/` | `npm run dev` | 4321 | `npm run db:migrate:local`, only on `main` |
| The sandbox: test data | `.wrangler/state/` | `npm run dev:sandbox` | 4331 | `npm run db:migrate:sandbox`, on any branch |
| A rehearsal of the import | `data/rehearsal-d1/` | `npm run dev:rehearsal` | 4332 | made again by each rehearsal |

The e2e tests have two more, `.wrangler/e2e-state/` and `.wrangler/e2e-import/` (see "Tests").

- To try something by hand with test data, use the sandbox, never the real data. A bare `astro dev` or `wrangler dev` uses the sandbox too.
- `npm run db:seed:sandbox` loads made-up products and recipes, one of them a draft, from `tests/support/recipes.sql`. It writes only to the sandbox, which must have its migrations first.
  - A second run brings the rows of that file back to their first content. It deletes nothing, and keeps the shopping list and the store order.
  - If something is in the way, such as another product with the same name or another recipe with the same address, the command says what it is and stops before it changes anything.
- Each dev command prints the folder of its database, and stops if its port is taken. `-- --port <number>` picks another one.
- `npm run dev` also stops if this folder already has a dev server (see `npx astro dev status`), whatever database that one uses. `npx astro dev stop` stops it. `dev:sandbox` and `dev:rehearsal` run in the foreground: stop them with Ctrl+C.
- Start them one after the other: two that start in the same second can want the same debugger port.

## Importing the catalog from apisserie

apisserie is the shopping-list app that this one replaces. Its products, tags and store order are imported once, into the real local data. Everything these commands write is in `data/`: it's personal data, git ignores it, and it must stay that way.

Stop `npm run dev` before an import, and `npm run dev:rehearsal` before a rehearsal: beside a dev server, some writes fail.

1. **Snapshot.** This reads apisserie's two DynamoDB tables with the AWS CLI and your credentials, and changes nothing there. It saves them in `data/apisserie/<YYYY-MM-DD>/`; a second snapshot on the same day replaces the first.

   ```sh
   npm run import:snapshot
   ```

2. **Rehearsal**, on any branch. This imports the newest snapshot into a database of its own, `data/rehearsal-d1/`, made again each time. Read the report, then look at the result:

   ```sh
   npm run import:catalog -- --rehearse
   npm run dev:rehearsal
   ```

3. **Import**, only on `main`. This applies the migrations to `data/d1/`, then imports the newest snapshot.

   ```sh
   npm run import:catalog
   ```

Both take another snapshot folder as an argument. Each one prints a report (merged products, near duplicates, cleaned tags, products with no zone) and saves it with the SQL it ran: `data/catalog-import.report.txt` and `data/catalog-import.sql`, or `data/rehearsal-import.*` for a rehearsal.

- Bad data in the snapshot, such as a product without a name or an empty product list, stops the import before it changes anything. Correct the item in apisserie and take a new snapshot; don't edit the files.
- The import refuses when the catalog already has a product. `npm run import:catalog -- --replace` deletes every product, variant and list entry first, and saves the earlier rows as SQL in `data/backup/`.

## Adding a recipe with Claude Code

In Claude Code, opened in this folder, `/recette <source>` adds a recipe. The source is the address of a web page or a video, a file, a pasted text or an image, in English or in French.

1. Claude reads the source and writes the recipe again in simple French, with the products of the catalog.
2. It shows the full recipe in one message, with its questions and the place where it will save. Nothing is written in a database before your yes.
3. After the yes, it saves the recipe, always as a draft, with the new products that you accepted, and gives the link to the editor. It never changes a recipe that exists.

Each saved recipe also stays as a file in `data/recettes/`, which git ignores. `/recette data/recettes/<slug>.json` uses such a file again.

The recipes go into the local data while `scripts/db-push.mjs` exists, because production is then a copy of it. When that script is gone, they go into production. For a try with test data, use `/recette --to sandbox <source>`.

It can run beside `npm run dev`. Claude runs `scripts/recette.mjs` itself: nobody runs it by hand. The instructions are in `.claude/skills/recette/SKILL.md`.

## Pushing the local data to production

For now, the real data is edited locally and production is a copy of it, refreshed about once a day. A push replaces **all** of production's data with the content of `data/d1/`. It never changes the schema: that's `npm run db:migrate:remote`. It has two phases. Stop `npm run dev` before both; `--apply` works only from `main`:

```sh
npm run db:push -- --check   # only reads: compares the migrations and the data, and shows the row counts
npm run db:push -- --apply   # pushes what the last check showed
```

Each push needs a new `--check`, and `--apply` refuses if production or the local data has changed since. It also refuses if the migrations aren't the same on both sides, or if `migrations/` has uncommitted changes.

**The guard.** Each push records in production what the data was. If production's data is different at the next push, somebody changed it there, and the push refuses rather than overwrite that. A table that is newer than the last push counts as changed when it has rows in production. The guard doesn't see a value that somebody typed in production in a column that is newer than the last push: the push overwrites it, and the way back is the safety copy (below). Two flags of `--apply` go past the guard; read the counts of `--check` first:

- `--first`: for the first push, when production has no record yet.
- `--overwrite-production`: for one push that discards what changed in production.

A migration that changes values in existing rows, or that puts rows in a new table, also sets off the guard. So run `--check` just before `npm run db:migrate:remote`: if the guard passes then and refuses afterwards, compare the tables it names with those of the migration.

**The safety copy.** Before it writes, a push saves production in `data/push/<time>-prod-before.sql`, and its Time Travel bookmark beside it. Afterwards, it reads production again and says whether the push is complete. If it isn't, the script prints the bookmark and never restores anything itself. To bring production back to that point, which undoes every later change there:

```sh
npx wrangler d1 time-travel restore DB --bookmark=<bookmark>
```

Cloudflare keeps Time Travel for 7 days on the free plan and 30 on the paid one. The files in `data/push/` stay until you delete them.

**The reminder.** `scripts/push-reminder.mjs`, meant for a Claude Code `SessionStart` hook, says when the last push is more than 24 hours old.

## Tests

```sh
npm run check       # astro check and tsc
npm test            # Vitest: unit, integration and scripts
npm run test:e2e    # Playwright against the built Worker
```

The first e2e run needs the browsers: `npx playwright install webkit chromium`. Almost all tests run in WebKit; Chromium only checks the layout of the recipe editor. The e2e suite builds the site and serves it with made-up secrets, never the ones in `.dev.vars`, and with its own local D1 in `.wrangler/e2e-state`, recreated and migrated at each run, so tests never write into the real data or the sandbox.

`tests/e2e/import.spec.ts` has a server (port 4323) and a D1 (in `.wrangler/e2e-import/`) of its own, because it reads an imported catalog. All other e2e tests share one D1 and one shopping list, so each test uses product names of its own and only looks at its own rows. `tests/e2e/liste-budget.spec.ts` fills the list with 50 entries, so it runs after the other phone tests, in its own Playwright project that depends on them: running that file alone runs them too, and it's skipped if one of them fails.

The recipe editor has two projects of its own, with a desktop window and a mouse. Each one waits for others, and is skipped if one of them fails:

- `desktop-safari` (`tests/e2e/editeur.spec.ts`) runs after the iPad tests, because it publishes recipes and they read the list of published recipes.
- `desktop-editor-budget` (`tests/e2e/editeur-budget.spec.ts`) runs after the list's budget, because it needs the large catalog that this one makes, and after `desktop-safari`.

Every page needs a deliberate access decision: a new file in `src/pages` fails `tests/unit/routes.test.ts` until it's added to the table there. Pages are private unless `src/lib/server/auth/routes.ts` makes them public. The two public pages, `/` and `/recettes/<slug>`, are for reading only: any method other than GET and HEAD gets a 405 (or a 403 first, if its `Origin` is wrong). Every other address under `/recettes` is private.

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
5. `scripts/check-safari15.mjs`, which stops the deploy if a built file has a media query or JavaScript syntax that Safari 15, on the kitchen iPad, doesn't know. It can't find a missing function, such as `AbortSignal.timeout`. The e2e run does this check on its own build too.
6. `scripts/check-public-assets.mjs`, which stops the deploy if the build contains a static file that isn't listed in `scripts/lib/public-assets.mjs`. Cloudflare serves static files before the Worker runs, so the sign-in check never applies to them.
7. `wrangler deploy`
8. `scripts/cpu-check.mjs --after-deploy`, which measures the CPU time in production (see "The CPU time in production"). The new version is already in production then: a failure here doesn't undo it.

### The CPU time in production

Cloudflare's free plan gives each request 10 ms of CPU time, and stops a Worker that is often above it. This measures the pages and the sign-in in production:

```sh
npm run cpu:check
```

It asks for the passphrase, with hidden input, and never saves it. Then it sends about 170 requests of its own, and reads the CPU time of each one from `wrangler tail`. It waits one second between two requests, because the tail loses events in a fast burst, so a run takes about three minutes. It changes no data. Wrangler must be signed in.

| Result | Meaning |
| --- | --- |
| OK | The median is below 7 ms, and no request reached 10 ms |
| Warning | The median is 7 ms or more, or one request reached 10 ms |
| Failure | The median is 10 ms or more, or Cloudflare stopped a request because of the limit |
| Not measured | Figures are missing, or a page gave an unexpected answer. The report says why |

The command ends with an error when a line fails or couldn't be measured. A recipe or a product line that isn't measured because production has none is not an error.

`npm run deploy` runs it as its last step. Press Enter with no passphrase to skip it. It also skips itself when nobody is at a terminal. In both cases it says that the CPU wasn't checked, and the deploy ends normally. Run the command alone after such a deploy, and after a push that adds many products or a long recipe, because more data can make the pages slower.

### Rollback

```sh
npx wrangler deployments list
npx wrangler rollback <version-id>
```

A rollback brings back that version's code, static files and secrets. If a secret has changed since that version, Wrangler asks first. So rolling back past a new passphrase or `SESSION_SECRET` restores the old one: set it again afterwards. A rollback doesn't undo D1 migrations.

## License

MIT
