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
- **Credential Exposure Remediation Applied:** Removed hardcoded `MedRelayAdmin!2026` and `MedRelayAnalyst!2026` credentials from `src/components/AppShell.tsx` (frontend Sign-In modal) and `README.md`. Public users inspect all 10 screens without logging in, while mutating role accounts are provisioned via environment variables (`DEMO_ADMIN_PASSWORD` / `DEMO_ANALYST_PASSWORD`).
- **Verified Code Scan:** Targeted scans across `README.md`, `.env.example`, `src/app/`, and `src/components/` confirmed zero embedded passwords, API keys, or private connection URIs in public UI bundles or documentation.
- **Targeted Public Endpoint & AI Security Verification (`https://medrelay-chall1.vercel.app`):**
  1. **Grounded `/api/ai` Controls & Anonymous LLM Quota Protection (`src/app/api/ai/route.ts`, `src/ai/service.ts`):** `POST /api/ai` restricts `taskType` to 6 schema-validated domain briefings, loads facts exclusively from PostgreSQL analytics, wraps sanitized untrusted text (`<= 500` chars, stripped of control chars/XML tags/role markers) inside `<UNTRUSTED_USER_QUESTION>`, and enforces structured JSON output (`aiStructuredExplanationSchema`). Unauthenticated callers (`sessionUser === null`) cannot pass arbitrary text or ID overrides to `GEMINI_API_KEY`: guest custom queries run via `deterministic_fallback`, while preset briefings (`!question && !facilityId && !medicineId && !proposalId`) are protected by normalized SHA-256 caching (`max 200` entries), a strict `6 req/min` per-IP limiter (`429`), and an `8/5min` per-IP + `20/5min` global anonymous live-Gemini budget cap.
  2. **Request-Size Bounds & Anti-Spoof Rate Limiting (`src/lib/api-helpers.ts`, `src/app/api/auth/route.ts`):** `parseBoundedJson(..., 4096)` rejects payloads `> 4096` bytes with HTTP `413` before JSON parsing; `getClientKey` prefers `x-vercel-forwarded-for`, `cf-connecting-ip`, `x-real-ip`, and rightmost proxy `x-forwarded-for` hops. Live Vercel probes confirmed `413` on oversized JSON, `400` on invalid `taskType`, `deterministic_fallback` (`200`) on anonymous prompt-override text, and `429` after rate exhaustion even with rotating `X-Forwarded-For` headers.
  3. **Anonymous Read-Only / RBAC & Public Audit Privacy (`src/analytics/queries.ts`):** Unauthenticated calls to `POST /api/redistribution`, `POST /api/procurement`, `POST /api/routes`, and `POST /api/demo/reset` all returned `401` live (`403` verified for `ANALYST` in tests). Public `/api/audit` and `/api/dashboard` filter out `USER_SESSION` auth records (`ne(auditLogs.entityType, "USER_SESSION")`), return `0` email addresses, omit `actorUserId` (`null`), mask `actorEmail` (`null`), and label actors generically (`Authorized ADMIN` / `System Engine`).
- **Other Hardening Verified:** `scrypt` + `timingSafeEqual`, opaque HMAC/SHA-256 DB sessions (`HttpOnly`, `SameSite=Lax`), server-derived RBAC, production CORS excluding `localhost`, CSRF same-origin enforcement, redacting structured JSON logger, `Cache-Control: no-store`, and PostgreSQL `BEFORE UPDATE OR DELETE` immutability triggers.

> ### **`USER ACTION REQUIRED — CREDENTIAL ROTATION`**
> Any credentials or connection strings pasted or shared during setup sessions cannot be rotated autonomously by the agent without provider account authentication. Before long-term public exposure, perform these rotations manually:
> 1. **Neon PostgreSQL Password:** Open the Neon Console -> Roles/Settings, reset the database role password, and update `DATABASE_URL` in Vercel **Project Settings -> Environment Variables** and local `.env`.
> 2. **Google Gemini API Key:** Revoke/delete the shared `GEMINI_API_KEY` in Google AI Studio / Google Cloud Console, create a new restricted key, and update Vercel Environment Variables + local `.env`.
> 3. **Session Signing Secret:** Generate a fresh secret (`openssl rand -hex 32`) and update `SESSION_SECRET` in Vercel Environment Variables + local `.env`.
> 4. **Live Demo Role Passwords:** Set custom secret `DEMO_ADMIN_PASSWORD` and `DEMO_ANALYST_PASSWORD` environment variables in Vercel and re-run `"Reset Demo Data"` (or `npm run db:seed`) so deployed accounts do not retain default development seed passwords.
> 5. **Redeploy Vercel:** Trigger a production redeploy in Vercel after updating Environment Variables so active serverless instances pick up all rotated values.

---

## E. Dependency Audit Remediation & Discrepancy Resolution

