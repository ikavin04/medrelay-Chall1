# MEDRELAY System Architecture

## 1. Layered Modular Design (`src/`)
```text
src/
├── app/            # 10 Next.js App Router UI screens + 13 Zod-validated API routes (/api/*)
├── components/     # Accessible UI shell, RBAC sign-in dialog, Recharts graphs, SVG network map
├── lib/            # Env diagnostics, redacting logger, security/CORS, rate limiter, auth/RBAC, inventory/currency helpers
├── services/       # Supply pipeline orchestrator, transactional approvals, Google Routes API + Haversine fallback
├── analytics/      # Shared DB read queries powering all 10 screens without N+1 queries
├── forecasting/    # Modular 7d/28d weighted demand forecaster, variability CV, confidence, holdout backtest
├── redistribution/ # FEFO batch expiry simulator + deterministic greedy constraint-checked matcher
├── procurement/    # Lead-time demand, safety stock, MOQ/pack rounding, without vs after transfer split
├── ai/             # Official @google/genai client, prompt-injection delimiter guard, Zod validation, fallback
├── database/       # 15-table Drizzle PostgreSQL schema, lazy pool, SQL migrations + triggers, deterministic seeder
├── validation/     # Shared Zod input/query/decision schemas
└── tests/          # Vitest unit & live PostgreSQL integration test suites
```

## 2. Database Schema & Invariants (`src/database/schema.ts`)
15 PostgreSQL tables with foreign keys, unique constraints, composite indexes, and `CHECK` constraints:
- **Auth & Ledger**: `users`, `sessions`, `audit_logs`, `inventory_movements`
  - Migration `0001_append_only_triggers.sql` enforces PostgreSQL `BEFORE UPDATE OR DELETE` immutability triggers on `audit_logs` (always blocked) and `inventory_movements` (updates always blocked; deletes blocked outside authorized `medrelay.demo_reset_active = 'on'` reset transactions).
- **Master & Telemetry**: `facilities`, `medicines`, `suppliers`, `inventory_batches`, `consumption_records`, `route_estimates`
  - `inventory_batches` explicitly tracks `on_hand_quantity`, `reserved_quantity`, and `confirmed_incoming_quantity` (`usable = on_hand - reserved`, enforced via `CHECK (reserved_quantity <= on_hand_quantity)`), plus batch lineage (`origin_batch_id`, `strength`, `formulation`, `storage_requirement`, `expiry_date`).
- **Intelligence & Workflow**: `stockout_predictions`, `expiry_predictions`, `transfer_proposals`, `transfer_allocations`, `procurement_recommendations`
  - Monetary amounts use currency-neutral numeric columns (`unit_cost`, `unit_price`, `potential_wastage_value`, `estimated_cost_without_transfer`, `estimated_cost_after_transfer`) paired with configurable `currency_code` (default `INR`).

## 3. Core Algorithms & Boundaries
- **Forecasting (`src/forecasting/engine.ts`)**: `0.6 * avg7d + 0.4 * avg28d` behind a `ForecastStrategy` interface, handling zero demand safely (`daysOfCoverage = null`, no misleading stockout date), insufficient history, variability CV, sudden spikes, and trailing 7-day holdout error (`MAE`, `RMSE`, `MAPE`, `Bias`).
- **FEFO & Redistribution (`src/redistribution/`)**: Simulates sequential consumption across FEFO-sorted batches before expiry, checks exact medicine identity/strength/formulation, destination cold-chain capability, donor 14-day/safety reserve, route ETA + 120-min handling buffer < destination stockout deadline, transit shelf life, and destination consumption before expiry. Uses soft allocations so pending proposals never double-allocate donor inventory.
- **Procurement (`src/procurement/calculator.ts`)**: Computes `Reorder Point = ceil(Lead-Time Demand) + Safety Stock`, separates `Without Transfer` vs `After Transfer` using pending redistribution units while preventing double-counting after approval, and enforces supplier `MOQ` + `pack_size` rounding.
- **Approvals (`src/services/approvals.ts`)**: Server-side `ADMIN` RBAC check -> idempotency key lookup -> `SELECT ... FOR UPDATE` row locking on proposal & source batches -> donor reserve & destination demand revalidation -> atomic `transfer_out`/`transfer_in` ledger entries -> batch creation preserving lineage -> full pipeline recalculation -> immutable `audit_logs` write.
