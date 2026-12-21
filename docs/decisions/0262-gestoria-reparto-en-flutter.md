# 0262 · gestorIA Reparto se hace en Flutter y se actualiza con un APK completo

Fecha: 2026-12-21 · Estado: aceptada · Decisión del dueño (sustituye a
[0250](0250-gestoria-reparto-actualizaciones-por-aire.md) y, en la herramienta, a
[0249](0249-gestoria-reparto-es-una-app-android.md))

## Problema

Reparto estaba en React Native con Expo. El dueño aprobó un lienzo nuevo de toda la app y decidió
hacerlo en Flutter, sabiendo que así los cambios ya no llegan solos al celular.

## Decisión y motivo

- **Flutter, solo Android**, en la misma carpeta (`gestoria/apps/reparto-android`), con el mismo
  paquete, la misma llave y la misma API. Las pantallas las dibuja la app, igual en cualquier
  celular; lo del sistema (avisos, permisos, llavero, cámara) va en un canal propio en Kotlin.
- **Quien actualiza no pierde nada**: la app lee la sesión, los datos cifrados y la cola de lo
  marcado sin señal donde los dejó la versión 2.
- **Cada cambio es un APK nuevo** y «Actualizar». Flutter no tiene actualizaciones por aire propias,
  y las de un tercero (Shorebird) piden su servicio y su cuenta.
- **El contrato con la API es un ejemplo compartido** (`test/contract.json`): la app ya no puede
  importar los tipos de `courier-view.ts`, así que cada lado prueba el mismo archivo.

## Alternativas descartadas

- Aplicar el lienzo en React Native: conservaba las actualizaciones por aire; el dueño prefirió
  Flutter.
- Shorebird: un servicio de fuera en medio de lo que corre en el celular de cada repartidor.

## Consecuencias

- Un arreglo urgente pide que cada repartidor toque «Actualizar». Si el servidor deja de entender una
  versión, `minimum` en el manifiesto lo exige.
- Los celulares con la versión 2 siguen preguntando por aire a `/api/courier/updates`, que responde
  con lo último publicado. No se publica nada nuevo ahí; se quita cuando nadie tenga la 2.
- Quien toque Reparto necesita Flutter y Java 21, además de lo del monorepo.

## Referencias

`gestoria/apps/reparto-android/README.md`, `.github/workflows/courier-android.yml`,
`gestoria/apps/api/src/courier-contract.test.ts`.
