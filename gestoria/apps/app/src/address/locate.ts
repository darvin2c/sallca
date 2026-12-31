import type { LngLat } from "../lib/zones"

/** Dónde está este equipo y con cuántos metros de error. Si no se puede, falla con el porqué. */
export function locate(): Promise<{ point: LngLat; accuracy: number }> {
  return new Promise((resolve, reject) => {
    if (!("geolocation" in navigator)) {
      reject(new Error("Este navegador no da tu ubicación"))
      return
    }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) =>
        resolve({ point: [coords.longitude, coords.latitude], accuracy: coords.accuracy }),
      (error) =>
        reject(
          new Error(
            error.code === error.PERMISSION_DENIED
              ? "No diste permiso para ver tu ubicación"
              : "No pudimos saber dónde estás",
          ),
        ),
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 60_000 },
    )
  })
}
