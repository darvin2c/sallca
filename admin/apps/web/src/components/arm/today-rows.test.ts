import { describe, expect, it } from "vitest"
import type { InboxItem } from "./inbox-api"
import { queuesToShow } from "./today-queues"
import { type Today, type TodayTask, waitRowsOf } from "./today-rows"

const NOW = new Date("2026-12-21T15:00:00Z")
const ME = "ada"
const today = (over: Partial<Today> = {}): Today => ({
  today: "2026-12-21",
  kairosReady: { items: [] } as unknown as Today["kairosReady"],
  tasks: [],
  cooling: [],
  atRisk: [],
  prospects: [],
  support: [],
  owners: [],
  expiring: [],
  trials: [],
  ...over,
})
const task = (over: Partial<TodayTask>): TodayTask => ({
  id: "t1",
  clientId: "c1",
  clientName: "Dental Uno",
  product: "dental",
  kind: "llamar",
  title: "Llamar",
  dueOn: "2026-12-21",
  assignee: { userId: ME, name: "Ada" },
  byKairos: false,
  overdue: false,
  why: "Para hoy",
  ...over,
})
const mail = (over: Partial<InboxItem>) =>
  ({
    kind: "correo",
    id: "m1",
    state: "te_toca",
    subject: "Consulta",
    preview: null,
    lastInboundAt: "2026-12-21T14:00:00Z",
    client: { id: "c1", name: "Dental Uno", product: "dental" },
    attendedBy: null,
    ...over,
  }) as unknown as InboxItem
const rows = (data: Today, inbox: InboxItem[] = []) =>
  waitRowsOf(data, inbox, { userId: ME, isAdmin: true }, NOW)

describe("«Te esperan» de Hoy", () => {
  it("junta todo lo de un cliente en una sola fila, y primero lo que nos escribió", () => {
    const [row, ...rest] = rows(today({ tasks: [task({})] }), [mail({})])
    expect(rest).toEqual([])
    expect(row?.items.map((item) => item.kind)).toEqual(["responder", "tarea"])
  })

  it("pone lo atrasado arriba, también dentro de la fila", () => {
    const list = rows(
      today({
        tasks: [
          task({}),
          task({ id: "t2", clientId: "c2", clientName: "Óptica Dos", overdue: true }),
          task({ id: "t3", clientId: "c2", clientName: "Óptica Dos" }),
        ],
      }),
      [mail({})],
    )
    expect(list.map((row) => row.name)).toEqual(["Óptica Dos", "Dental Uno"])
    expect(list[0]?.items.map((item) => item.late)).toEqual([true, false])
  })

  it("no repite las presentaciones, que van arriba, ni a quien todavía no es cliente", () => {
    expect(rows(today({ tasks: [task({ kind: "presentacion" })] }), [mail({ client: null })])).toEqual([])
  })

  it("«Lo mío» es lo asignado, lo de alguien ausente y lo que nadie atiende", () => {
    const list = rows(
      today({
        tasks: [
          task({ id: "otra", clientId: "c2", assignee: { userId: "sol", name: "Sol" } }),
          task({ id: "ausente", clientId: "c3", assignee: { userId: "sol", name: "Sol" }, absentAssignee: true }),
        ],
      }),
      [mail({}), mail({ id: "m2", client: { id: "c4", name: "X", product: "dental" } as never, attendedBy: { id: "sol", name: "Sol" } as never })],
    )
    const mine = Object.fromEntries(list.map((row) => [row.key, row.items[0]?.mine]))
    expect(mine).toEqual({ c1: true, c2: false, c3: true, c4: false })
  })
})

it("«Además» trae los avisos de la plataforma con algo, y no repite lo del menú ni una cola nueva la esconde", () => {
  const queue = (key: string, count: number) => ({ key, label: key, count, description: "" })
  expect(
    queuesToShow([
      queue("waitlist", 3),
      queue("support-open", 2),
      queue("complaints", 1),
      queue("payments", 0),
      queue("backup", 1),
      queue("recovery", 1),
      queue("una-nueva", 4),
    ]).map((item) => item.key),
  ).toEqual(["backup", "recovery", "una-nueva"])
})
