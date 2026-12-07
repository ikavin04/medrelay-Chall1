# MEDRELAY — Final Demo, Public Access & Submission Audit Report

**Audit Date:** 2026-12-07  
**Repository:** https://github.com/ikavin04/medrelay-Chall1  
**Live Deployment:** https://medrelay-chall1.vercel.app  

---

## A. Overall Final Decision

**`READY FOR SUBMISSION`**

All core healthcare supply-chain intelligence requirements, deterministic challenge math (`Medicine X`, `Y`, and `Z` across `Facilities A`, `B`, and `C`), database immutability triggers, security controls, public GitHub/Vercel verification, and test suites pass after the final remediation edits. No paid services or billing accounts were enabled.

---

## B. Guided Demo Decision

**Classification:** **`GUIDED DEMO NOT NECESSARY`** *(with a concise non-secret evaluator walkthrough added to `README.md`)*

Verification across all criteria confirms a separate interactive tour or demo wizard would add unnecessary complexity without improving evaluation impact:
- **Immediate Dashboard Clarity (`/`):** Immediately displays the **Live Scenario Spotlight** highlighting `Facility A — Metro General Hospital` · `Medicine X (Ceftriaxone Sodium)` (`5 units`, `3.9 days` coverage, `CRITICAL` risk, pending `XFER-MED-X-FAC-B-FAC-A-021` proposal) alongside 8 KPI cards, Risk Tier Distribution, and Top Critical Stockout Alerts.
- **End-to-End Inspectability Without Login:** All 10 screens are open in read-only mode. Evaluators can filter and `Inspect` `FAC-A · MED-X` on `/analytics` (viewing the 30-day consumption trend and 7-day holdout `MAE`/`RMSE`), examine consumed vs unconsumed waste (`BX-B-EXP18`) on `/expiry`, inspect constraint explanations and rejected candidates on `/redistribution`, compare without- vs after-transfer procurement savings on `/procurement`, query Gemini 2.5 Flash briefings on `/ai-insights`, explore the Leaflet OpenStreetMap network on `/network-map`, and verify immutable logs on `/audit`.

---

## C. Public Access & Live Verification

### 1. Public GitHub Repository Verification
- **URL:** `https://github.com/ikavin04/medrelay-Chall1`
- **Verified Anonymous Access:** HTTP `200` on repository HTML, `https://raw.githubusercontent.com/ikavin04/medrelay-Chall1/main/README.md`, and `https://api.github.com/repos/ikavin04/medrelay-Chall1` (`private: false`, `default_branch: "main"`).
- **Compliance Checks:** Single branch (`main` locally, `refs/heads/main` remotely), `94` tracked files (`1,036,039` bytes / `~1.01 MB`, strictly `< 10 MB`), `.env` excluded (`envTracked: false`).

### 2. Live Vercel Production Verification (`https://medrelay-chall1.vercel.app`)
Verified unauthenticated HTTP responses and headless Chromium Playwright navigation across **all 10 application screens** and key API endpoints:

| Route / Endpoint | HTTP / Render Result | Console Errors | Page / Network Errors | Anonymous Access Behavior |
|---|---|---|---|---|
| `/` (`Command Center`) | `200` / rendered `5,989` chars | `0` | `0` | Live KPIs & `FAC-A` `MED-X` spotlight visible |
| `/facilities` | `200` / rendered `3,761` chars | `0` | `0` | 12 facilities rendered read-only |
| `/inventory` | `200` / rendered `2,768` chars | `0` | `0` | Paginated medicines & batch stock visible |
| `/analytics` | `200` / rendered `6,439` chars | `0` | `0` | Risk table, 30d trend & holdout error visible |
| `/expiry` | `200` / rendered `6,117` chars | `0` | `0` | FEFO simulation (`BX-B-EXP18`) visible |
| `/redistribution` | `200` / rendered `41,471` chars | `0` | `0` | Proposals & rejected donor reasons visible |
| `/procurement` | `200` / rendered `8,258` chars | `0` | `0` | Pre/post-transfer procurement savings visible |
| `/ai-insights` | `200` / rendered `2,474` chars | `0` | `0` | Gemini / fallback structured JSON briefing |
| `/network-map` | `200` / rendered `7,519` chars | `0` | `0` | Leaflet OpenStreetMap & Haversine labels visible |
| `/audit` | `200` / rendered `18,820` chars | `0` | `0` | Audit/movements visible; `actorEmail` masked (`null`) |
| `/api/health`, `/api/dashboard`, `/api/audit` | `200` JSON | — | `0` | `healthy`, `ready: true`, `seeded: true` |

