// Los colores del vidrio de Sofi para el shader. Sin DOM ni three.js, así se prueba aparte.

/** Un color para el shader, de 0 a 1 y sin pasar por la corrección de color. */
export type Channels = [number, number, number]

export type SofiPalette = {
  /** El color de la tienda, tal cual. */
  color: string
  body: string
  deep: string
  light: string
  /** El rebote de luz del piso y el halo. */
  bounce: Channels
  rim: Channels
  caustic: Channels
  /** La parte de abajo del estudio que el vidrio refleja. */
  floor: Channels
  /** La película fina del borde: cuánto se tiñe (`tintAmount`) y de qué. */
  tint: Channels
  tintAmount: number
}

/** El verde de gestorIA (el de WhatsApp): la paleta de Sofi cuando nadie pide otra. */
export const SOFI_GREEN: SofiPalette = {
  color: "#25d366",
  body: "#26d968",
  deep: "#129a46",
  light: "#b4f5c8",
  bounce: [0.15, 0.83, 0.42],
  rim: [0.5, 0.95, 0.68],
  caustic: [0.72, 1, 0.55],
  floor: [0.07, 0.34, 0.17],
  tint: [1, 1, 1],
  tintAmount: 0,
}
