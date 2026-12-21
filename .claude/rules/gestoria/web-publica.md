---
paths:
  - "gestoria/apps/web/**"
---

# La web pública de gestorIA

Reglas de `gestoria/AGENTS.md` para este tema. Las rutas que no empiezan en una carpeta raíz parten de `gestoria/`.

## La web pública

- `gestoria24.com` es `apps/web`: Astro armado una vez al publicar, solo archivos en el Worker
  `gestoria-sitio`, aparte de la app (`gestoria-web`) y de las webs de las clínicas. No usa nada
  de `clinics/apps/web` de las clínicas (lo vigila `src/lib/boundaries.test.ts`).
- Existen siempre `/terminos`, `/privacidad` y `/contacto`: los enlazan los correos de la cuenta.
  El armado lo comprueba (`gestoria/apps/web/scripts/check-build.mjs`) y no se publica sin ellas.
- Solo dice lo que gestorIA hace; lo que todavía no existe va como «pronto» y nunca se muestra como
  pantalla. El precio es el que definió el usuario: USD 19 al mes, que vuelven como saldo, más el
  1 % del total (con el envío) de cada venta completada: pagada y entregada, o despachada por
  agencia, venga de donde venga; lo devuelto se descuenta. Términos y
  Privacidad llevan «[Por completar]» en lo que falta y, mientras tengan marcas, `noindex` y fuera
  del mapa del sitio; los datos de la empresa son los de odentia32.com/privacidad.
- El botón principal es el WhatsApp de ventas (`vars.SALES_WHATSAPP`) mientras los chats esperan a
  Meta; `TIENDAS_ABIERTAS` en `src/lib/site.ts` lo pasa a «Crea tu tienda» cuando el usuario lo
  decida. «Entrar» lleva al ingreso de la app.
- «Producto» separa los agentes (Sofi y Argos, que trabajan solos) de las funciones (lo que la
  tienda usa en la app), en la cabecera y en el pie (`SITE_MAP.agentes` y `SITE_MAP.funciones`).
  Las páginas de los agentes usan las escenas del Inicio (`src/components/scenes/`) y las suyas
  (`src/scripts/agents.ts`, `src/styles/agents.css`).
- Las páginas del plan están en `SITE_MAP` de `src/lib/site.ts`: mientras una no existe,
  la cabecera y el pie llevan a su parte del Inicio o no la muestran; al armarla pasa a `lista`.
- El diseño es propio (web v5, versión clara del lienzo): `src/styles/base.css` (blanco, grises
  neutros, el verde de WhatsApp #25D366 en superficies y #12804A en botones, con letra blanca, y textos chicos;
  la palabra o la cifra grande sobre claro, #189A54, que se lee; Geist fina con
  la palabra clave en Instrument Serif cursiva), `home.css` y `pages.css`. La cabecera es transparente sobre el héroe y blanca con desenfoque al bajar. Las
  pantallas de la app son capturas reales de la tienda de ejemplo (`src/assets/screens/`), enteras
  y con `astro:assets`; nunca dibujadas ni recortadas. El chat del héroe va en código: es lo que ve
  la clienta, no la app.
- Sofi es el objeto vivo de la web: un globo de chat de vidrio verde con un shader propio
  (`@gestoria/sofi`, el mismo de la moto del seguimiento y del ingreso a la app: no se copia; la web lo mueve
  en `src/scripts/sofi.ts`, con three.js cargado aparte), en un solo lienzo fijo que viaja a cada
  `[data-sofi]` (su valor es el humor): flota, da saltitos, mueve la colita al hablar y da una vuelta
  al festejar. El chat del héroe se puede tocar y dice que sus respuestas son de muestra. El mar de
  puntos de los rubros es WebGL puro (`src/scripts/dots.ts`). El movimiento del Inicio es GSAP con ScrollTrigger y Lenis
  (`src/scripts/home.ts`): sin JavaScript o con «reducir movimiento», la página está completa y
  quieta (lo que se esconde para entrar depende de la clase `mueve`).
- El logo es el de la marca común guardado como archivo (`src/assets/`, lo vigila `brand.test.tsx`).
