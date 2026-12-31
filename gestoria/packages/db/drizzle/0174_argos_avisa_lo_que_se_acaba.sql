ALTER TABLE "conversation_message" DROP CONSTRAINT "conversation_message_follow_check";--> statement-breakpoint
ALTER TABLE "conversation_message" ADD CONSTRAINT "conversation_message_follow_check" CHECK (("conversation_message"."follow_up" is null) = ("conversation_message"."follow_up_ref" is null) and ("conversation_message"."follow_up" is null or (follow_up IN ('payment','thanks','back_in_stock','come_back','cart','pairs_with','repurchase','birthday','vip','win_back','wake_up','new','clearance','rebook','last_unit','sold_out') and "conversation_message"."author" = 'sofi')));--> statement-breakpoint

-- Argos avisa a quien tiene en su carrito algo que se está acabando: lee, como Sofi, los carritos
-- atados a una conversación. Los sueltos de la web siguen sin verse, y no escribe ninguno.
ALTER POLICY storefront_cart_read ON storefront_cart
  USING (
    store_id = app_store_id()
    AND (
      app_user_id() = 'agente:vitrina'
      OR (app_user_id() IN ('agente:sofi', 'agente:argos') AND conversation_id IS NOT NULL)
    )
  );--> statement-breakpoint
ALTER POLICY storefront_cart_order_read ON storefront_cart_order
  USING (
    store_id = app_store_id()
    AND (
      app_user_id() = 'agente:vitrina'
      OR (
        app_user_id() IN ('agente:sofi', 'agente:argos')
        AND EXISTS (
          SELECT 1 FROM storefront_cart c
          WHERE c.store_id = storefront_cart_order.store_id
            AND c.id = storefront_cart_order.cart_id
            AND c.conversation_id IS NOT NULL
        )
      )
    )
  );
