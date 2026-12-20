-- El botón «Ver en la tienda» de los mensajes de WhatsApp de Sofi: un enlace personal sin pedido. Lo
-- emite solo el servidor al enviar el mensaje: la regla de la aplicación (`storefront_chat_issue`)
-- sigue pidiendo un pedido de verdad, así que sin pedido no puede emitir.
ALTER TABLE "storefront_chat" ALTER COLUMN "order_id" DROP NOT NULL;--> statement-breakpoint
-- Lo que sumó al pedido el navegador que abrió el enlace: con «No soy yo» vuelve a él.
ALTER TABLE "storefront_chat" ADD COLUMN "brought" jsonb;--> statement-breakpoint
-- Los enlaces de la tienda llegan con cada producto del que se habla: uno nuevo no vence a los
-- anteriores, ni al del pago. Los que nadie usó vencen al canjear uno (`storefront-chat.ts`).
CREATE OR REPLACE FUNCTION storefront_chat_expire_previous() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.order_id IS NOT NULL THEN
    UPDATE storefront_chat SET expires_at = least(expires_at, now())
    WHERE store_id = NEW.store_id AND conversation_id = NEW.conversation_id
      AND order_id IS NOT NULL AND redeemed_at IS NULL AND expires_at > now();
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
-- Sofi pone en el carrito de su conversación lo que la clienta elige en el chat (`add_to_cart`): la
-- base solo le dejaba abrirlo, no cambiarlo, y agregar fallaba siempre. Los carritos sueltos de la
-- web siguen sin ser suyos.
CREATE POLICY storefront_cart_change_sofi ON storefront_cart FOR UPDATE TO gestoria_app
  USING (
    store_id = app_store_id() AND app_user_id() = 'agente:sofi' AND conversation_id IS NOT NULL
  )
  WITH CHECK (
    store_id = app_store_id() AND app_user_id() = 'agente:sofi' AND conversation_id IS NOT NULL
  );
