import type { ExpoConfig } from "expo/config"
import { afterEach, expect, it, vi } from "vitest"

/** La configuración lee el entorno al cargarse: cada caso la vuelve a cargar con el suyo. */
async function load(distribution?: "play") {
  vi.resetModules()
  vi.stubEnv("EXPO_PUBLIC_PREVIEW", "0")
  vi.stubEnv("ANDROID_VERSION_CODE", "3")
  if (distribution) vi.stubEnv("EXPO_PUBLIC_DISTRIBUTION", distribution)
  return ((await import("./app.config")) as { default: ExpoConfig }).default
}
afterEach(() => vi.unstubAllEnvs())

const locationPlugin = (config: ExpoConfig) =>
  config.plugins?.find((p) => Array.isArray(p) && p[0] === "expo-location") as [string, Record<string, boolean>]

it("la de Google Play no pide la ubicación todo el tiempo ni instala APK, y se actualiza solo desde Play", async () => {
  const config = await load("play")
  expect(config.android?.package).toBe("com.gestoria24.reparto")
  expect(config.android?.blockedPermissions).toEqual([
    "android.permission.REQUEST_INSTALL_PACKAGES",
    "android.permission.ACCESS_BACKGROUND_LOCATION",
    "android.permission.RECORD_AUDIO",
    "android.permission.SYSTEM_ALERT_WINDOW",
  ])
  expect(config.android?.permissions).not.toContain("REQUEST_INSTALL_PACKAGES")
  expect(locationPlugin(config)[1]).toEqual({
    isAndroidBackgroundLocationEnabled: false,
    isAndroidForegroundServiceEnabled: true,
  })
  expect(config.updates?.enabled).toBe(false)
})

it("el APK de la web sigue igual: ubicación todo el tiempo, su instalador y actualizaciones por aire", async () => {
  const config = await load()
  expect(config.android?.package).toBe("com.gestoria24.reparto")
  expect(config.android?.blockedPermissions).toEqual([])
  expect(config.android?.permissions).toContain("REQUEST_INSTALL_PACKAGES")
  expect(locationPlugin(config)[1].isAndroidBackgroundLocationEnabled).toBe(true)
  expect(config.updates?.enabled).toBe(true)
})
