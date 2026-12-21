-- Las reglas de los servicios con agenda: lo que la base no deja hacer aunque el código se equivoque.
-- Toda tabla nueva nace cerrada a `gestoria_app`: aquí se concede solo lo que la aplicación usa, y
-- cada tienda ve solo lo suyo (RLS).

-- Una cita nunca se cruza con otra de la misma persona. `btree_gist` es una extensión de confianza
-- (PostgreSQL 13 o más): la crea quien tiene CREATE en la base, el dueño de gestorIA, sin superusuario
-- (`infra/create-database.sh`, y lo prueba `rls-servicios.test.ts` con el mismo rol de producción).
-- Las citas anuladas o que no vinieron liberan su hora; el borde de una con el inicio de otra no se cruza.
CREATE EXTENSION IF NOT EXISTS btree_gist;--> statement-breakpoint
ALTER TABLE appointment ADD CONSTRAINT appointment_no_overlap
  EXCLUDE USING gist (
    store_id WITH =,
    staff_user_id WITH =,
    tstzrange(starts_at, ends_at) WITH &&
  ) WHERE (state IN ('scheduled', 'attended'));--> statement-breakpoint

-- Una cita es de una venta de servicio y de un servicio de la misma tienda.
CREATE FUNCTION appointment_is_service() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM sale_order o WHERE o.id = NEW.order_id AND o.store_id = NEW.store_id AND o.kind = 'service') THEN
    RAISE EXCEPTION 'la cita es de una venta de servicio' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM product p WHERE p.id = NEW.product_id AND p.store_id = NEW.store_id AND p.kind = 'service') THEN
    RAISE EXCEPTION 'la cita es de un servicio' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION appointment_is_service() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER appointment_is_service BEFORE INSERT ON appointment
  FOR EACH ROW EXECUTE FUNCTION appointment_is_service();--> statement-breakpoint

-- Quien atiende es del equipo de la tienda al agendar (no se obliga después: sus citas pasadas quedan).
CREATE FUNCTION appointment_staff_is_member() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF (TG_OP = 'INSERT' OR NEW.staff_user_id IS DISTINCT FROM OLD.staff_user_id) AND NOT EXISTS (
    SELECT 1 FROM store_member m WHERE m.store_id = NEW.store_id AND m.user_id = NEW.staff_user_id
  ) THEN
    RAISE EXCEPTION 'quien atiende no es del equipo de la tienda' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION appointment_staff_is_member() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER appointment_staff_is_member BEFORE INSERT OR UPDATE ON appointment
  FOR EACH ROW EXECUTE FUNCTION appointment_staff_is_member();--> statement-breakpoint

-- Quien tiene citas por atender no sale del equipo desde la aplicación: primero se pasan a otra
-- persona. No estorba a lo que hace el sistema por su cuenta (cerrar una cuenta, la administración,
-- borrar una demo): ahí las citas quedan con quien las tenía hasta que alguien las pase.
CREATE FUNCTION store_member_open_appointments() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF current_user = 'gestoria_app' AND EXISTS (
    SELECT 1 FROM appointment a
    WHERE a.store_id = OLD.store_id AND a.staff_user_id = OLD.user_id
      AND a.state = 'scheduled' AND a.ends_at > now()
  ) THEN
    RAISE EXCEPTION 'tiene citas por atender: pásalas a otra persona antes de sacarla' USING ERRCODE = '23503';
  END IF;
  RETURN OLD;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION store_member_open_appointments() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER store_member_open_appointments BEFORE DELETE ON store_member
  FOR EACH ROW EXECUTE FUNCTION store_member_open_appointments();--> statement-breakpoint

-- Una venta de servicio no se entrega: sin repartidor, día, franja, empaque, número de envío,
-- agencia, costo de envío ni cambio.
ALTER TABLE sale_order ADD CONSTRAINT sale_order_service_check CHECK (
  kind <> 'service' OR (
    courier_id IS NULL AND deliver_on IS NULL AND slot_start IS NULL AND packed_at IS NULL
    AND tracking IS NULL AND agency IS NULL AND delivery_list_cents = 0 AND delivery_cents = 0
    AND exchange_of_id IS NULL
  )
);--> statement-breakpoint

-- Un servicio tiene una sola variante y nunca mueve el stock: ni entradas, ni ventas, ni ajustes.
CREATE FUNCTION product_variant_service_single() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM product p WHERE p.id = NEW.product_id AND p.kind = 'service')
    AND EXISTS (
      SELECT 1 FROM product_variant v
      WHERE v.product_id = NEW.product_id AND v.removed_at IS NULL AND v.id <> NEW.id
    ) THEN
    RAISE EXCEPTION 'un servicio tiene una sola variante' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION product_variant_service_single() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER product_variant_service_single BEFORE INSERT ON product_variant
  FOR EACH ROW EXECUTE FUNCTION product_variant_service_single();--> statement-breakpoint
CREATE FUNCTION stock_movement_not_service() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM product_variant v JOIN product p ON p.id = v.product_id
    WHERE v.id = NEW.variant_id AND p.kind = 'service'
  ) THEN
    RAISE EXCEPTION 'un servicio no tiene stock' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION stock_movement_not_service() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER stock_movement_not_service BEFORE INSERT ON stock_movement
  FOR EACH ROW EXECUTE FUNCTION stock_movement_not_service();--> statement-breakpoint

