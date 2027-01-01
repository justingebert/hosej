# Hosej

Social hub mobile-first PWA to organize groups, answer daily questions, run photo rallies, build a jukebox, chat, and keep score.

## Features

- **Groups** — invite friends
- **Daily Questions** — one to three questions a day, create, vote, rate, see results, 
- **Photo Rallies** — task-based photo contests with a submission → voting → results lifecycle
- **Jukebox** — submit songs (with Apple Music search) and rate each other's picks
- **Chats** — per-feature chat threads attached to questions, rallies, and jukeboxes
- **Dashboard** — activity feed showing what's new since your last visit
- **Leaderboard & Stats** — per-group points, participation stats, history

## Technical Features

HoseJ is a Next.js 16 App Router application. The UI is built with client components and communicates with backend logic exposed through API routes. Data is persisted in MongoDB using Mongoose. The app is designed as a PWA and supports push notifications via Firebase Cloud Messaging. Media uploads are stored on AWS S3. Optional Google OAuth is available using NextAuth.

- Installable (PWA) via Serwist service worker
- Push Notifications (Firebase Cloud Messaging)
- Device auth (no login needed) and optional Google OAuth via NextAuth
- Photo uploading (AWS S3)
- Admin panel: Global feature control

---

## Stack

- **Language:** TypeScript
- **Framework:** Next.js 16 (App Router), React 19
- **Styling:** Tailwind CSS, shadcn/ui (Radix primitives)
- **Animations:** View Transitions API, framer-motion
- **Data fetching:** SWR
- **Auth:** NextAuth (credentials + Google), JWT sessions
- **Database:** MongoDB with Mongoose
- **Notifications:** Firebase Admin SDK + FCM
- **Storage:** AWS S3 (presigned uploads)
- **Rate Limiting:** Upstash Redis
- **PWA:** Serwist service worker
- **Charts:** recharts
- **Testing:** Vitest + @testing-library/react + jsdom
- **Deployment:** Vercel
- **Monitoring:** Sentry
- **Analytics:** Vercel Analytics & Posthog

---

## Quick Start

```bash
npm install

cp .env.example .env.local
# Fill in the empty values. Any text works for NEXTAUTH_SECRET, CRON_SECRET and AUTH_GOOGLE_*
# (Google sign-in then doesn't work), and {} for FIREBASE_SERVICE_ACCOUNT. Without
# APPLE_MUSIC_* the song search doesn't work.

# Start MongoDB and the photo storage (needs Docker)
docker compose up -d

# Load the starter packs, creating a group needs them
npm run db:seed

# Run development server
npm run dev
```

If port 27017 or 9090 is taken, start with `MONGO_PORT=27018 STORAGE_PORT=9091 docker compose up -d`
and change the addresses in `.env.local`. `docker compose down -v` deletes the local data.

### Real data (needs access to production)

Put the live database into `.env.local` as a second, commented line `#MONGODB_URI=...`, and the
real bucket into the `PROD_AWS_*` values. Then:

```bash
npm run db:backup     # save the live database to ../dbdumps
npm run db:restore    # replace the local database with the newest one
npm run photos:pull   # copy photos that are missing locally
```


---

## Architecture
```
Pages (src/app/)           → Client components, SWR for data fetching
API Routes (src/app/api/)  → Thin handlers, auth checks, call services
Services (src/lib/services/) → Business logic, DB access, typed errors
Models (src/db/models/)    → Mongoose schemas
```
