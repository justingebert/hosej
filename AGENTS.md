# HoseJ server and web app

Next.js app for groups of friends: daily questions, Rallies, Jukebox, Photobooth, chats and points. It has two
clients that use the same API: the web app in this repo, and the phone app in
[hosej-mobile](https://github.com/justingebert/hosej-mobile), which most new work is for.

## Read first

Open the file before you change anything it covers:

- [docs/web.md](docs/web.md): a page or component of the web app. Layout, moving between pages, analytics.
- [docs/tests.md](docs/tests.md): a test. The test database, test data, fakes and what goes wrong.

## Commands

```bash
docker compose up -d     # MongoDB and photo storage, values in .env.example
npm run db:seed          # starter packs, a new group needs them
npm run dev              # http://localhost:3000
npx tsc --noEmit         # types
npm run lint
npm test                 # all tests
npx vitest run src/lib/services/group/member.test.ts   # one file
npm run cron:local       # the daily job, against the local server
```

GitHub runs lint, types and tests. A commit formats the changed files by itself.

## Changes

- Work on a branch and open a pull request. **A merge into `main` is live within minutes**, for everybody.
- Commits and pull requests name no AI tool: no co-author line, no "generated with".
- This repo is public. No secrets, and nothing about a security hole that is still open.
- Back up the database (`npm run db:backup`) before anything that changes stored data.
- **Old versions of the phone app stay in use.** They still expect today's answers and send today's requests.
  Add fields; before you remove, rename or require one, look at which versions still start (Sentry metric `app.start`).
- The types in the app repo (`src/lib/api/types/`) are copied by hand. A changed answer needs a change there.

## How the server is built

```
src/app/api/       routes: check the request, call one service, answer
src/lib/services/  everything a feature does; the new code uses the models only here
src/db/models/     Mongoose schemas
src/types/models/  their types, and what the API answers
```

- Every route is wrapped in `withAuthAndErrors()`, or `withErrorHandling()` when it needs no sign-in. The wrapper opens
  the database. Code that runs without it (jobs, sign-in callbacks, `after()`) calls `dbConnect()` itself.
- Read a request with `parseBody(req, Schema)`; the Zod schemas are in `src/lib/validation/`.
- Say no by throwing a class from `src/lib/api/errorHandling.ts` (`ValidationError`, `NotFoundError`, …). It becomes the status
  and the message people see. Anything else becomes a 500 and lands in Sentry.
- `isUserInGroup()` comes first in everything that belongs to a group. An ID from the request is checked against that
  group too.
- Two requests can arrive at the same moment. Put the condition into the update (`updateOne({ _id, "x.user": { $ne: id } }, …)`,
  `$inc`) instead of reading, deciding and saving.
- `src/proxy.ts` blocks everything without a sign-in. A new public path has to be added there.
- Settings of the server come from `src/env.ts`, which checks them at the start. A new one goes there and into
  `.env.example`.
- Other companies' services (push, Apple Music, storage, Google) are behind `src/lib/integrations/`.

## Things that surprise

- `vercel.json` starts two jobs: `/api/cron` once a day at 4:00 UTC, and `/api/cron/photobooths` every 15 minutes from
  10:00 to 21:45 in Berlin.
- The daily job does questions, Jukebox and Rallies once per group and day (`lastDailyRun` in the group). A second run on
  the same day does nothing. To repeat it locally, remove that field.
- Push goes two ways, and something new has to call both: `notify()` in `expoPush.ts` reaches the phone app,
  `sendNotification()` the web app.
- Photos go from the client straight to S3 with a signed form. The database only has the key, and the API answers with
  links that expire.
- The web app runs on `www.hosej.app` and `hosej.vercel.app`. `NEXTAUTH_URL` stays unset in production, otherwise
  Google sign-in breaks on one of them.
- Sentry's setup is `sentry.server.config.ts` and `sentry.edge.config.ts` in the root, and `src/instrumentation-client.ts`.

## How to work here

- Say what you assume. If a request can mean two things, or there is a simpler way, say so before you build.
- The smallest change that solves it: no extra options, no abstraction for one use, no handling of cases that
  can't happen.
- Touch only what the task needs and match the style around it. Mention other problems, don't fix them on the side.
- A bug fix starts with a test that fails.
- Keep reports short.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