### Resolution of Prior `npm audit --omit=dev` Count Discrepancy
The prior audit noted `3` production vulnerabilities while naming only 2 dependency groups because npm counts **each affected package entry** in `node_modules` individually rather than grouping transitive relationships:

| Metric Scope | Command | Exact Count | Exact Package Nodes & Advisories |
|---|---|---|---|
| **Production runtime** | `npm audit --omit=dev` | **3** (`1 moderate, 2 high`) | 1. `next@15.5.29` (**moderate** indirect wrapper via `postcss`)<br>2. `node_modules/next/node_modules/postcss@8.4.31` (**high**; advisories `GHSA-qx2v-qp2m-jg93`, `GHSA-6g55-p6wh-862q`, `GHSA-fxqj-rqcc-2cmp`, `GHSA-r28c-9q8g-f849`)<br>3. `zod@3.25.76` (**high**; advisory `GHSA-mrhx-c7xc-m3w5` `<4.6.6` oversized collection memory exhaustion) |
| **Full dev + prod tree** | `npm audit` | **10** (`6 moderate, 2 high, 2 critical`) | Adds 7 **dev/test-only** items (`vitest`, `@vitest/mocker`, `tinypool`, `drizzle-kit`, `esbuild`, `@esbuild-kit/core-utils`, `@esbuild-kit/esm-loader`) excluded from production builds (`--omit=dev`). |

### Remediation & Risk Assessment
- `drizzle-orm` was previously upgraded to `^0.45.4`, resolving `GHSA-gpj5-g38j-94v9`.
- `@tailwindcss/postcss@4.3.5` and `vite@7.3.8` already resolve patched `postcss@8.5.34`.
- The remaining 2 root upgrade paths (`next@16.5.0` and `zod@4.6.7`) are **semver-major breaking upgrades** deferred cleanly to preserve verified Next 15 / Zod 3 stability.
- **Compensating Controls Verified:** PostCSS inside `next` only processes static repository CSS at build time (never untrusted user CSS); `zod` input validation enforces tight `.max()` collection/string limits across `src/validation/schemas.ts` and `src/ai/schemas.ts`, backed by API rate limiting and Next.js request limits.

---

## F. Evaluation Criteria Matrix

| Criterion | Official Impact | Status | Verified Evidence |
|---|---|---|---|
| **Problem Statement Alignment** | High | **PASS** | All 8 core modules, 10 UI screens, 13 API routes, 15 DB tables, and exact Medicine X/Y/Z scenario across Facilities A/B/C verified against Neon PostgreSQL and Gemini 2.5 Flash. |
| **Code Quality** | High | **PASS** | `npm run typecheck` (`tsc --noEmit`) exit `0`; `npm run lint` (`eslint .`) exit `0`; clean separation of `forecasting/`, `redistribution/`, `procurement/`, `analytics/`, `ai/`, `services/`, `app/`. |
| **Security** | Medium | **PASS** | `scrypt` hashing, HMAC/SHA-256 sessions, server-derived RBAC, CSRF origin checks, production CORS, `actorEmail` masking, append-only DB triggers, and removed hardcoded demo credentials from UI/README. |
| **Efficiency** | Medium | **PASS** | Incremental `recomputeAffectedPairs` on approvals/rejections, SQL `.limit()/.offset()` audit pagination, $O(N+M)$ `Map` grouping, 5-minute AI SHA-256 cache, composite DB indexes. |
| **Testing** | Low | **PASS** | Latest run after final code edits: **10 files, 45/45 Vitest tests passed** (`157.94s`, incl. `6/6` in `security_audit.test.ts`), **3/3 Playwright E2E specs passed** (`1.9m`), `npm run build` passed (`13` routes), clean-clone `npm ci && typecheck && build` verified, plus live Vercel security probes passed. |
| **Accessibility** | Low | **PASS** | Skip link, visible focus states, semantic landmarks across all 10 routes, 0 unlabeled inputs/buttons on live Vercel, desktop & mobile (`390×844`) zero overflow, tabular chart/map alternatives. *(Manual NVDA/JAWS screen-reader pass not executed.)* |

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

## L. Remaining Manual Actions & Honest Disclosures

1. **Manual Credential Rotation Required:** Rotate shared Neon DB password, Gemini API key, `SESSION_SECRET`, and configure secret `DEMO_ADMIN_PASSWORD` / `DEMO_ANALYST_PASSWORD` in Vercel per Section D.
2. **External Submission Action:** Submit the GitHub repository URL (`https://github.com/ikavin04/medrelay-Chall1`) and live Vercel URL (`https://medrelay-chall1.vercel.app`) manually on Hack2Skill (agent intentionally did not interact with Hack2Skill submission controls).
3. **Optional Post-Submission Improvements:** Semver-major upgrades to `next@16.5.0` and `zod@4.6.7`, shared Redis rate-limiting/AI cache for multi-region scale, optional Google Maps Routes API activation, and a manual NVDA/JAWS assistive screen-reader pass.
