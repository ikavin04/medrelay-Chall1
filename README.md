# MEDRELAY — Predictive Healthcare Supply Intelligence Network

- **Challenge:** Hack2Skill PromptWars — Challenge 1 (Healthcare Supply Intelligence)
- **Live Deployed Application:** https://medrelay-chall1.vercel.app
- **Public GitHub Repository:** https://github.com/ikavin04/medrelay-Chall1

> **SYNTHETIC DATA NOTICE**: MEDRELAY is a Hack2Skill PromptWars demonstration platform operating exclusively on simulated healthcare inventory data. No real patient records, physical medicine transfers, or real supplier procurement orders occur. All transfer and procurement decisions require authorized human administrator approval.

## Problem Being Solved
Healthcare supply networks frequently experience simultaneous localized medicine stockouts at frontline facilities alongside surplus or near-expiry stock at regional depots—compounded by reactive ordering that ignores supplier lead times, pack sizes, storage/cold-chain compatibility, and transit shelf life. MEDRELAY predicts impending shortages, evaluates batch expiry dynamically against local demand, proposes constraint-verified transfers, and guides lead-time procurement with human-in-the-loop governance.

## Approach & Core Workflow
MEDRELAY connects a single deterministic analytical pipeline backed by PostgreSQL:
1. **Historical Consumption (90-day ledger)** →
2. **Weighted Demand Forecasting**: `(0.6 × 7-day avg) + (0.4 × 28-day avg)`, demand variability (CV), completeness, deterministic confidence tiers, safe zero-demand/insufficient-history handling, and 7-day holdout error backtesting (`MAE`, `RMSE`, `Bias`) →
3. **FEFO Batch-Level Expiry Intelligence**: Simulates First-Expiry, First-Out local consumption before expiry so near-expiry batches consumed on time are not mislabeled as waste →
4. **Deterministic Redistribution Engine**: Matches shortage destinations to surplus donors while checking exact medicine identity/strength/formulation, destination cold-chain capability, donor 14-day/safety reserve, route ETA + 120-minute buffer < stockout deadline, transit expiry, destination consumption before expiry, soft allocations, and explicit candidate rejection reasons →
5. **Procurement Intelligence**: Computes `Reorder Point = ceil(Lead-Time Demand) + Safety Stock`, separating *Without Redistribution* vs *After Redistribution* without double-counting, respecting supplier MOQ & pack-size rounding (default currency `INR`) →
6. **Gemini Decision Intelligence**: Server-side `@google/genai` (`gemini-2.5-flash`) structured JSON explanations grounded strictly in calculated facts, with prompt-injection delimiter isolation and deterministic fallback →
7. **Supply Network Map**: Interactive Leaflet + OpenStreetMap visualization paired with Google Maps Routes API v2 and deterministic Haversine fallback →
8. **RBAC Approvals & Append-Only Audit**: `ADMIN`-only transactional approvals (`FOR UPDATE` row locking + idempotency keys) writing `transfer_out`/`transfer_in` entries to `inventory_movements` and immutable records to `audit_logs` (enforced by PostgreSQL `BEFORE UPDATE OR DELETE` triggers).

## Main Features (10 Screens & 13 APIs)
- **Screens**: Command Center (`/`), Facility Management (`/facilities`), Medicine Inventory (`/inventory`), Predictive Analytics (`/analytics`), Expiry Intelligence (`/expiry`), Redistribution Planner (`/redistribution`), Procurement Planner (`/procurement`), AI Decision Intelligence (`/ai-insights`), Supply Network Map (`/network-map`), and Approval & Audit Center (`/audit`).
- **APIs**: `/api/health`, `/api/auth`, `/api/dashboard`, `/api/facilities`, `/api/medicines`, `/api/analytics`, `/api/expiry`, `/api/redistribution`, `/api/procurement`, `/api/ai`, `/api/routes`, `/api/audit`, and `/api/demo/reset`.

## Technology Stack
- **Frontend & API**: Next.js 15 App Router, React 19, TypeScript (`strict: true`), Tailwind CSS v4, Recharts, Leaflet + OpenStreetMap, Lucide React
- **Database**: PostgreSQL (Neon-compatible via `pg`) + Drizzle ORM & SQL migrations (`15` tables + append-only PostgreSQL triggers)
- **AI & Maps**: Official `@google/genai` SDK (`gemini-2.5-flash` structured JSON) + Google Maps Routes API v2 (`routes.googleapis.com`), both with transparent deterministic fallbacks
- **Security**: `scrypt` password hashing, opaque HMAC/SHA-256 server-side sessions (`HttpOnly` cookies), server-derived `ADMIN`/`ANALYST` RBAC, Zod validation, rate limiting, CSRF origin checks, restrictive CORS, CSP/security headers
- **Testing & Deployment**: Vitest (`@vitest/coverage-v8`, unit + isolated PostgreSQL integration), Playwright (E2E + keyboard/contrast accessibility), GitHub Actions CI with ephemeral PostgreSQL 17 service container, Vercel production hosting, and multi-stage Cloud Run `Dockerfile` + Secret Manager guide