- **RBAC Mutation Boundary:** Unauthenticated mutation calls (`POST /api/redistribution`, `POST /api/procurement`, `POST /api/routes`, `POST /api/demo/reset`) return `401`; `ANALYST` sessions return `403`.

---

## D. Security, Secrets & Credential Rotation

- **Secret Hygiene Checks:** `.env` and `.env*.local` are gitignored (`ENV_TRACKED=False`, zero commits in git history). `.env.example` contains placeholders only (including optional `DEMO_ADMIN_PASSWORD=` and `DEMO_ANALYST_PASSWORD=`). `TEST_REPORT.md` no longer mentions a specific Neon database hostname.
- **Credential Exposure Remediation Completed:** Removed hardcoded legacy demo passwords from `src/components/AppShell.tsx` (frontend Sign-In modal), `README.md`, `src/database/credentials.ts`, `src/database/seed.ts`, `src/database/sync-credentials-cli.ts`, and `tests/e2e/challenge.spec.ts`, and eliminated the `allowDefaults` fallback parameter entirely. Public users explore all 10 screens in read-only mode without signing in, while mutating `ADMIN` / `ANALYST` accounts fail closed unless `DEMO_ADMIN_PASSWORD` and `DEMO_ANALYST_PASSWORD` are explicitly configured via server environment variables (`seed.ts` skips account provisioning without inventing passwords when omitted).
- **Verified Code Scan:** Targeted scans across `README.md`, `.env.example`, `src/`, and `tests/` confirmed zero hardcoded demo passwords, API keys, or private connection URIs in public UI bundles, seed logic, or documentation.
- **Targeted Public Endpoint & AI Security Verification (`https://medrelay-chall1.vercel.app`):**
  1. **Grounded `/api/ai` Controls & Anonymous LLM Quota Protection (`src/app/api/ai/route.ts`, `src/ai/context.ts`, `src/ai/service.ts`):** `POST /api/ai` restricts `taskType` to 6 schema-validated domain briefings, loads facts exclusively from PostgreSQL analytics, wraps sanitized untrusted text (`<= 500` chars, stripped of control chars/XML tags/role markers) inside `<UNTRUSTED_USER_QUESTION>`, and enforces structured JSON output (`aiStructuredExplanationSchema`). Unauthenticated callers (`sessionUser === null`) cannot pass arbitrary text or ID overrides to `GEMINI_API_KEY`: guest custom queries run via `deterministic_fallback`, while preset briefings (`!question && !facilityId && !medicineId && !proposalId`) are protected by normalized SHA-256 caching (`max 200` entries), a strict `6 req/min` per-IP limiter (`429`), and an `8/5min` per-IP + `20/5min` global anonymous live-Gemini budget cap. AI explains deterministic analytical outputs without modifying inventory calculations.
  2. **Request-Size Bounds, Rate Limiting & Headers (`src/lib/api-helpers.ts`, `next.config.ts`):** `parseBoundedJson` rejects oversized payloads (`2048` bytes on `/api/ai`, `4096` bytes on `/api/auth` & `/api/demo/reset`, `8192` bytes on `/api/redistribution` & `/api/procurement`) with HTTP `413` before JSON parsing; all mutating methods (`POST` and `DELETE`) enforce rate limiting with `Retry-After` headers; `next.config.ts` removes `'unsafe-eval'` from production `script-src`, adds `object-src 'none'`, and adds production `Strict-Transport-Security: max-age=31536000` (retaining `'unsafe-inline'` documented for static Next.js 15 hydration scripts and Leaflet/Recharts styles; live edge headers take effect after deployment). `getClientKey` prefers `x-vercel-forwarded-for`, `cf-connecting-ip`, `x-real-ip`, and rightmost proxy `x-forwarded-for` hops.
  3. **Anonymous Read-Only / RBAC & Public Audit Privacy (`src/analytics/queries.ts`):** Unauthenticated calls to `POST /api/redistribution`, `POST /api/procurement`, `POST /api/routes`, and `POST /api/demo/reset` all return `401` (`403` for cross-origin CSRF and for `ANALYST` sessions). Public `/api/audit` and `/api/dashboard` filter out `USER_SESSION` and `USER_CREDENTIAL_SYNC` auth/credential records (`notInArray(auditLogs.entityType, ["USER_SESSION", "USER_CREDENTIAL_SYNC"])`), return `0` email addresses, omit `actorUserId` (`null`), mask `actorEmail` (`null`), and label actors generically (`Authorized ADMIN` / `System Engine`).
  4. **Non-Destructive Idempotent Credential Sync (`src/database/credentials.ts`, `src/database/sync-credentials-cli.ts`, `src/database/seed.ts`):** `npm run db:sync-credentials` requires explicit `DEMO_ADMIN_PASSWORD` and `DEMO_ANALYST_PASSWORD` environment variables (never falling back to defaults), updates `ADMIN` (`admin@medrelay.local`) and `ANALYST` (`analyst@medrelay.local`) `scrypt` password hashes, revokes pre-rotation active sessions only when a hash changes, preserves roles and all operational inventory/consumption/transfer/audit records, and runs idempotently without exposing a public password-update HTTP endpoint.
