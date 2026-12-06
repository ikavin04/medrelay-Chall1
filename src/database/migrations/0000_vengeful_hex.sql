CREATE TYPE "public"."data_confidence" AS ENUM('high', 'medium', 'low');--> statement-breakpoint
CREATE TYPE "public"."expiry_window" AS ENUM('7d', '30d', 'safe');--> statement-breakpoint
CREATE TYPE "public"."formulation" AS ENUM('tablet', 'capsule', 'vial', 'ampoule', 'syrup', 'inhaler', 'infusion_bag');--> statement-breakpoint
CREATE TYPE "public"."inventory_movement_type" AS ENUM('demo_seed', 'receipt', 'consumption', 'reservation', 'release_reservation', 'transfer_out', 'transfer_in', 'adjustment');--> statement-breakpoint
CREATE TYPE "public"."procurement_status" AS ENUM('recommended', 'draft_generated');--> statement-breakpoint
CREATE TYPE "public"."procurement_urgency" AS ENUM('immediate', 'urgent', 'planned', 'none');--> statement-breakpoint
CREATE TYPE "public"."risk_level" AS ENUM('critical', 'high', 'moderate', 'low');--> statement-breakpoint
CREATE TYPE "public"."route_source" AS ENUM('google_routes_api', 'simulated_fallback');--> statement-breakpoint
CREATE TYPE "public"."storage_requirement" AS ENUM('ambient', 'refrigerated_2_8c', 'frozen_neg20c');--> statement-breakpoint
CREATE TYPE "public"."transfer_status" AS ENUM('pending', 'approved', 'modified', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('ADMIN', 'ANALYST');--> statement-breakpoint
CREATE TABLE "audit_logs" (
	"id" serial PRIMARY KEY NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text NOT NULL,
	"action" text NOT NULL,
	"actor_user_id" integer,
	"actor_role" "user_role",
	"reason" text NOT NULL,
	"previous_state" jsonb,
	"new_state" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "consumption_records" (
	"id" serial PRIMARY KEY NOT NULL,
	"facility_id" integer NOT NULL,
	"medicine_id" integer NOT NULL,
	"consumption_date" date NOT NULL,
	"quantity_consumed" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_consumption_qty_non_neg" CHECK ("consumption_records"."quantity_consumed" >= 0)
);
--> statement-breakpoint
CREATE TABLE "expiry_predictions" (
	"id" serial PRIMARY KEY NOT NULL,
	"batch_id" integer NOT NULL,
	"facility_id" integer NOT NULL,
	"medicine_id" integer NOT NULL,
	"days_to_expiry" integer NOT NULL,
	"expected_consumption_before_expiry" integer NOT NULL,
	"expected_unconsumed_units" integer NOT NULL,
	"potential_wastage_value" numeric(12, 2) NOT NULL,
	"currency_code" text DEFAULT 'INR' NOT NULL,
	"redistribution_eligible_units" integer NOT NULL,
	"risk_window" "expiry_window" NOT NULL,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_expiry_expected_consumed_non_neg" CHECK ("expiry_predictions"."expected_consumption_before_expiry" >= 0),
	CONSTRAINT "chk_expiry_unconsumed_non_neg" CHECK ("expiry_predictions"."expected_unconsumed_units" >= 0),
	CONSTRAINT "chk_expiry_wastage_val_non_neg" CHECK ("expiry_predictions"."potential_wastage_value" >= 0),
	CONSTRAINT "chk_expiry_eligible_non_neg" CHECK ("expiry_predictions"."redistribution_eligible_units" >= 0)
);
--> statement-breakpoint
CREATE TABLE "facilities" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"region" text NOT NULL,
	"facility_type" text NOT NULL,
	"latitude" double precision NOT NULL,
	"longitude" double precision NOT NULL,
	"has_cold_chain" boolean DEFAULT true NOT NULL,
	"storage_capacity_units" integer NOT NULL,
	"contact_role" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_facilities_capacity_non_neg" CHECK ("facilities"."storage_capacity_units" >= 0)
);
--> statement-breakpoint
CREATE TABLE "inventory_batches" (
	"id" serial PRIMARY KEY NOT NULL,
	"batch_number" text NOT NULL,
	"facility_id" integer NOT NULL,
	"medicine_id" integer NOT NULL,
	"origin_batch_id" integer,
	"strength" text NOT NULL,
	"formulation" "formulation" NOT NULL,
	"storage_requirement" "storage_requirement" NOT NULL,
	"on_hand_quantity" integer DEFAULT 0 NOT NULL,
	"reserved_quantity" integer DEFAULT 0 NOT NULL,
	"confirmed_incoming_quantity" integer DEFAULT 0 NOT NULL,
	"expiry_date" date NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_batches_on_hand_non_neg" CHECK ("inventory_batches"."on_hand_quantity" >= 0),
	CONSTRAINT "chk_batches_reserved_non_neg" CHECK ("inventory_batches"."reserved_quantity" >= 0),
	CONSTRAINT "chk_batches_incoming_non_neg" CHECK ("inventory_batches"."confirmed_incoming_quantity" >= 0),
	CONSTRAINT "chk_batches_reserved_lte_on_hand" CHECK ("inventory_batches"."reserved_quantity" <= "inventory_batches"."on_hand_quantity")
);
--> statement-breakpoint
CREATE TABLE "inventory_movements" (
	"id" serial PRIMARY KEY NOT NULL,
	"batch_id" integer NOT NULL,
	"facility_id" integer NOT NULL,
	"medicine_id" integer NOT NULL,
	"movement_type" "inventory_movement_type" NOT NULL,
	"quantity_delta" integer NOT NULL,
	"reserved_delta" integer DEFAULT 0 NOT NULL,
	"incoming_delta" integer DEFAULT 0 NOT NULL,
	"on_hand_after" integer NOT NULL,
	"reserved_after" integer NOT NULL,
	"usable_after" integer NOT NULL,
	"reference_type" text,
	"reference_id" text,
	"actor_user_id" integer,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_movements_on_hand_after_non_neg" CHECK ("inventory_movements"."on_hand_after" >= 0),
	CONSTRAINT "chk_movements_reserved_after_non_neg" CHECK ("inventory_movements"."reserved_after" >= 0),
	CONSTRAINT "chk_movements_usable_after_non_neg" CHECK ("inventory_movements"."usable_after" >= 0),
	CONSTRAINT "chk_movements_reserved_lte_on_hand" CHECK ("inventory_movements"."reserved_after" <= "inventory_movements"."on_hand_after")
);
--> statement-breakpoint
CREATE TABLE "medicines" (
	"id" serial PRIMARY KEY NOT NULL,
	"sku" text NOT NULL,
	"name" text NOT NULL,
	"generic_name" text NOT NULL,
	"strength" text NOT NULL,
	"formulation" "formulation" NOT NULL,
	"storage_requirement" "storage_requirement" DEFAULT 'ambient' NOT NULL,
	"unit_cost" numeric(12, 2) NOT NULL,
	"currency_code" text DEFAULT 'INR' NOT NULL,
	"is_critical_essential" boolean DEFAULT true NOT NULL,
	"default_safety_days" integer DEFAULT 7 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_medicines_unit_cost_non_neg" CHECK ("medicines"."unit_cost" >= 0),
	CONSTRAINT "chk_medicines_safety_days_pos" CHECK ("medicines"."default_safety_days" > 0)
);
--> statement-breakpoint
CREATE TABLE "procurement_recommendations" (
	"id" serial PRIMARY KEY NOT NULL,
	"facility_id" integer NOT NULL,
	"medicine_id" integer NOT NULL,
	"supplier_id" integer NOT NULL,
	"forecast_daily_demand" numeric(12, 4) NOT NULL,
	"lead_time_demand" numeric(12, 2) NOT NULL,
	"safety_stock_units" integer NOT NULL,
	"usable_inventory" integer NOT NULL,
	"confirmed_incoming_units" integer NOT NULL,
	"pending_redistribution_in_units" integer NOT NULL,
	"approved_redistribution_in_units" integer DEFAULT 0 NOT NULL,
	"raw_deficit_without_transfer" integer NOT NULL,
	"raw_deficit_after_transfer" integer NOT NULL,
	"recommended_quantity_without_transfer" integer NOT NULL,
	"recommended_quantity_after_transfer" integer NOT NULL,
	"estimated_cost_without_transfer" numeric(12, 2) NOT NULL,
	"estimated_cost_after_transfer" numeric(12, 2) NOT NULL,
	"currency_code" text DEFAULT 'INR' NOT NULL,
	"urgency" "procurement_urgency" NOT NULL,
	"status" "procurement_status" DEFAULT 'recommended' NOT NULL,
	"draft_reference" text,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_proc_safety_non_neg" CHECK ("procurement_recommendations"."safety_stock_units" >= 0),
	CONSTRAINT "chk_proc_usable_non_neg" CHECK ("procurement_recommendations"."usable_inventory" >= 0),
	CONSTRAINT "chk_proc_incoming_non_neg" CHECK ("procurement_recommendations"."confirmed_incoming_units" >= 0),
	CONSTRAINT "chk_proc_pending_xfer_non_neg" CHECK ("procurement_recommendations"."pending_redistribution_in_units" >= 0),
	CONSTRAINT "chk_proc_approved_xfer_non_neg" CHECK ("procurement_recommendations"."approved_redistribution_in_units" >= 0),
	CONSTRAINT "chk_proc_qty_without_non_neg" CHECK ("procurement_recommendations"."recommended_quantity_without_transfer" >= 0),
	CONSTRAINT "chk_proc_qty_after_non_neg" CHECK ("procurement_recommendations"."recommended_quantity_after_transfer" >= 0)
);
--> statement-breakpoint
CREATE TABLE "route_estimates" (
	"id" serial PRIMARY KEY NOT NULL,
	"origin_facility_id" integer NOT NULL,
	"destination_facility_id" integer NOT NULL,
	"distance_km" numeric(10, 2) NOT NULL,
	"estimated_duration_minutes" integer NOT NULL,
	"source" "route_source" DEFAULT 'simulated_fallback' NOT NULL,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_route_distinct_facilities" CHECK ("route_estimates"."origin_facility_id" <> "route_estimates"."destination_facility_id"),
	CONSTRAINT "chk_route_distance_non_neg" CHECK ("route_estimates"."distance_km" >= 0),
	CONSTRAINT "chk_route_duration_non_neg" CHECK ("route_estimates"."estimated_duration_minutes" >= 0)
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "stockout_predictions" (
	"id" serial PRIMARY KEY NOT NULL,
	"facility_id" integer NOT NULL,
	"medicine_id" integer NOT NULL,
	"avg_7d_demand" numeric(12, 4) NOT NULL,
	"avg_28d_demand" numeric(12, 4) NOT NULL,
	"forecast_daily_demand" numeric(12, 4) NOT NULL,
	"demand_std_dev" numeric(12, 4) DEFAULT '0' NOT NULL,
	"demand_variability_cv" numeric(12, 4) DEFAULT '0' NOT NULL,
	"data_completeness" numeric(5, 4) DEFAULT '0' NOT NULL,
	"observation_count" integer DEFAULT 0 NOT NULL,
	"usable_inventory" integer NOT NULL,
	"days_of_coverage" numeric(10, 2),
	"projected_stockout_date" date,
	"reorder_point" integer NOT NULL,
	"safety_stock_units" integer NOT NULL,
	"risk_level" "risk_level" NOT NULL,
	"data_confidence" "data_confidence" NOT NULL,
	"explanation_factors" jsonb NOT NULL,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_stockout_usable_non_neg" CHECK ("stockout_predictions"."usable_inventory" >= 0),
	CONSTRAINT "chk_stockout_reorder_non_neg" CHECK ("stockout_predictions"."reorder_point" >= 0),
	CONSTRAINT "chk_stockout_safety_non_neg" CHECK ("stockout_predictions"."safety_stock_units" >= 0),
	CONSTRAINT "chk_stockout_obs_non_neg" CHECK ("stockout_predictions"."observation_count" >= 0)
);
--> statement-breakpoint
CREATE TABLE "suppliers" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"medicine_id" integer NOT NULL,
	"lead_time_days" integer NOT NULL,
	"min_order_quantity" integer NOT NULL,
	"pack_size" integer NOT NULL,
	"unit_price" numeric(12, 2) NOT NULL,
	"currency_code" text DEFAULT 'INR' NOT NULL,
	"reliability_score" numeric(5, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_suppliers_lead_time_pos" CHECK ("suppliers"."lead_time_days" > 0),
	CONSTRAINT "chk_suppliers_moq_pos" CHECK ("suppliers"."min_order_quantity" > 0),
	CONSTRAINT "chk_suppliers_pack_size_pos" CHECK ("suppliers"."pack_size" > 0),
	CONSTRAINT "chk_suppliers_unit_price_non_neg" CHECK ("suppliers"."unit_price" >= 0)
);
--> statement-breakpoint
CREATE TABLE "transfer_allocations" (
	"id" serial PRIMARY KEY NOT NULL,
	"transfer_proposal_id" integer NOT NULL,
	"batch_id" integer NOT NULL,
	"batch_number" text NOT NULL,
	"medicine_id" integer NOT NULL,
	"strength" text NOT NULL,
	"formulation" "formulation" NOT NULL,
	"storage_requirement" "storage_requirement" NOT NULL,
	"batch_expiry_date" date NOT NULL,
	"allocated_quantity" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_allocation_qty_pos" CHECK ("transfer_allocations"."allocated_quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "transfer_proposals" (
	"id" serial PRIMARY KEY NOT NULL,
	"proposal_code" text NOT NULL,
	"source_facility_id" integer NOT NULL,
	"destination_facility_id" integer NOT NULL,
	"medicine_id" integer NOT NULL,
	"proposed_quantity" integer NOT NULL,
	"approved_quantity" integer,
	"status" "transfer_status" DEFAULT 'pending' NOT NULL,
	"estimated_eta_minutes" integer NOT NULL,
	"destination_risk_before" "risk_level" NOT NULL,
	"source_remaining_inventory" integer NOT NULL,
	"destination_coverage_after_days" numeric(10, 2) NOT NULL,
	"expiry_risk_reduction_units" integer DEFAULT 0 NOT NULL,
	"priority_score" numeric(10, 4) NOT NULL,
	"original_snapshot" jsonb NOT NULL,
	"rejection_or_decision_reason" text,
	"idempotency_key" text,
	"decided_by_user_id" integer,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_transfer_distinct_facilities" CHECK ("transfer_proposals"."source_facility_id" <> "transfer_proposals"."destination_facility_id"),
	CONSTRAINT "chk_transfer_proposed_qty_pos" CHECK ("transfer_proposals"."proposed_quantity" > 0),
	CONSTRAINT "chk_transfer_approved_qty_pos" CHECK ("transfer_proposals"."approved_quantity" IS NULL OR "transfer_proposals"."approved_quantity" > 0),
	CONSTRAINT "chk_transfer_eta_non_neg" CHECK ("transfer_proposals"."estimated_eta_minutes" >= 0),
	CONSTRAINT "chk_transfer_source_remaining_non_neg" CHECK ("transfer_proposals"."source_remaining_inventory" >= 0),
	CONSTRAINT "chk_transfer_expiry_reduction_non_neg" CHECK ("transfer_proposals"."expiry_risk_reduction_units" >= 0)
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" serial PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"full_name" text NOT NULL,
	"password_hash" text NOT NULL,
	"role" "user_role" DEFAULT 'ANALYST' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consumption_records" ADD CONSTRAINT "consumption_records_facility_id_facilities_id_fk" FOREIGN KEY ("facility_id") REFERENCES "public"."facilities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consumption_records" ADD CONSTRAINT "consumption_records_medicine_id_medicines_id_fk" FOREIGN KEY ("medicine_id") REFERENCES "public"."medicines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expiry_predictions" ADD CONSTRAINT "expiry_predictions_batch_id_inventory_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."inventory_batches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expiry_predictions" ADD CONSTRAINT "expiry_predictions_facility_id_facilities_id_fk" FOREIGN KEY ("facility_id") REFERENCES "public"."facilities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expiry_predictions" ADD CONSTRAINT "expiry_predictions_medicine_id_medicines_id_fk" FOREIGN KEY ("medicine_id") REFERENCES "public"."medicines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_batches" ADD CONSTRAINT "inventory_batches_facility_id_facilities_id_fk" FOREIGN KEY ("facility_id") REFERENCES "public"."facilities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_batches" ADD CONSTRAINT "inventory_batches_medicine_id_medicines_id_fk" FOREIGN KEY ("medicine_id") REFERENCES "public"."medicines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_batch_id_inventory_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."inventory_batches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_facility_id_facilities_id_fk" FOREIGN KEY ("facility_id") REFERENCES "public"."facilities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_medicine_id_medicines_id_fk" FOREIGN KEY ("medicine_id") REFERENCES "public"."medicines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "procurement_recommendations" ADD CONSTRAINT "procurement_recommendations_facility_id_facilities_id_fk" FOREIGN KEY ("facility_id") REFERENCES "public"."facilities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "procurement_recommendations" ADD CONSTRAINT "procurement_recommendations_medicine_id_medicines_id_fk" FOREIGN KEY ("medicine_id") REFERENCES "public"."medicines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "procurement_recommendations" ADD CONSTRAINT "procurement_recommendations_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "route_estimates" ADD CONSTRAINT "route_estimates_origin_facility_id_facilities_id_fk" FOREIGN KEY ("origin_facility_id") REFERENCES "public"."facilities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "route_estimates" ADD CONSTRAINT "route_estimates_destination_facility_id_facilities_id_fk" FOREIGN KEY ("destination_facility_id") REFERENCES "public"."facilities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stockout_predictions" ADD CONSTRAINT "stockout_predictions_facility_id_facilities_id_fk" FOREIGN KEY ("facility_id") REFERENCES "public"."facilities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stockout_predictions" ADD CONSTRAINT "stockout_predictions_medicine_id_medicines_id_fk" FOREIGN KEY ("medicine_id") REFERENCES "public"."medicines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_medicine_id_medicines_id_fk" FOREIGN KEY ("medicine_id") REFERENCES "public"."medicines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_allocations" ADD CONSTRAINT "transfer_allocations_transfer_proposal_id_transfer_proposals_id_fk" FOREIGN KEY ("transfer_proposal_id") REFERENCES "public"."transfer_proposals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_allocations" ADD CONSTRAINT "transfer_allocations_batch_id_inventory_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."inventory_batches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_allocations" ADD CONSTRAINT "transfer_allocations_medicine_id_medicines_id_fk" FOREIGN KEY ("medicine_id") REFERENCES "public"."medicines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_proposals" ADD CONSTRAINT "transfer_proposals_source_facility_id_facilities_id_fk" FOREIGN KEY ("source_facility_id") REFERENCES "public"."facilities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_proposals" ADD CONSTRAINT "transfer_proposals_destination_facility_id_facilities_id_fk" FOREIGN KEY ("destination_facility_id") REFERENCES "public"."facilities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_proposals" ADD CONSTRAINT "transfer_proposals_medicine_id_medicines_id_fk" FOREIGN KEY ("medicine_id") REFERENCES "public"."medicines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_proposals" ADD CONSTRAINT "transfer_proposals_decided_by_user_id_users_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_audit_entity" ON "audit_logs" USING btree ("entity_type","entity_id");--> statement-breakpoint
CREATE INDEX "idx_audit_created_at" ON "audit_logs" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_consumption_facility_medicine_date" ON "consumption_records" USING btree ("facility_id","medicine_id","consumption_date");--> statement-breakpoint
CREATE INDEX "idx_consumption_date" ON "consumption_records" USING btree ("consumption_date");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_expiry_batch_id" ON "expiry_predictions" USING btree ("batch_id");--> statement-breakpoint
CREATE INDEX "idx_expiry_risk_window" ON "expiry_predictions" USING btree ("risk_window");--> statement-breakpoint
CREATE INDEX "idx_expiry_facility_medicine" ON "expiry_predictions" USING btree ("facility_id","medicine_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_facilities_code" ON "facilities" USING btree ("code");--> statement-breakpoint
CREATE INDEX "idx_facilities_region" ON "facilities" USING btree ("region");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_batches_facility_medicine_batch" ON "inventory_batches" USING btree ("facility_id","medicine_id","batch_number");--> statement-breakpoint
CREATE INDEX "idx_batches_facility_medicine" ON "inventory_batches" USING btree ("facility_id","medicine_id");--> statement-breakpoint
CREATE INDEX "idx_batches_expiry_date" ON "inventory_batches" USING btree ("expiry_date");--> statement-breakpoint
CREATE INDEX "idx_movements_batch_created" ON "inventory_movements" USING btree ("batch_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_movements_facility_medicine_created" ON "inventory_movements" USING btree ("facility_id","medicine_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_medicines_sku" ON "medicines" USING btree ("sku");--> statement-breakpoint
CREATE INDEX "idx_medicines_name" ON "medicines" USING btree ("name");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_procurement_facility_medicine" ON "procurement_recommendations" USING btree ("facility_id","medicine_id");--> statement-breakpoint
CREATE INDEX "idx_procurement_urgency" ON "procurement_recommendations" USING btree ("urgency");--> statement-breakpoint
CREATE INDEX "idx_procurement_status" ON "procurement_recommendations" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_route_origin_destination" ON "route_estimates" USING btree ("origin_facility_id","destination_facility_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_sessions_token_hash" ON "sessions" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "idx_sessions_user_id" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_sessions_expires_at" ON "sessions" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_stockout_facility_medicine" ON "stockout_predictions" USING btree ("facility_id","medicine_id");--> statement-breakpoint
CREATE INDEX "idx_stockout_risk_level" ON "stockout_predictions" USING btree ("risk_level");--> statement-breakpoint
CREATE INDEX "idx_stockout_projected_date" ON "stockout_predictions" USING btree ("projected_stockout_date");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_suppliers_code" ON "suppliers" USING btree ("code");--> statement-breakpoint
CREATE INDEX "idx_suppliers_medicine_id" ON "suppliers" USING btree ("medicine_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_allocation_proposal_batch" ON "transfer_allocations" USING btree ("transfer_proposal_id","batch_id");--> statement-breakpoint
CREATE INDEX "idx_allocation_batch_id" ON "transfer_allocations" USING btree ("batch_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_transfer_proposal_code" ON "transfer_proposals" USING btree ("proposal_code");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_transfer_idempotency_key" ON "transfer_proposals" USING btree ("idempotency_key");--> statement-breakpoint
CREATE INDEX "idx_transfer_status" ON "transfer_proposals" USING btree ("status");--> statement-breakpoint
CREATE INDEX "idx_transfer_destination_medicine" ON "transfer_proposals" USING btree ("destination_facility_id","medicine_id");--> statement-breakpoint
CREATE INDEX "idx_transfer_source_medicine" ON "transfer_proposals" USING btree ("source_facility_id","medicine_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_users_email" ON "users" USING btree ("email");