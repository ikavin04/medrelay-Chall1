# MEDRELAY — Predictive Healthcare Supply Intelligence Network

- **Live Deployed Application:** https://medrelay-chall1.vercel.app
- **Public GitHub Repository:** https://github.com/ikavin04/medrelay-Chall1

> **SYNTHETIC DATA NOTICE**: MEDRELAY is a Hack2Skill PromptWars demonstration platform operating exclusively on simulated healthcare inventory data. No real patient records, physical medicine transfers, or real supplier procurement orders occur. All transfer and procurement decisions require authorized human administrator approval.

## Overview
MEDRELAY prevents essential medicine stockouts before they occur by connecting:
1. **Historical Consumption (90-day ledger)** →
2. **Weighted Demand Forecasting (`0.6 × 7d + 0.4 × 28d` + variability CV + confidence tier)** →
3. **FEFO Batch-Level Expiry Intelligence** →
4. **Deterministic Constraint-Checked Redistribution Matching** →
5. **Lead-Time & MOQ/Pack-Size Procurement Planning (Without vs After Transfer)** →
6. **Gemini Structured-JSON Decision Intelligence (with Deterministic Fallback)** →
7. **Supply Network Map (Google Maps Routes API + Haversine Fallback)** →
8. **RBAC-Protected Approval Workflow & Database-Enforced Append-Only Audit Trail**

## Technology Stack
- **Frontend & API**: Next.js 15 App Router, React 19, TypeScript (`strict: true`), Tailwind CSS v4, Recharts, Lucide React
- **Database**: PostgreSQL (Neon-compatible via `pg`) + Drizzle ORM & SQL migrations (`15` tables + append-only PostgreSQL triggers)
- **AI & Maps**: Official `@google/genai` SDK (`gemini-2.5-flash` structured JSON) + Google Maps Routes API v2 (`routes.googleapis.com`), both with transparent deterministic fallbacks
- **Security**: `scrypt` password hashing, opaque HMAC/SHA-256 server-side sessions (`HttpOnly` cookies), server-derived `ADMIN`/`ANALYST` RBAC, Zod validation, rate limiting, CSRF origin checks, restrictive CORS, CSP/security headers
- **Testing & Deployment**: Vitest (unit + PostgreSQL integration), Playwright (E2E), Multi-stage Cloud Run `Dockerfile` + Secret Manager guide

## Local Setup & Run Commands

### 1. Install Dependencies
```bash
npm install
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
```
Seeds **12 facilities**, **48 medicines**, **48 suppliers**, **132 directed routes**, **90 days of daily consumption**, and the exact Challenge Scenario (**Facility A** with **5 units** of **Medicine X** at ~4 days coverage; **Facility B** with **100 units** including near-expiry batch `BX-B-EXP18`).

### 4. Start Application & Run Checks
```bash
npm run dev         # Start Next.js dev server on http://localhost:3000
npm run typecheck   # Strict TypeScript check
npm run lint        # ESLint check
npm run test        # Vitest unit + PostgreSQL integration tests
npm run build       # Production Next.js build
npm run test:e2e    # Playwright end-to-end challenge suite
```

### Synthetic Demo Accounts
- **Administrator (`ADMIN`)**: `admin@medrelay.local` / `MedRelayAdmin!2026`
- **Analyst (`ANALYST`)**: `analyst@medrelay.local` / `MedRelayAnalyst!2026`

## Additional Documentation
- [ARCHITECTURE.md](ARCHITECTURE.md) — Modular design, 15-table schema, invariants, and algorithms
- [DEPLOYMENT.md](DEPLOYMENT.md) — Google Cloud Run & Secret Manager deployment guide
- [EVALUATION_ALIGNMENT.md](EVALUATION_ALIGNMENT.md) — Evaluation criteria matrix with file paths and verified test evidence
- [TEST_REPORT.md](TEST_REPORT.md) — Complete unit, integration, and E2E test execution report