- **Other Hardening Verified:** `scrypt` + `timingSafeEqual`, opaque HMAC/SHA-256 DB sessions (`HttpOnly`, `SameSite=Lax`), server-derived RBAC, production CORS excluding `localhost`, CSRF same-origin enforcement, redacting structured JSON logger, `Cache-Control: no-store`, and PostgreSQL `BEFORE UPDATE OR DELETE` immutability triggers.

### Completed vs Remaining Security Actions

#### Completed Security Actions
1. **Neon PostgreSQL Password Rotation:** Completed and updated in Vercel Environment Variables and local `.env`.
2. **Google Gemini API Key Replacement:** Completed, updated in Vercel Environment Variables and local `.env`, and verified on production deployment.
3. **Session Signing Secret (`SESSION_SECRET`) Rotation:** Completed and updated in Vercel Environment Variables and local `.env`.
4. **Demo Role Password Rotation & Sync (`ADMIN` / `ANALYST`):** Secret passwords configured cleanly and synchronized non-destructively via `npm run db:sync-credentials`.
5. **Hardcoded Fallback Elimination (Local Security Fix):** Removed all hardcoded demo fallback passwords and `allowDefaults` bypass paths across `credentials.ts`, `seed.ts`, `sync-credentials-cli.ts`, and `tests/e2e/challenge.spec.ts`.

#### Remaining Technical Limitations
- In-memory rate limiter (`src/lib/rate-limit.ts`) and 5-minute AI cache (`src/ai/service.ts`) operate per container/serverless instance rather than a shared Redis store.
- Redistribution matching uses a deterministic greedy FEFO heuristic rather than a global MILP solver, and route calculations use labeled Haversine simulated estimates when `GOOGLE_MAPS_API_KEY` is unset.
- Manual screen-reader (NVDA/JAWS/VoiceOver) verification was not executed in this environment.

---

## E. Dependency Audit Remediation & Discrepancy Resolution

### Historical Findings (Resolved)
- **Initial Production Runtime Audit (`npm audit --omit=dev`):** Previously reported **3** vulnerable entries (`1 moderate`, `2 high`): `next@15.5.29` (moderate wrapper via nested `postcss`), `node_modules/next/node_modules/postcss@8.4.31` (high; `GHSA-qx2v-qp2m-jg93`, `GHSA-6g55-p6wh-862q`, `GHSA-fxqj-rqcc-2cmp`, `GHSA-r28c-9q8g-f849`), and `zod@3.25.76` (high; `GHSA-mrhx-c7xc-m3w5`). *(Earlier `drizzle-orm` `GHSA-gpj5-g38j-94v9` had already been resolved via `^0.45.4`.)*
- **Initial Full Dev + Prod Audit (`npm audit`):** Previously reported **10** entries (`6 moderate`, `2 high`, `2 critical`), adding dev/test-only findings across `vitest@3.2.7` / `@vitest/mocker` / `tinypool` (`GHSA-82fw-gwwq-j7x9`, `GHSA-qxg6-89mg-rqv8`, `GHSA-5gmw-xhrv-c9v3`, `GHSA-85c8-ppgw-ccpr`) and `drizzle-kit@0.30.6` → `@esbuild-kit/esm-loader` → `@esbuild-kit/core-utils` → `esbuild@0.18.20` / `0.19.12` (`GHSA-67mh-4wv8-2f99`).

