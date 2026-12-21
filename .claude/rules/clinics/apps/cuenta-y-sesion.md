---
paths:
  - "clinics/apps/panel/src/**"
  - "clinics/apps/api/src/routes/account*.ts"
  - "clinics/apps/api/src/support-session.test.ts"
  - "clinics/packages/clinic-app/src/lib/support-mode.ts"
  - "clinics/packages/clinic-app/src/components/support-access.tsx"
  - "clinics/apps/api/src/account-clinics.test.ts"
  - "clinics/apps/api/src/lib/support-session.ts"
  - "clinics/apps/api/src/routes/legal.ts"
  - "clinics/apps/api/src/routes/team-two-factor.ts"
  - "clinics/apps/api/src/team-two-factor.test.ts"
  - "clinics/apps/worker/src/account-lifecycle.test.ts"
  - "clinics/apps/worker/src/account-lifecycle.ts"
  - "clinics/apps/worker/src/legal-notices.ts"
  - "clinics/apps/worker/src/support-notice-link.test.ts"
  - "clinics/apps/worker/src/support-notices.test.ts"
  - "clinics/apps/worker/src/support-notices.ts"
---

# Acceso, cuenta y sesión

Reglas de `clinics/apps/AGENTS.md` para este tema. Las rutas que no empiezan en una carpeta raíz parten de `clinics/apps/`.

- `api`: en el dominio de una app que es otro sistema (gestorIA) la cuenta responde su entrada (`/api/auth/*`) y lo de la persona (`externalAccountRoutes`, ADR 0218: dos pasos, cerrar la cuenta, la foto y los casos de soporte de la cuenta), con la sesión de ese dominio y escrituras solo desde sus pantallas. Sus clínicas, sus invitaciones, el acceso diagnóstico y los casos de una clínica no existen ahí. Mi perfil y Soporte del panel son las pantallas comunes de `@shared/ui-patterns` (`lib/account.tsx`).
- `api`, panel y clínica: la sesión es una por navegador y viaja con el pase (ADR 0215). Un enlace o redirección a un lugar de otro dominio del grupo (otra clínica, la administración) se arma con `tenantUrl`/`adminUrl` o `crossDomainHref`, nunca a mano: pasa por `/api/auth/pase/*`, que lleva la misma sesión y reemplaza la que hubiera allí. «Cerrar sesión» la cierra en todas las apps que la recibieron y lo dice; los avisos del equipo se atan a la sesión (`push_subscription.session_id`). Lo que abre otro dominio directo entra una vez en ese navegador.
- `api` y las apps de la clínica: soporte mirando una clínica (ADR 0184) lleva su propia cookie. Con ella, el pedido es de soporte o de nadie (`SUPPORT_ACCESS_ENDED`, que en la app lleva a «El acceso terminó»). Ese código nunca se le dice a quien no la trae: su pedido sigue el camino de siempre y `GET /api/support-session/me` responde sin error y sin datos, porque la app lo pregunta desde el navegador de todo el equipo (`loadSupportSession`).

- Acceso del panel (entrar, crear cuenta, recuperar, segundo factor): `AuthSplit` con su lado de marca (`AuthAside`) y la escena de `@shared/brand-scene`. Entrar recibe y no vende: saluda por la hora y, si el navegador la recuerda (`lib/welcome.ts`: nombre, clínica y correo, nunca la contraseña), solo pide la contraseña; crear cuenta vende con el crédito que entrega `/api/public/sign-up`. Los errores van junto al campo, no en un aviso que se va; los que revelarían si una cuenta existe (credenciales, recuperar, correo ya registrado) son un solo mensaje neutro (ADR 0113). La ventana de la contraseña nueva la monta cada layout con `AccessLinkPasswordGate`; decide el servidor. Quien nunca aceptó los términos (Google, cuentas anteriores) pasa por `/terminos` antes de seguir (`requireTermsAccepted` en panel y plataforma); una versión nueva y el contrato de encargo de la clínica los pide `LegalGate`, que no se cierra sin aceptar.