-- Lo que la aplicación cambia de lo que ya había: qué vende la tienda y cómo cobra una cita (con
-- «Datos de la tienda» y «Cobros»), quién atiende y su horario, y la duración y los lugares de un
-- servicio. El horario del local es el de siempre (`store_agent.team_hours`).
-- Que sea producto o servicio, solo al crearlo.
GRANT UPDATE (sells, staff_choice, pay_timing, advance_percent) ON TABLE store TO gestoria_app;--> statement-breakpoint
GRANT UPDATE (attends, work_hours) ON TABLE store_member TO gestoria_app;--> statement-breakpoint
GRANT UPDATE (duration_minutes, places) ON TABLE product TO gestoria_app;--> statement-breakpoint

-- Quién atiende cada servicio: lo cambia la persona que tiene la configuración; Sofi no.
GRANT SELECT, INSERT, DELETE ON TABLE service_staff TO gestoria_app;--> statement-breakpoint
ALTER TABLE service_staff ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY service_staff_read ON service_staff FOR SELECT TO gestoria_app
  USING (store_id = app_store_id());--> statement-breakpoint
CREATE POLICY service_staff_create ON service_staff FOR INSERT TO gestoria_app
  WITH CHECK (store_id = app_store_id());--> statement-breakpoint
CREATE POLICY service_staff_remove ON service_staff FOR DELETE TO gestoria_app
  USING (store_id = app_store_id());--> statement-breakpoint
CREATE POLICY service_staff_courier ON service_staff AS RESTRICTIVE FOR ALL TO gestoria_app
  USING (app_courier_id() IS NULL) WITH CHECK (app_courier_id() IS NULL);--> statement-breakpoint
CREATE POLICY service_staff_agent_create ON service_staff AS RESTRICTIVE FOR INSERT TO gestoria_app
  WITH CHECK (NOT app_is_agent());--> statement-breakpoint
CREATE POLICY service_staff_agent_remove ON service_staff AS RESTRICTIVE FOR DELETE TO gestoria_app
  USING (NOT app_is_agent());--> statement-breakpoint

-- Los bloqueos: los ve todo el equipo (y Sofi, para no ofrecer esa hora); los cambia una persona.
GRANT SELECT, INSERT, DELETE ON TABLE schedule_block TO gestoria_app;--> statement-breakpoint
ALTER TABLE schedule_block ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY schedule_block_read ON schedule_block FOR SELECT TO gestoria_app
  USING (store_id = app_store_id());--> statement-breakpoint
CREATE POLICY schedule_block_create ON schedule_block FOR INSERT TO gestoria_app
  WITH CHECK (store_id = app_store_id() AND created_by = app_user_id());--> statement-breakpoint
CREATE POLICY schedule_block_remove ON schedule_block FOR DELETE TO gestoria_app
  USING (store_id = app_store_id());--> statement-breakpoint
CREATE POLICY schedule_block_courier ON schedule_block AS RESTRICTIVE FOR ALL TO gestoria_app
  USING (app_courier_id() IS NULL) WITH CHECK (app_courier_id() IS NULL);--> statement-breakpoint
CREATE POLICY schedule_block_agent_create ON schedule_block AS RESTRICTIVE FOR INSERT TO gestoria_app
  WITH CHECK (NOT app_is_agent());--> statement-breakpoint
CREATE POLICY schedule_block_agent_remove ON schedule_block AS RESTRICTIVE FOR DELETE TO gestoria_app
  USING (NOT app_is_agent());--> statement-breakpoint

-- Las citas: las lee y las agenda el equipo, Sofi y la vitrina (con la clienta delante); nadie las
-- borra (una cita anulada queda). Sofi y la vitrina nunca agendan fuera de horario a sabiendas. Quien
-- reparte no las ve.
GRANT SELECT, INSERT ON TABLE appointment TO gestoria_app;--> statement-breakpoint
GRANT UPDATE (staff_user_id, starts_at, ends_at, place, state, attendance, arrived_at, cancel_reason, cancelled_by, outside_hours, version, updated_at) ON TABLE appointment TO gestoria_app;--> statement-breakpoint
ALTER TABLE appointment ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY appointment_read ON appointment FOR SELECT TO gestoria_app
  USING (store_id = app_store_id());--> statement-breakpoint
CREATE POLICY appointment_create ON appointment FOR INSERT TO gestoria_app
  WITH CHECK (store_id = app_store_id() AND created_by = app_user_id());--> statement-breakpoint
CREATE POLICY appointment_change ON appointment FOR UPDATE TO gestoria_app
  USING (store_id = app_store_id()) WITH CHECK (store_id = app_store_id());--> statement-breakpoint
CREATE POLICY appointment_courier ON appointment AS RESTRICTIVE FOR ALL TO gestoria_app
  USING (app_courier_id() IS NULL) WITH CHECK (app_courier_id() IS NULL);--> statement-breakpoint
CREATE POLICY appointment_agent_hours ON appointment AS RESTRICTIVE FOR INSERT TO gestoria_app
  WITH CHECK (NOT app_is_agent() OR NOT outside_hours);--> statement-breakpoint
CREATE POLICY appointment_agent_hours_change ON appointment AS RESTRICTIVE FOR UPDATE TO gestoria_app
  USING (true) WITH CHECK (NOT app_is_agent() OR NOT outside_hours);