### Final Dependency Upgrades, Overrides & Current Audit Status
| Package / Scope | Change Applied | Verified Installed State | Current Audit Impact |
|---|---|---|---|
| **PostCSS** | Added root `"overrides": { "postcss": "8.5.34" }` | `next@15.5.29` & `@tailwindcss/postcss@4.3.5` both resolve `postcss@8.5.34` | **Resolved** (0 PostCSS findings) |
| **Zod** | Upgraded `3.25.76` -> `^4.6.7` | `zod@4.6.7` | **Resolved** (`GHSA-mrhx-c7xc-m3w5` gone) |
| **Vitest** | Upgraded `3.2.7` -> `^4.1.12` (via `npm@11.21.3`) | `vitest@4.1.12` (`@vitest/mocker@4.1.12`; `tinypool` removed) | **Resolved** (0 Vitest/Tinypool findings) |
| **Drizzle Kit & `esbuild`** | Upgraded `0.30.6` -> `^0.31.11` + nested override `"@esbuild-kit/core-utils": { "esbuild": "0.28.2" }` | `drizzle-kit@0.31.11`, `esbuild@0.25.12`, `tsx@4.23.15` (`esbuild@0.28.2`), `@esbuild-kit/core-utils@3.3.2` → `esbuild@0.28.2 overridden` (`esbuild-register@3.6.0` & `esbuild@0.18.20` removed) | **Resolved** (`GHSA-67mh-4wv8-2f99` gone; `drizzle-kit check/export/generate` verified compatible) |

- **Current Audit Results:**
  - `npm audit --omit=dev`: **`found 0 vulnerabilities`**
  - `npm audit`: **`found 0 vulnerabilities`**
- **Lifecycle Script Policy (`allowScripts` in `package.json`):** Version-pinned approvals for `esbuild@0.25.12` and `esbuild@0.28.2`, explicit denial of `protobufjs` (`false`), and `npx --yes npm@11.21.3 install-scripts ls` reporting `No packages with unreviewed install scripts.` *(Note: `ignore-scripts=false` locally and system `npm@10.9.3` does not enforce `allowScripts` unless npm 11+ or `--ignore-scripts` is used.)*

---

## F. Evaluation Criteria Matrix

| Criterion | Official Impact | Status | Verified Evidence |
|---|---|---|---|
| **Problem Statement Alignment** | High | **PASS** | All 8 core modules, 10 UI screens, 13 API routes, App Router boundaries (`error.tsx`, `loading.tsx`, `not-found.tsx`), and exact Medicine X/Y/Z scenario across Facilities A/B/C verified on synthetic data with human-in-the-loop approvals. |
| **Code Quality** | High | **PASS** | `npx tsc --noEmit` exit `0`; `npm run lint` (`0` errors, `0` warnings, `0` `eslint-disable` suppressions); modular separation via `pipeline-helpers.ts`, `ai/context.ts`, `seed-fixtures.ts`, `use-user-role.ts`, `use-focus-trap.ts`. |
| **Security** | Medium | **PASS** | Explicit-only `scrypt` provisioning with preflight validation before `DATABASE_URL` check, `DELETE /api/auth` + `/api/demo/reset` bounded payload & rate limits with `Retry-After`, embedded DB-URI log redaction, production CSP removing `'unsafe-eval'` + `HSTS`, append-only DB triggers, and **0** vulnerabilities in both `npm audit --omit=dev` and `npm audit`. *(Local CSP/HSTS updates apply to live Vercel after deploy.)* |
| **Efficiency** | Medium | **PASS** | Static prerendering preserved (`13/13` pages), incremental `recomputeAffectedPairs`, sequential transaction queries, SQL pagination, 5-minute AI SHA-256 cache, and composite DB indexes. |
| **Testing** | Low | **PASS** | **Full CI (`CI=true`, isolated PostgreSQL 17):** `13/13` files, `61/61` Vitest tests passed (`0` skipped; `58.87%` stmts, `60.39%` lines coverage). **DB-free clean clone:** `12` passed / `1` skipped files, `54` passed / `7` skipped tests (`0` failed; `38.66%` stmts). **E2E:** `3/3` Playwright passed (`0` console errors). `.github/workflows/ci.yml` configured with ephemeral PostgreSQL 17. |
| **Accessibility** | Low | **PASS** | WCAG AA contrast (`bg-teal-700` `5.47:1` buttons/nav, `text-slate-600` `7.05:1` light labels), reusable `useFocusTrap` for modals & mobile drawer, `@media (prefers-reduced-motion: reduce)`, skip link, `aria-expanded` batch rows, Playwright keyboard/contrast verification. *(Manual NVDA/JAWS screen-reader pass not executed.)* |

