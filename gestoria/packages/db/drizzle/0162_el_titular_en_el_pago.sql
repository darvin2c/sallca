ALTER TABLE "order_payment" ADD COLUMN "method_holder" text;--> statement-breakpoint
-- El titular del medio al anotar el pago: lo copia la base, así ningún camino (Sofi, la Bandeja,
-- el link, la puerta, la semilla) lo olvida. Primero el medio que eligió el pedido; si no, el
-- encendido y más nuevo con ese nombre y tipo.
CREATE FUNCTION order_payment_holder() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.method_holder IS NULL THEN
    SELECT spm.holder INTO NEW.method_holder
    FROM store_payment_method spm
    WHERE spm.store_id = NEW.store_id AND spm.name = NEW.method_name
      AND spm.type_code = NEW.method_type AND spm.holder IS NOT NULL
    ORDER BY spm.id = (SELECT o.payment_method_id FROM sale_order o WHERE o.id = NEW.order_id) DESC NULLS LAST,
      spm.is_active DESC, spm.created_at DESC
    LIMIT 1;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER order_payment_holder BEFORE INSERT ON order_payment FOR EACH ROW EXECUTE FUNCTION order_payment_holder();
--> statement-breakpoint
-- Los pagos de antes: el titular que hoy tiene su medio, lo más cercano que se sabe. Un pago no se
-- cambia después de anotado (`order_payment_step`): se apaga solo mientras se copia, como en `0089`.
ALTER TABLE "order_payment" DISABLE TRIGGER order_payment_step;
--> statement-breakpoint
UPDATE order_payment op SET method_holder = (
  SELECT spm.holder FROM store_payment_method spm
  WHERE spm.store_id = op.store_id AND spm.name = op.method_name
    AND spm.type_code = op.method_type AND spm.holder IS NOT NULL
  ORDER BY spm.id = (SELECT o.payment_method_id FROM sale_order o WHERE o.id = op.order_id) DESC NULLS LAST,
    spm.is_active DESC, spm.created_at DESC
  LIMIT 1);
--> statement-breakpoint
ALTER TABLE "order_payment" ENABLE TRIGGER order_payment_step;
