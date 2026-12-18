-- Al pagar al recibir sin adelanto, el pedido nace por enviar. Solo la vitrina puede
-- emitir su enlace al confirmar el carrito. La lectura y la rotación siguen como en 0126.
CREATE POLICY storefront_order_link_on_delivery ON storefront_order_link
  FOR INSERT TO gestoria_app WITH CHECK (
    store_id = app_store_id() AND app_user_id() = 'agente:vitrina' AND app_courier_id() IS NULL
    AND EXISTS (
      SELECT 1 FROM sale_order o
      JOIN storefront_cart_order c ON c.order_id = o.id AND c.store_id = o.store_id
      WHERE o.id = storefront_order_link.order_id AND o.store_id = storefront_order_link.store_id
        AND NOT o.test AND o.created_by = app_user_id() AND o.state = 'to_ship'
        AND o.payment_collection = 'on_delivery' AND o.advance_cents = 0
    )
  );