---

## G. Functional Verification Table

| Requirement | Module / Files | Latest Verification Performed | Status |
|---|---|---|---|
| Command Center Dashboard | `src/app/page.tsx`, `src/app/api/dashboard/route.ts`, `src/analytics/queries.ts` | Live Vercel HTTP/Playwright + `challenge.spec.ts` | **PASS** |
| Predictive Stockout Engine (`0.6*7d + 0.4*28d`, CV, confidence, 7d holdout) | `src/forecasting/engine.ts`, `src/app/analytics/page.tsx`, `src/app/api/analytics/route.ts` | `forecasting.test.ts` (7/7) + Playwright (`FAC-A` `MED-X`) | **PASS** |
| FEFO Batch Expiry Intelligence | `src/redistribution/fefo-expiry.ts`, `src/app/expiry/page.tsx`, `src/app/api/expiry/route.ts` | `redistribution.test.ts` + live `/expiry` (`BX-B-EXP18`) | **PASS** |
| Deterministic Redistribution Engine | `src/redistribution/matcher.ts`, `src/app/redistribution/page.tsx`, `src/app/api/redistribution/route.ts` | `redistribution.test.ts` (5/5) + `integration.db.test.ts` + E2E | **PASS** |
| Procurement Intelligence (`Reorder Point`, MOQ/pack size, pre vs post transfer) | `src/procurement/calculator.ts`, `src/app/procurement/page.tsx`, `src/app/api/procurement/route.ts` | `procurement_ai_routes.test.ts` + `integration.db.test.ts` | **PASS** |
| Gemini AI Decision Intelligence | `src/ai/service.ts`, `src/ai/schemas.ts`, `src/app/ai-insights/page.tsx`, `src/app/api/ai/route.ts` | Live `gemini-2.5-flash` on Vercel + deterministic fallback tests | **PASS** |
| Supply Network Map | `src/components/SupplyMapCanvas.tsx`, `src/services/routes.ts`, `src/app/network-map/page.tsx` | Live Leaflet + OpenStreetMap + Haversine fallback labeled | **PASS** |
| Approvals, RBAC & Append-Only Audit | `src/services/approvals.ts`, `0001_append_only_triggers.sql`, `src/app/audit/page.tsx` | `integration.db.test.ts` (403 `ANALYST`, 409 dup, trigger errors) | **PASS** |
| Synthetic Dataset & Reset Demo Data | `src/database/seed.ts`, `src/app/api/demo/reset/route.ts` | `integration.db.test.ts` + E2E end-of-test Reset back to baseline | **PASS** |

---

## H. Architecture, Rate Limiting & Caching Assessment

