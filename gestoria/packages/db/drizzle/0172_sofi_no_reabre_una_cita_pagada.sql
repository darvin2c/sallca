-- Sofi no devuelve a «por pagar» una venta de servicio que ya tiene un pago confirmado (el adelanto):
-- desde «por salir» una cita solo va a «anulada» (mover la hora no escribe el estado de la venta). Corrige la
-- regla de 0171, que dejaba escribir «por pagar» sobre cualquier venta de servicio por salir.
DROP POLICY sale_order_agent_change ON sale_order;--> statement-breakpoint
CREATE POLICY sale_order_agent_change ON sale_order AS RESTRICTIVE FOR UPDATE TO gestoria_app
  USING (NOT app_is_agent() OR (
    created_by = app_user_id()
    AND (state = 'to_pay' OR (kind = 'service' AND state = 'to_ship'))
  ))
  WITH CHECK (NOT app_is_agent() OR (
    state IN ('to_pay', 'to_confirm', 'cancelled')
    AND (
      kind <> 'service'
      OR state = 'cancelled'
      -- Una venta de servicio que se cobra en el local sin adelanto nace «por salir» y nada se debe:
      -- no pasa a «por pagar». Tampoco una con un pago confirmado.
      OR (
        NOT (payment_collection = 'on_delivery' AND advance_cents = 0)
        AND NOT EXISTS (
          SELECT 1 FROM order_payment p
          WHERE p.order_id = sale_order.id AND p.status = 'confirmed'
        )
      )
    )
  ));
--> statement-breakpoint
-- Sofi sigue sin separar ni empacar, pero al adelantar una cita por pagar su reserva se acorta hasta la
-- nueva hora (`moveIn`): en una venta de servicio puede acortar `held_until`, nunca alargarlo.
CREATE OR REPLACE FUNCTION sale_order_agent_dispatch() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF app_is_agent() AND (
    NEW.courier_id IS DISTINCT FROM OLD.courier_id OR NEW.agency IS DISTINCT FROM OLD.agency
    OR NEW.slot_start IS DISTINCT FROM OLD.slot_start OR NEW.slot_end IS DISTINCT FROM OLD.slot_end
  ) THEN
    RAISE EXCEPTION 'el agente no asigna repartidor, franja ni agencia' USING ERRCODE = '42501';
  END IF;
  IF app_is_agent() AND (
    (NEW.held_until IS DISTINCT FROM OLD.held_until AND NOT (
      NEW.kind = 'service' AND OLD.held_until IS NOT NULL AND NEW.held_until IS NOT NULL
      AND NEW.held_until < OLD.held_until
    ))
    OR NEW.packed_at IS DISTINCT FROM OLD.packed_at OR NEW.packed_by IS DISTINCT FROM OLD.packed_by
  ) THEN
    RAISE EXCEPTION 'el agente no separa ni empaca' USING ERRCODE = '42501';
  END IF;
  IF app_is_agent() AND (
    NEW.pays_with_cents IS DISTINCT FROM OLD.pays_with_cents
    OR NEW.advance_cents IS DISTINCT FROM OLD.advance_cents
  ) THEN
    RAISE EXCEPTION 'el agente no cambia con cuánto paga ni lo que se adelanta' USING ERRCODE = '42501';
  END IF;
  IF app_is_agent() AND NEW.kept_cents IS DISTINCT FROM OLD.kept_cents THEN
    RAISE EXCEPTION 'el agente no decide qué se queda la tienda de lo pagado' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
