-- «Aceptar pago al recibir» deja de existir (ADR 0260): lo acepta la tienda que tiene con qué cobrar
-- en la puerta, donde lo marca en Entregas. La que lo tenía apagado queda sin ningún lugar marcado,
-- para que no empiece a ofrecerlo sin querer. `enabled` se queda, sin leerse, hasta otro despliegue.
UPDATE "store_delivery_method" d
SET "accepts_pay_on_delivery" = false,
  "zones" = coalesce(
    (SELECT jsonb_agg(z.zone || '{"payOnDelivery": false}'::jsonb ORDER BY z.n)
     FROM jsonb_array_elements(d."zones") WITH ORDINALITY AS z(zone, n)),
    '[]'::jsonb),
  "updated_at" = now()
FROM "store_on_delivery_policy" p
WHERE p."store_id" = d."store_id" AND NOT p."enabled";