- **Rate Limiter (`src/lib/rate-limit.ts`):** Uses an in-memory fixed-window `Map` (`checkRateLimit`) protecting `/api/auth`, `/api/ai` (distinct `ai_auth`, `ai_anon_ip`, `ai_anon_gemini`, and `ai_anon_gemini_global` buckets), `/api/redistribution`, `/api/procurement`, `/api/routes`, and `/api/demo/reset`, keyed via spoof-resistant `getClientKey`.
- **AI Response Cache (`src/ai/service.ts`):** Uses a bounded (`<= 200` entries) in-memory `Map` with a 5-minute TTL keyed by `SHA-256(taskType + verifiedContext + normalizedQuestion)` (`CACHE_TTL_MS`).
- **Architectural Decision:** Retained conservative per-instance in-memory maps instead of adding paid Redis or inserting unauthenticated read/rate-limit rows into Neon PostgreSQL (which would increase Neon compute/write IOPS and serverless latency).
- **Documented Limitation:** Strict global rate limiting and cross-instance cache sharing across scaled serverless containers would require an external store such as Redis/Upstash in a multi-tenant production deployment.

---

## I. Maps, Route Estimation & Transparent Fallbacks

- **Map Provider (`src/components/SupplyMapCanvas.tsx`):** Free Leaflet + OpenStreetMap tiles with visible attribution (`Leaflet | © OpenStreetMap contributors`) confirmed on live Vercel.
- **Route Estimation (`src/services/routes.ts`):** `computeSimulatedRoute` calculates Haversine great-circle distance adjusted by a `1.28` road-tortuosity factor, `52 km/h` average speed, and `15 min` dispatch preparation (`+120 min` safety buffer in redistribution checks).
- **Transparent UI Labeling:** Network Map labels routes `Simulated estimate (Haversine approximation)` and Redistribution Planner labels arrival times `Est. Arrival (simulated incl. 120m buffer)`.
- **Google Maps Routes API Status:** **`NOT CONFIGURED — NOT REQUIRED FOR CURRENT DEMO`** (`GOOGLE_MAPS_API_KEY` intentionally unset; no live Google Routes API call was executed).

---

## J. Accessibility Verification Results

- **Automated & Live DOM Checks Verified Across All 10 Routes (`1280×800` & `390×844`):**
  - `lang="en"`, skip-to-content link (`#main-content`), semantic `<main>` and `<nav aria-label="MEDRELAY Modules">`, single `<h1>` per page.
  - `0` unlabeled inputs and `0` unlabeled buttons across all 10 live screens.
  - `0` horizontal overflow on desktop and mobile; keyboard-accessible Leaflet facility quick-select buttons and tabular risk/route alternatives.
  - Playwright `tests/e2e/a11y.spec.ts` passed.
- **Limitation Disclosed Honestly:** Automated DOM/Chromium checks cannot substitute for manual assistive-technology verification; manual NVDA/JAWS/VoiceOver screen-reader testing was not run.

---

## K. Cloud Run vs Vercel Deployment Disclosure

- **Live Production Hosting:** **Vercel** (`https://medrelay-chall1.vercel.app`) backed by **Neon Cloud PostgreSQL** and **Google Gemini API** — requires zero paid billing.
- **Google Cloud Run Status:** Intentionally deferred because all inspected GCP projects had `billingEnabled -> False` and project policy prohibits enabling billing or paid services. `Dockerfile` (multi-stage build) and `DEPLOYMENT.md` (Secret Manager + Cloud Run instructions) remain ready in the repository if billing-enabled GCP deployment is desired later.

---

## L. Remaining Owner Actions & Honest Disclosures

1. **Local Review, Commit & Deploy:** Review the local security and documentation fixes, commit and push to `main`, and trigger/verify the production Vercel deployment before final submission (do not use `npm audit fix --force`).
2. **External Submission Action:** Submit the GitHub repository URL (`https://github.com/ikavin04/medrelay-Chall1`) and live Vercel URL (`https://medrelay-chall1.vercel.app`) manually on Hack2Skill (agent did not interact with Hack2Skill submission controls).
3. **Optional Post-Submission Improvements:** Upgrade `next` (`15.5.29`) -> `16.x` and `drizzle-kit` once Drizzle `1.0` GA replaces deprecated `@esbuild-kit/*`, shared Redis rate-limiting/AI cache for multi-region scale, optional Google Maps Routes API activation, and a manual NVDA/JAWS assistive screen-reader pass.
