ALTER TABLE "argos_action_setting" DROP CONSTRAINT "argos_action_setting_action_check";--> statement-breakpoint
ALTER TABLE "argos_brief" DROP CONSTRAINT "argos_brief_action_check";--> statement-breakpoint
ALTER TABLE "conversation_message" DROP CONSTRAINT "conversation_message_follow_check";--> statement-breakpoint
ALTER TABLE "store_agent" ADD COLUMN "follow_reminders" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "argos_action_setting" ADD CONSTRAINT "argos_action_setting_action_check" CHECK (action IN ('cart','pairs_with','repurchase','birthday','vip','win_back','wake_up','new','clearance','rebook'));--> statement-breakpoint
ALTER TABLE "argos_brief" ADD CONSTRAINT "argos_brief_action_check" CHECK (action IN ('cart','pairs_with','repurchase','birthday','vip','win_back','wake_up','new','clearance','rebook'));--> statement-breakpoint
ALTER TABLE "conversation_message" ADD CONSTRAINT "conversation_message_follow_check" CHECK (("conversation_message"."follow_up" is null) = ("conversation_message"."follow_up_ref" is null) and ("conversation_message"."follow_up" is null or (follow_up IN ('payment','thanks','back_in_stock','come_back','cart','pairs_with','repurchase','birthday','vip','win_back','wake_up','new','clearance','rebook') and "conversation_message"."author" = 'sofi')));--> statement-breakpoint

-- La tienda apaga los recordatorios de una cita como los demás seguimientos de Sofi (`saveSofiTasks`).
GRANT UPDATE (follow_reminders) ON TABLE store_agent TO gestoria_app;
--> statement-breakpoint

-- Sofi cambia la hora de una cita y la cancela: lo que agendó ella, también cuando se paga en el
-- local (la venta nace «por salir» y nadie debe nada). Sigue sin dar nada por pagado ni entregarlo:
-- lo que escribe solo puede quedar por pagar, por confirmar o anulado.
DROP POLICY sale_order_agent_change ON sale_order;--> statement-breakpoint
CREATE POLICY sale_order_agent_change ON sale_order AS RESTRICTIVE FOR UPDATE TO gestoria_app
  USING (NOT app_is_agent() OR (
    created_by = app_user_id()
    AND (state = 'to_pay' OR (kind = 'service' AND state = 'to_ship'))
  ))
  WITH CHECK (NOT app_is_agent() OR state IN ('to_pay', 'to_confirm', 'cancelled'));
