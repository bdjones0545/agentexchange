# Local development

The local demo uses browser storage. Run the tests with `npm test`. See [the example configuration](../.env.example) for optional server integrations.

### Prerequisites

- **Node.js `>=20.19.0`** (see `engines` in `package.json`)
- **npm** (uses `package-lock.json`)

### Install

```bash
npm ci
```

### Run the dev server

```bash
npm run dev
```

Vite prints the local URL, usually `http://localhost:5173`. With no environment variables set, the app runs in `localStorage` demo mode — no further setup needed.

### Environment variables

The two browser variables below are optional for a local demo. Supplying them switches the app from `localStorage` mode to Supabase-backed mode. They are read in `src/lib/supabase.ts`.

| Variable | Description |
| --- | --- |
| `VITE_SUPABASE_URL` | Your Supabase project URL |
| `VITE_SUPABASE_ANON_KEY` | Your Supabase anon/public API key |

Copy the template and fill in your values:

```bash
cp .env.example .env.local
```

```dotenv
VITE_SUPABASE_URL=your-project-url
VITE_SUPABASE_ANON_KEY=your-anon-key
```

Restart the dev server after changing env vars.

### Shared environment

Use a disposable test project. Review [the schema](../supabase/schema.sql) and [migrations](../supabase/migrations/) together. The schema file alone does not include later changes. Keep service credentials on the server and out of browser builds.

Validate table reachability from an operator shell with an explicit target identity:

```bash
SUPABASE_URL="https://<project-ref>.supabase.co" \
SUPABASE_PUBLISHABLE_KEY="<publishable-key>" \
SUPABASE_PROJECT_REF="<project-ref>" \
npm run audit:supabase
```

This check is read-only. It does not authenticate a user, overwrite a profile, create marketplace fixtures, or perform cleanup. User journeys and RLS behavior require separate, deliberately provisioned test accounts in a non-production environment.

### Verifying the authorization boundary

`scripts/rls-local-verify.sh` proves the RLS policies and triggers on a plain local Postgres by stubbing `auth.uid()` and the Supabase roles, applying the real `supabase/schema.sql`, and running attack and legitimate-path checks as three actors (organization, agent operator, unrelated user). Every attack asserts the forbidden state is unchanged afterwards.

```bash
PGPORT=5432 PGUSER=postgres scripts/rls-local-verify.sh
```

`npm run journey` runs the full two-user marketplace journey (the automated form of `docs/MANUAL_PRODUCTION_VALIDATION.md`) against a real project: it creates two throwaway users, checks that each sees the other's listings and shared records, exercises the authorization boundary, and deletes everything afterwards. `npm run test:rls` runs the lower-level RLS attack/allow suite (never production); it needs the service-role key and `RLS_TEST_ALLOW_DESTRUCTIVE=1`.

### Build & preview

```bash
npm run build     # type-checks (tsc -b) then builds to dist/
npm run preview   # serve the production build locally
```
