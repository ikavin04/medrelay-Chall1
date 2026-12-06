-- Enforce genuine database-level append-only immutability on audit_logs
CREATE OR REPLACE FUNCTION medrelay_prevent_audit_mutation()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only: % operations are forbidden', TG_OP;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON audit_logs;--> statement-breakpoint
CREATE TRIGGER trg_audit_logs_immutable
BEFORE UPDATE OR DELETE ON audit_logs
FOR EACH ROW
EXECUTE FUNCTION medrelay_prevent_audit_mutation();--> statement-breakpoint

-- Enforce append-only ledger on inventory_movements (updates always blocked; deletes only during authorized demo reset transaction)
CREATE OR REPLACE FUNCTION medrelay_protect_inventory_movements()
RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'inventory_movements is append-only: UPDATE operations are forbidden';
  END IF;
  IF TG_OP = 'DELETE' AND current_setting('medrelay.demo_reset_active', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'inventory_movements is append-only: DELETE is forbidden outside an authorized demo reset';
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint

DROP TRIGGER IF EXISTS trg_inventory_movements_immutable ON inventory_movements;--> statement-breakpoint
CREATE TRIGGER trg_inventory_movements_immutable
BEFORE UPDATE OR DELETE ON inventory_movements
FOR EACH ROW
EXECUTE FUNCTION medrelay_protect_inventory_movements();
