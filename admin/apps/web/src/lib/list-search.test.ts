import { afterEach, describe, expect, it, vi } from "vitest"
import {
  clientSearchOf,
  clientsSearchFromWaitlist,
  clientsSearchOf,
  clientTabFromOrganization,
  rememberClientsSearch,
  rememberedClientsSearch,
  supportSearchOf,
  waitlistSearchOf,
} from "./list-search"

/** Como junta TanStack Router la búsqueda de la dirección con la de la ruta: `{ ...cruda, ...ruta }`. */
const merged = (
  raw: Record<string, unknown>,
  parse: (search: Record<string, unknown>) => object,
) => ({ ...raw, ...parse(raw) })

describe("lo que la cola de soporte lee de la dirección", () => {
  it("un valor que no sirve se ignora: no llega a la API ni al selector", () => {
    const search = merged(
      { estado: "todos", tipo: "xyz", quien: "xyz", pestana: "xyz" },
      supportSearchOf,
    )
    expect(search).toEqual({
      caso: undefined,
      clinica: undefined,
      estado: undefined,
      tipo: undefined,
      quien: undefined,
      pestana: undefined,
    })
  })

  it("lo que sirve queda como estaba", () => {
    expect(
      supportSearchOf({
        estado: "resuelto",
        tipo: "problema",
        quien: "mios",
        pestana: "metricas",
        caso: "c1",
        clinica: "org",
      }),
    ).toEqual({
      estado: "resuelto",
      tipo: "problema",
      quien: "mios",
      pestana: "metricas",
      caso: "c1",
      clinica: "org",
    })
  })
})

describe("lo que la lista de espera lee de la dirección", () => {
  it("una etapa o un producto que no existen se ignoran", () => {
    const search = merged({ etapa: "xyz", producto: "¡no!" }, waitlistSearchOf)
    expect(search).toMatchObject({ etapa: undefined, producto: undefined })
  })

  it("«Por revisar» es sin etapa, el nombre de antes sigue sirviendo y la búsqueda numérica es texto", () => {
    expect(waitlistSearchOf({ etapa: "por_revisar" }).etapa).toBeUndefined()
    expect(merged({ estado: "entro" }, waitlistSearchOf)).toMatchObject({
      etapa: "entro",
      estado: undefined,
    })
    expect(waitlistSearchOf({ q: 987654321, producto: "medical", solicitud: "s1" })).toMatchObject({
      q: "987654321",
      producto: "medical",
      solicitud: "s1",
    })
  })
})

describe("lo que Clientes lee de la dirección", () => {
  afterEach(() => vi.unstubAllGlobals())

  it("cada clave va siempre: lo que no sirve queda vacío y no llega a la API", () => {
    const search = merged(
      {
        vista: "xyz",
        ver: "xyz",
        producto: "¡no!",
        responsable: "a b;c",
        cliente: "a b;c",
        pagina: "-2",
      },
      clientsSearchOf,
    )
    expect(search).toEqual({
      vista: undefined,
      producto: undefined,
      ver: undefined,
      responsable: undefined,
      cliente: undefined,
      q: undefined,
      pagina: undefined,
    })
  })

  it("«Por vender» y la página 1 no se escriben; lo demás queda como estaba", () => {
    expect(clientsSearchOf({ vista: "por_vender", pagina: 1 })).toMatchObject({
      vista: undefined,
      pagina: undefined,
    })
    expect(
      clientsSearchOf({
        vista: "activos",
        ver: "tablero",
        // Una app que no está en este repositorio también filtra.
        producto: "app-ajena",
        responsable: "mio",
        cliente: "c1",
        q: 987654321,
        pagina: "3",
      }),
    ).toEqual({
      vista: "activos",
      ver: "tablero",
      producto: "app-ajena",
      responsable: "mio",
      cliente: "c1",
      q: "987654321",
      pagina: 3,
    })
  })

  it("«Con cuenta» de un enlace guardado abre «En alta»", () => {
    expect(clientsSearchOf({ vista: "con_cuenta" }).vista).toBe("en_alta")
    expect(clientsSearchOf({ vista: "en_alta" }).vista).toBe("en_alta")
  })

  it("la ficha abre en Resumen y Todo sin escribirlos", () => {
    expect(merged({ tab: "resumen", historial: "todo" }, clientSearchOf)).toEqual({
      tab: undefined,
      historial: undefined,
    })
    expect(clientSearchOf({ tab: "pagos", historial: "venta" })).toEqual({
      tab: "pagos",
      historial: "venta",
    })
    expect(clientSearchOf({ tab: "xyz", historial: "xyz" })).toEqual({
      tab: undefined,
      historial: undefined,
    })
    // Los filtros de antes: «Contactos» es Conversaciones; «Cuenta y pagos» se partió y abre Todo.
    expect(clientSearchOf({ historial: "contactos" }).historial).toBe("conversaciones")
    expect(clientSearchOf({ historial: "cuenta" }).historial).toBeUndefined()
    expect(clientSearchOf({ tab: "conversaciones", historial: "plan" })).toEqual({
      tab: "conversaciones",
      historial: "plan",
    })
  })

  it("los enlaces de antes abren lo equivalente", () => {
    expect(
      clientsSearchFromWaitlist(
        waitlistSearchOf({ etapa: "entro", producto: "medical", q: "Ana" }),
      ),
    ).toMatchObject({
      vista: "en_alta",
      producto: "medical",
      q: "Ana",
    })
    expect(clientsSearchFromWaitlist(waitlistSearchOf({ etapa: "paga" })).vista).toBe("activos")
    expect(clientsSearchFromWaitlist(waitlistSearchOf({ etapa: "descartada" })).vista).toBe(
      "no_entraron",
    )
    expect(clientsSearchFromWaitlist(waitlistSearchOf({})).vista).toBeUndefined()
    expect(clientTabFromOrganization("gastos")).toBe("uso")
    expect(clientTabFromOrganization("carga")).toBe("alta")
    expect(clientTabFromOrganization("resumen")).toBeUndefined()
    expect(clientTabFromOrganization(undefined)).toBeUndefined()
  })

  it("«← Clientes» vuelve con lo que se miraba, y sin almacenamiento abre limpia", () => {
    const store = new Map<string, string>()
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    })
    rememberClientsSearch({ vista: "no_entraron", producto: "dental" })
    expect(rememberedClientsSearch()).toMatchObject({ vista: "no_entraron", producto: "dental" })
    vi.stubGlobal("sessionStorage", {
      getItem: () => {
        throw new Error("bloqueado")
      },
      setItem: () => {
        throw new Error("bloqueado")
      },
    })
    expect(() => rememberClientsSearch({ vista: "activos" })).not.toThrow()
    expect(rememberedClientsSearch().vista).toBeUndefined()
  })
})
