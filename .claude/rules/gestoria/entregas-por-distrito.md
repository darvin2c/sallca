---
paths:
  - "gestoria/apps/api/src/geo/**"
  - "gestoria/apps/api/src/delivery.ts"
  - "gestoria/apps/api/src/delivery.test.ts"
  - "gestoria/apps/api/src/delivery-*.ts"
  - "gestoria/apps/api/src/districts.ts"
  - "gestoria/apps/api/src/maps-link*.ts"
  - "gestoria/apps/api/src/chat-location.ts"
  - "gestoria/apps/api/src/places.ts"
  - "gestoria/apps/api/src/address-finder*.ts"
  - "gestoria/apps/app/src/address/**"
  - "gestoria/apps/app/src/delivery-settings/**"
  - "gestoria/apps/app/src/map/**"
  - "gestoria/apps/app/src/lib/zones.ts"
  - "gestoria/apps/app/src/lib/address-parts*.ts"
  - "gestoria/apps/api/geo/**"
  - "gestoria/e2e/deliveries.spec.ts"
  - "gestoria/apps/app/src/routes/_signed-in/s/$id/settings/delivery.tsx"
---

# Entregas por distrito y el mapa

Reglas de `gestoria/AGENTS.md` para este tema. Las rutas que no empiezan en una carpeta raíz parten de `gestoria/`.

## Entregas por distrito, con el mapa (ADR 0233 y 0243)

- Los distritos son códigos UBIGEO del INEI, nunca texto: los de todo el Perú, con sus formas de
  OpenStreetMap por provincia en `apps/api/geo/peru/` (las bajan y arman `src/geo/download-peru.ts` y
  `build-peru.ts`; ODbL, con «© OpenStreetMap»). Una provincia lleva formas solo si cada distrito de
  la lista del INEI tiene la suya (`geo.test.ts`). El distrito de un punto lo calcula el servidor
  (`districtAt` de `src/geo/geo.ts`), nunca un servicio de afuera. Un distrito está en una sola zona
  en toda la tienda (`checkZonesIn`).
- Se empieza por el punto de despacho (`store.ship_from_lat/lng`; `ship_from` es su distrito, que
  sale del punto). La propuesta de zonas es `proposeZones` de `delivery.ts`, por la distancia a la
  capital de cada distrito; el servidor la vuelve a calcular al confirmar (`confirmProposal`). Una
  tienda sin punto se ve en la plaza de su distrito, «por confirmar».
- La ciudad de la tienda es la provincia de su punto y las de capital a menos de 30 km (`cityArea`).
  Sofi lee el distrito que nombra la clienta primero ahí (`districtFromWords` con la ciudad).
- Donde no hay distritos que usar (la provincia sin todas sus formas, o fuera del Perú) las zonas son
  anillos de km desde el punto (`maxKm`, sin distritos): lo decide gestorIA, no la tienda.
- El precio de un envío sale solo de `deliveryPriceOf` (`apps/api/src/delivery.ts`), con el pago
  al recibir y el envío gratis por zona (`payOnDeliveryOf`, `freeFromOf`): pedidos, «Cambiar»,
  cambios y Sofi la usan; nadie más calcula el envío. Con anillos, la zona sale de la distancia de
  la cuadra de la tienda (`ringKm`, no su punto exacto: la tienda en línea dice la zona de cualquier
  lugar) al punto de la clienta. Cuándo llega se cuenta en la hora de la tienda.
- Lo que llega a un lugar (el reparto, el recojo con su horario, la agencia y el ajuste que produjo
  cada dato) es una sola cuenta, `placeFacts` de `delivery-facts.ts`: la usan `view_shipping`, «Probar una
  dirección» y «Así lo dice Sofi» (`delivery-preview.ts`). La vista previa de un cajón corre en el
  servidor con su borrador (`withDraft`), sin guardar.
- Nada que cambie el dinero o lo que ve la clienta se guarda con un toque: el envío gratis, el pago
  al recibir y el viaje fallido van en «Reglas» (`saveDeliveryRules`, una transacción sobre la
  versión vista); encender o apagar el reparto, el recojo o la agencia, en su cajón o confirmando.
- En Entregas y Despachos se comprueba WebGL2 antes de crear MapLibre. Si falta o falla el mapa,
  Leaflet dibuja el fondo propio con los datos locales. Entregas conserva la selección de distritos
  y los colores de zona; Despachos, los repartidores y sus paradas. Si también falla Leaflet, se
  avisa junto a la lista, que sigue disponible. Con MapLibre, Entregas pasa al fondo propio tras
  tres segundos sin OpenFreeMap. Google, solo por enlace.
- Al escribir una dirección se proponen solo distritos, y los pone `places.ts` con su zona (ADR 0266). El
  buscador de calles (`address-finder.ts`, Geoapify) está apagado, sin clave: el dueño lo descartó, y no
  se enciende ni se promete en la Ayuda.
- Un punto se guarda solo si es seguro (`safePoint`: puerta exacta, ubicación de hasta 100 m, link o pin
  movido); si no, se guarda el texto con su distrito. El pin no es obligatorio y el número lo escribe la
  persona. El campo es uno (`apps/app/src/address/`) para «Vender», el local, «Probar» y la tienda en
  línea.
- Las franjas de una zona son de las de la tienda (`store.delivery_slots`): no hay otra lista.
- Quién paga el viaje fallido es `store.failed_trip`: Sofi lo dice antes de que pague y, si lo paga la
  clienta, «No se entregó» deja el cargo del viaje en el saldo del pedido (abajo, «El pago contra
  entrega»).
