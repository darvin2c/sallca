# 0266 · Una sola dirección entre WhatsApp y la tienda en línea, con su pin

Fecha: 2026-12-31 · Estado: aceptada · Completa la [0243](0243-gestoria-entregas-con-el-mapa-real.md)
(el punto de despacho y «Probar una dirección»)

## Problema

La dirección era un texto. Sin punto, quien reparte buscaba una calle en toda la ciudad y a veces
llegaba a otra puerta, y la zona se elegía a mano. La ubicación que la clienta mandaba por WhatsApp no
se usaba en la tienda en línea, que la volvía a pedir, y ninguno de los dos lados sabía cuál valía.

## Decisión y motivo

- **Sin buscador de calles, por ahora.** Al escribir se proponen solo los distritos, que son nuestros. El
  de calles quedó hecho detrás de una función (`AddressFinder`, con Geoapify) y apagado: sus mapas son
  los de OpenStreetMap, que en el Perú casi no traen el número de la puerta. Las calles se harán con la
  cuenta de Google de cada tienda.
- **El distrito y la zona de un punto los calcula gestorIA** (`placeFactsOf`): el precio no puede depender
  de un servicio de afuera. Un buscador apagado, sin red o pasado su tope nunca frena una venta.
- **Un punto se guarda solo si es seguro:** la puerta exacta, su ubicación con error de hasta 100 m, un
  link o el pin que alguien movió. Si solo se encontró la calle, el pin se ve y se pide moverlo, pero no
  se guarda: es peor un punto en otra puerta que ninguno. Entonces va escrito el distrito.
- **El pin no es obligatorio**, y el número de la puerta lo escribe siempre la persona: el del mapa puede
  ser el de la casa de al lado.
- **Vale lo último que dio**, en el chat o en la tienda. Con el pedido anotado, otra ubicación de la
  misma zona se cambia sola; de otra zona cambia el envío prometido, así que queda en «Te toca» y
  decide quien atiende.
- **La tienda en línea nunca muestra ni el punto ni la calle que mandó por WhatsApp**, solo el
  distrito: el enlace personal pudo abrirlo otra persona.
- **Un anillo de km se cuenta desde la cuadra del local** (`ringKm`), no desde su puerta: la tienda en
  línea dice la zona de cualquier lugar, y el local puede ser una casa. Es la misma cuenta en el chat y en
  «Vender», para que el precio sea uno; el borde de una zona se mueve hasta 400 m.
- **El punto va al final del texto de la dirección**, como ya lo guardaba el pedido. Sin migración.
- **Reparto recibe la dirección limpia y lo que abre «Mapa»** (`place`, `mapUrl`) al lado de `address`,
  que se queda para los teléfonos que no actualizaron.

## Alternativas descartadas

- **Google Places con una clave de gestorIA:** encuentra más números, pero cobra por búsqueda y no deja
  usar sus resultados sobre otro mapa. Con la cuenta de cada tienda queda para después.
- **Guardar también el punto aproximado, con una marca:** la marca se pierde en el camino y el
  repartidor lo toma por exacto.
- **Columnas para el punto:** toda la app lo lee del texto; se hará si hay que buscar pedidos por lugar.

## Consecuencias

- Lo que se escribe en el campo no sale de gestorIA. El mapa sí se pide a OpenFreeMap, y la política de
  privacidad lo nombra.
- Encender un buscador de calles pide antes probarlo con direcciones del Perú, sumar a su proveedor en
  la política de privacidad y volver a decirlo en la Ayuda. Su tope diario se cuenta en la memoria del
  servidor: con varios servidores hay que pasarlo a la base.

## Referencias

`gestoria/apps/api/src/address-finder.ts`, `places.ts` y `chat-location.ts`;
`gestoria/apps/app/src/address/pin.ts`; `destinationOf` en `courier-app.ts`.
