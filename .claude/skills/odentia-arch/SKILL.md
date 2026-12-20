---
name: odentia-arch
description: Arquitectura de odentIA, latidIA, vistIA y gestorIA. Usar al cambiar stack, topología, tenancy, runtime, colas, almacenamiento S3, dominios, correo o adaptadores de canales y pagos, y antes de sumar un proveedor o un servicio. No es roadmap de producto.
---

# Arquitectura

Aquí va lo que no se ve leyendo un solo paquete: cómo encajan las piezas y qué frontera no se cruza. Los límites de cada aplicación y paquete están en su `AGENTS.md`; las versiones, en los manifiestos; la operación local, en `docs/development.md`, y la productiva, en `docs/deployment.md`. Una decisión duradera con alternativas reales lleva su ADR (`docs/decisions/README.md`).

## Cómo encajan las piezas

- **gestorIA va aparte de las clínicas:** cada uno tiene su base, su servidor y su despliegue. Comparten la cuenta de la persona y `shared/packages/` (ADR 0203; «Límites» de `gestoria/AGENTS.md`).
- **La administración** (`admin/apps/web`) es una pantalla aparte, pero usa el servidor y paquetes de las clínicas. Con gestorIA habla solo por el acuerdo firmado de `shared/packages/contract` (ADR 0211).
- **PostgreSQL es también la cola y el reloj:** RLS, PGMQ y pg_cron. La API y el worker ejecutan los mismos servicios; el modelo usa herramientas autorizadas, nunca SQL directo.
- **Tiempo real:** SSE al navegador y LISTEN/NOTIFY entre procesos llevan un aviso mínimo. El estado vive en PostgreSQL y se concilia al reconectar.
- **Archivos:** RustFS en local (`infra/dev/compose.yaml`) y R2 en producción, los dos por el contrato S3.
- **Publicación:** las pantallas van a Cloudflare Workers y los servidores al VPS compartido. Se entra por Cloudflare Tunnel; el borde de OpenShip queda como vuelta atrás (`docs/deployment.md`). Una pantalla nunca sale antes que su servidor (`scripts/ci-orden.test.mjs`).

## Fronteras que revisar

- **Tenancy:** la organización aísla; la sucursal opera. Se resuelve la organización y se verifica la membresía; un host o un id del cliente por sí solo no autoriza. También se aíslan cachés, búsquedas, archivos, exportaciones y memoria.
- **Archivos:** buckets privados y autorización antes de firmar una URL de corta duración. El dominio no conoce el SDK del proveedor. Se validan tamaño y tipo; un adjunto externo no es confiable. La localización preferida de R2 no garantiza residencia.
- **Canales:** canal, proveedor y conexión de la organización son cosas distintas. El adaptador declara sus capacidades y normaliza eventos y estados; sumar un proveedor no reescribe el CRM ni la agenda.
- **Correo:** el SMTP transaccional de la plataforma no es el buzón de la organización. OAuth pide configuración y permisos reales; no se toca el MX como requisito implícito.
- **Pagos:** lo que el paciente le paga a la clínica no se mezcla con lo que la clínica nos paga. Los webhooks se autentican y se deduplican; una redirección no acredita un pago. Un resultado incierto se concilia antes de reintentar. La facturación electrónica es otra integración, por país y emisor.
- **País:** idioma, moneda y zona horaria por configuración. Cambiarla no reinterpreta lo histórico. Las reglas nacionales van encapsuladas.

No se suma un proveedor, un servicio ni una abstracción por previsión. En la evidencia se distingue proveedor real, respuesta controlada y simulación.