## Assumptions & Known Limitations
- **Greedy Heuristic**: Redistribution uses a transparent, deterministic greedy FEFO heuristic rather than a global MILP solver (modularly replaceable behind `generateRedistributionProposals`).
- **Route Estimation Fallback**: When `GOOGLE_MAPS_API_KEY` is unset, route distances/ETAs use deterministic Haversine road-tortuosity estimates explicitly labeled `Simulated estimate` (not live traffic).
- **Rate Limiter & AI Cache**: Implemented in-memory per serverless/container instance; multi-instance strict global throttling would require an external store such as Redis.
- **Simulated Data Only**: All 12 facilities, 48 medicines, 90-day histories, and challenge scenarios (`FAC-A` Medicine X `5` units at `~4` days coverage vs `FAC-B` `100` units) are synthetic.

## Local Setup & Run Commands

### 1. Clean Installation
```bash
git clone https://github.com/ikavin04/medrelay-Chall1.git
cd medrelay-Chall1
npm ci
```

### 2. Configure Environment
Copy `.env.example` to `.env`:
```bash
cp .env.example .env
```
Required variables:
- `DATABASE_URL`: Neon or local PostgreSQL connection string (`postgresql://...`)
- `SESSION_SECRET`: Random 32+ character string

Optional variables (deterministic local fallbacks activate automatically when omitted):
- `GEMINI_API_KEY`: Google Gemini API key
- `GOOGLE_MAPS_API_KEY`: Google Maps Routes API key
- `DEFAULT_CURRENCY`: `INR` (default), `USD`, or `EUR`
- `ALLOWED_ORIGIN`: Allowed CORS origin (default `http://localhost:3000`)

### 3. Apply Migrations & Seed Synthetic Dataset
```bash
npm run db:migrate
npm run db:seed
npm run db:sync-credentials   # Optional: non-destructively rotate ADMIN/ANALYST scrypt hashes from DEMO_ADMIN_PASSWORD / DEMO_ANALYST_PASSWORD
```

### 4. Start Application & Run Verification Commands
```bash
npm run dev           # Start Next.js dev server on http://localhost:3000
npm run typecheck     # Strict TypeScript check
npm run lint          # ESLint check (0 errors, 0 warnings)
npm run test          # Vitest suite (DB tests skip cleanly when DATABASE_URL is absent locally; enforced when CI=true)
npm run test:coverage # Vitest V8 coverage report & threshold check
npm run build         # Production Next.js build
npm run test:e2e      # Playwright end-to-end & accessibility focus-trap suite
```

### Public Exploration & Role-Based Authentication
- **Public Read-Only Access**: All 10 screens, stockout predictions, FEFO expiry tables, redistribution proposals, procurement models, Gemini AI decision briefings, network map, and masked audit logs can be explored directly on https://medrelay-chall1.vercel.app without signing in.
- **Role-Protected Mutations (RBAC)**: Administrative actions (`POST /api/redistribution`, `POST /api/procurement`, `POST /api/routes`, `POST /api/demo/reset`) enforce server-side `ADMIN` authentication (`scrypt` + `HttpOnly` opaque session cookies). Synthetic accounts (`admin@medrelay.local`, `analyst@medrelay.local`) are provisioned or updated strictly from explicitly configured `DEMO_ADMIN_PASSWORD` and `DEMO_ANALYST_PASSWORD` server environment variables (`npm run db:sync-credentials` fails closed if missing; `npm run db:seed` skips account provisioning without hardcoded fallback passwords when omitted), and credentials are never embedded in public documentation or frontend bundles.

### Quick Evaluator Walkthrough
1. **Command Center (`/`)**: Inspect the **Live Scenario Spotlight** highlighting `FAC-A` **Medicine X** (`5` usable units, `~3.9` days coverage, `CRITICAL` risk) and pending donor proposal from `FAC-B`.
2. **Predictive Analytics (`/analytics`) & Expiry (`/expiry`)**: Filter or click `Inspect` on `FAC-A · MED-X` to review weighted demand (`0.6 × 7d + 0.4 × 28d`), CV, confidence tier, and 7-day holdout `MAE`/`RMSE`, then view FEFO expiry separation (`BX-B-EXP18`).
3. **Redistribution (`/redistribution`), Procurement (`/procurement`) & Network Map (`/network-map`)**: Review constraint-checked donor allocations, post-transfer vs no-transfer savings, and open Leaflet map corridors.
4. **AI Decision Intelligence (`/ai-insights`) & Audit (`/audit`)**: Generate grounded Gemini 2.5 Flash explanations and inspect immutable `BEFORE UPDATE OR DELETE` audit/movement records.

## Additional Documentation
- [ARCHITECTURE.md](ARCHITECTURE.md) — Modular design, 15-table schema, invariants, and algorithms
- [DEPLOYMENT.md](DEPLOYMENT.md) — Google Cloud Run & Secret Manager deployment guide
- [EVALUATION_ALIGNMENT.md](EVALUATION_ALIGNMENT.md) — Evaluation criteria matrix with file paths and verified test evidence
- [TEST_REPORT.md](TEST_REPORT.md) — Complete unit, integration, and E2E test execution report
- [FINAL_SUBMISSION_AUDIT.md](FINAL_SUBMISSION_AUDIT.md) — Mandatory final audit report
