import { Button, cn, Tabs, TabsList, TabsTrigger, toast } from "@shared/ui"
import { Switch } from "@shared/ui/components/switch"
import { ToggleGroup, ToggleGroupItem } from "@shared/ui/components/toggle-group"
import {
  DatePickerButton,
  ErrorState,
  FormDrawer,
  FormFieldGroup,
  RadioChips,
  SkeletonRegion,
  TimeSelect,
  useAppForm,
  useFormSurface,
} from "@shared/ui-patterns"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { CalendarX, Plus, Trash2 } from "lucide-react"
import { type ReactNode, useId, useState } from "react"
import { api } from "./lib/api"
import { clockOf } from "./lib/appointments"
import { firstName, SUMMARY_KEY } from "./lib/home"
import { storeToday } from "./lib/orders"
import {
  BLOCKS_KEY,
  dayLabel,
  instantIn,
  localOfWeek,
  PAY_TIMING_WORDS,
  type PayTiming,
  payTimingWords,
  percentProblem,
  rangesOfWeek,
  rowWords,
  SCHEDULE_KEY,
  type ScheduleBlock,
  type ScheduleSettings,
  splitDaysOf,
  WEEK,
  type WeekRow,
  weekOfLocal,
  weekOfRanges,
  weekProblem,
} from "./lib/schedule"
import { StoreHeader, useStoreContext } from "./stores"

/**
 * Ajustes › Horario de atención (solo tiendas de servicios): lo que decide qué horas se ofrecen.
 * El horario del local (`store_agent.team_hours`, el mismo de «Datos de la tienda»), el de cada
 * persona que atiende, los feriados y los bloqueos. Cada uno en su tarjeta, con «Cambiar», que abre
 * su cajón. Las horas libres las calcula el servidor (`apps/api/src/appointments.ts`).
 */

/** Una tarjeta del resumen: su título, «Cambiar» y lo que dice. */
export function SettingCard({
  title,
  onChange,
  wide,
  children,
}: {
  title: string
  onChange?: () => void
  wide?: boolean
  children: ReactNode
}) {
  const id = useId()
  return (
    <section
      aria-labelledby={id}
      className={cn(
        "elevated flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-4 sm:p-5",
        wide && "@2xl:col-span-2",
      )}
    >
      <div className="flex items-center justify-between gap-3">
        <h2 id={id} className="text-base font-semibold">
          {title}
        </h2>
        {onChange ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={`Cambiar: ${title}`}
            className="shrink-0 max-sm:min-h-11"
            onClick={onChange}
          >
            Cambiar
          </Button>
        ) : null}
      </div>
      {children}
    </section>
  )
}

type Editing =
  | { kind: "local" }
  | { kind: "person"; userId: string }
  | { kind: "holidays" }
  | { kind: "blocks" }

export function SchedulePage() {
  const { store } = useStoreContext()
  const canEdit = store.permissions.includes("settings")
  const today = storeToday(store.timeZone)
  const schedule = useQuery({
    queryKey: SCHEDULE_KEY(store.id),
    queryFn: () => api<ScheduleSettings>(`/api/stores/${store.id}/schedule`),
  })
  const seesBlocks = store.permissions.includes("sales.handle")
  const to = new Date(`${today}T12:00:00Z`)
  to.setUTCDate(to.getUTCDate() + 60)
  const blocks = useQuery({
    queryKey: BLOCKS_KEY(store.id),
    queryFn: async () =>
      (
        await api<{ blocks: ScheduleBlock[] }>(
          `/api/stores/${store.id}/schedule/blocks?from=${today}&to=${to.toISOString().slice(0, 10)}`,
        )
      ).blocks,
    enabled: seesBlocks,
  })
  const [editing, setEditing] = useState<Editing | null>(null)
  // Quién se ve en las pestañas: «local» o el id de una persona (`?de=` lo trae de Equipo).
  const [who, setWho] = useState(
    () =>
      new URLSearchParams(typeof window === "undefined" ? "" : window.location.search).get("de") ??
      "local",
  )
  const change = (next: Editing) => (canEdit ? () => setEditing(next) : undefined)
  const data = schedule.data
  const close = () => setEditing(null)
  return (
    <>
      <StoreHeader
        title="Horario de atención"
        subtitle="Con él se ofrecen las horas: el del local, el de cada persona, los feriados y los bloqueos."
      />
      {schedule.isPending ? (
        <SkeletonRegion message="Cargando el horario" className="grid gap-4 @2xl:grid-cols-2">
          {[0, 1, 2, 3].map((card) => (
            <div key={card} className="elevated h-28 rounded-xl border bg-card" />
          ))}
        </SkeletonRegion>
      ) : !data ? (
        <ErrorState error={schedule.error} onRetry={() => void schedule.refetch()} />
      ) : (
        <div className="@container">
          <div className="grid gap-4 @2xl:grid-cols-2">
            <HoursCard
              schedule={data}
              who={who}
              onWho={setWho}
              onChange={canEdit ? (next) => setEditing(next) : undefined}
            />

            <SettingCard title="Feriados" onChange={change({ kind: "holidays" })}>
              {canEdit ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="w-fit max-sm:min-h-11"
                  onClick={() => setEditing({ kind: "holidays" })}
                >
                  <Plus aria-hidden />
                  Agregar feriado
                </Button>
              ) : null}
              {data.holidays.length === 0 ? (
                <p className="text-sm text-muted-foreground">Todavía no marcaste feriados.</p>
              ) : (
                <ul className="flex flex-col gap-1 text-sm">
                  {data.holidays.slice(0, 4).map((holiday) => (
                    <li key={holiday.day}>
                      <span className="font-medium capitalize">{dayWords(holiday.day)}</span>
                      <span className="text-muted-foreground"> · {holiday.name}</span>
                    </li>
                  ))}
                  {data.holidays.length > 4 ? (
                    <li className="text-muted-foreground">y {data.holidays.length - 4} más</li>
                  ) : null}
                </ul>
              )}
            </SettingCard>

            {seesBlocks ? (
              <SettingCard title="Bloqueos" onChange={change({ kind: "blocks" })}>
                {blocks.isPending ? (
                  <p className="text-sm text-muted-foreground">Cargando…</p>
                ) : blocks.isError ? (
                  <p className="text-sm text-muted-foreground">No pudimos leer los bloqueos.</p>
                ) : blocks.data.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    Sin bloqueos en los próximos 60 días.
                  </p>
                ) : (
                  <ul className="flex flex-col gap-1 text-sm">
                    {blocks.data.slice(0, 4).map((block) => (
                      <li key={block.id}>{blockWords(block, data, store.timeZone)}</li>
                    ))}
                    {blocks.data.length > 4 ? (
                      <li className="text-muted-foreground">y {blocks.data.length - 4} más</li>
                    ) : null}
                  </ul>
                )}
              </SettingCard>
            ) : null}
          </div>
        </div>
      )}
      {data && editing?.kind === "local" ? (
        <LocalHoursForm schedule={data} onClose={close} />
      ) : null}
      {data && editing?.kind === "person" ? (
        <PersonHoursForm
          key={editing.userId}
          schedule={data}
          userId={editing.userId}
          onClose={close}
        />
      ) : null}
      {data && editing?.kind === "holidays" ? (
        <HolidaysForm schedule={data} today={today} onClose={close} />
      ) : null}
      {data && editing?.kind === "blocks" ? (
        <BlocksForm schedule={data} blocks={blocks.data ?? []} today={today} onClose={close} />
      ) : null}
    </>
  )
}

/** «lun 8 dic» con el año si no es este. */
function dayWords(day: string): string {
  return new Intl.DateTimeFormat("es-PE", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  })
    .format(new Date(`${day}T12:00:00Z`))
    .replace(/\./g, "")
    .replace(",", "")
}

/** «Camila · vie 25 dic, 1:00 p. m. a 3:00 p. m. · Almuerzo». */
function blockWords(block: ScheduleBlock, schedule: ScheduleSettings, zone: string): string {
  const who = block.staffUserId
    ? (schedule.members.find((m) => m.userId === block.staffUserId)?.name ?? "Alguien")
    : "Todo el local"
  const startDay = storeToday(zone, new Date(block.startsAt))
  const endDay = storeToday(zone, new Date(block.endsAt))
  const when =
    startDay === endDay
      ? `${dayWords(startDay)}, ${clockOf(block.startsAt, zone)} a ${clockOf(block.endsAt, zone)}`
      : `${dayWords(startDay)} ${clockOf(block.startsAt, zone)} a ${dayWords(endDay)} ${clockOf(block.endsAt, zone)}`
  return [who, when, block.reason].filter(Boolean).join(" · ")
}

/** Las pestañas Local · cada persona y su tabla de siete días; «Cambiar» abre el cajón de la pestaña. */
function HoursCard({
  schedule,
  who,
  onWho,
  onChange,
}: {
  schedule: ScheduleSettings
  who: string
  onWho: (next: string) => void
  onChange?: (next: Editing) => void
}) {
  const people = schedule.members.filter((member) => member.attends)
  const person = people.find((member) => member.userId === who)
  const current = person ? person.userId : "local"
  const week = person ? weekOfRanges(person.workHours) : weekOfLocal(schedule.openingHours)
  const empty = person ? person.workHours.length === 0 : !schedule.openingHours
  const title = person ? `Horario de ${firstName(person.name)}` : "Horario del local"
  return (
    <div className="flex min-w-0 flex-col gap-3 @2xl:col-span-2">
      <Tabs value={current} onValueChange={(next) => onWho(String(next))}>
        <TabsList aria-label="De quién es el horario" className="group-data-horizontal/tabs:h-11">
          <TabsTrigger value="local" className="min-h-9 px-4 touch:min-h-11">
            Local
          </TabsTrigger>
          {people.map((member) => (
            <TabsTrigger
              key={member.userId}
              value={member.userId}
              className="min-h-9 px-4 touch:min-h-11"
            >
              {firstName(member.name)}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <SettingCard
        title={title}
        wide
        onChange={
          onChange
            ? () => onChange(person ? { kind: "person", userId: person.userId } : { kind: "local" })
            : undefined
        }
      >
        {empty ? (
          <p className="text-sm text-muted-foreground">
            {person
              ? "Sin horario no se le ofrecen horas."
              : "Sin horario del local no se ofrecen horas. Es el mismo de Datos de la tienda."}
          </p>
        ) : (
          <ul className="flex flex-col divide-y rounded-lg border">
            {week.map((row) => (
              <li
                key={row.day}
                className="flex items-center justify-between gap-3 px-3 py-2 text-sm"
              >
                <span className="font-medium">{dayLabel(row.day)}</span>
                <span className={cn(!row.open && "text-muted-foreground")}>{rowWords(row)}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="text-sm text-muted-foreground">
          {person
            ? "Atiende dentro del horario del local."
            : "Fuera de estas horas no se ofrecen citas. Cada persona tiene el suyo, dentro de este."}
        </p>
        {people.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Nadie atiende todavía. Elige quién atiende en Equipo.
          </p>
        ) : null}
      </SettingCard>
    </div>
  )
}

/** Los días de la semana como botones: se elige uno o varios. */
function _DaysField({
  legend,
  value,
  onChange,
}: {
  legend: string
  value: number[]
  onChange: (next: number[]) => void
}) {
  return (
    <FormFieldGroup legend={legend}>
      {(control) => (
        <ToggleGroup
          aria-label={legend}
          aria-describedby={control.describedBy}
          multiple
          spacing={1}
          className="flex-wrap"
          value={value.map(String)}
          onValueChange={(next: unknown[]) =>
            onChange(
              next
                .map(Number)
                .filter((d) => d >= 1 && d <= 7)
                .sort((a, b) => a - b),
            )
          }
        >
          {WEEK.map((day) => (
            <ToggleGroupItem
              key={day.value}
              value={String(day.value)}
              aria-label={day.label}
              variant="outline"
              className="min-h-11 min-w-12 rounded-full aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground sm:min-h-9"
            >
              {day.short}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      )}
    </FormFieldGroup>
  )
}

/** Después de guardar, todo lo que lee el horario se vuelve a pedir. */
function useRefreshSchedule() {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries()
}

/**
 * El cajón de un horario por día: una fila por día, con «Cerrado» o sus horas. Sirve al local y a
 * cada persona; quien lo abre decide qué se guarda con `onSave`.
 */
function WeekForm({
  title,
  description,
  initial,
  note,
  onSave,
  onClose,
}: {
  title: string
  description: string
  initial: WeekRow[]
  note?: string
  onSave: (week: WeekRow[]) => Promise<void>
  onClose: () => void
}) {
  const form = useAppForm({
    defaultValues: { week: initial },
    onSubmit: async ({ value }) => {
      if (weekProblem(value.week)) return
      await onSave(value.week)
      onClose()
    },
  })
  const surface = useFormSurface(form)
  return (
    <FormDrawer
      {...surface}
      open
      title={title}
      description={description}
      submitLabel="Guardar"
      onClose={onClose}
    >
      <form.AppField name="week">
        {(field) => {
          const week = field.state.value
          const set = (day: number, patch: Partial<WeekRow>) =>
            field.handleChange(week.map((r) => (r.day === day ? { ...r, ...patch } : r)))
          const problem = weekProblem(week)
          return (
            <div className="flex min-w-0 flex-col gap-3">
              <ul className="flex flex-col divide-y rounded-lg border">
                {week.map((row) => (
                  <li
                    key={row.day}
                    className="grid grid-cols-[5.5rem_auto_1fr] items-center gap-3 px-3 py-2.5"
                  >
                    <span className="text-sm font-medium">{dayLabel(row.day)}</span>
                    <Switch
                      aria-label={`${dayLabel(row.day)}: ${row.open ? "abierto" : "cerrado"}`}
                      checked={row.open}
                      onCheckedChange={(open) => set(row.day, { open })}
                    />
                    {row.open ? (
                      <div className="flex min-w-0 items-center gap-2">
                        <TimeSelect
                          aria-label={`${dayLabel(row.day)}, desde`}
                          value={row.from}
                          onChange={(from) => set(row.day, { from })}
                        />
                        <span aria-hidden className="text-muted-foreground">
                          –
                        </span>
                        <TimeSelect
                          aria-label={`${dayLabel(row.day)}, hasta`}
                          value={row.to}
                          onChange={(to) => set(row.day, { to })}
                        />
                      </div>
                    ) : (
                      <span className="text-sm text-muted-foreground">Cerrado</span>
                    )}
                  </li>
                ))}
              </ul>
              {problem ? (
                <p role="alert" className="text-sm text-danger">
                  {problem}
                </p>
              ) : null}
              {note ? <p className="text-sm text-muted-foreground">{note}</p> : null}
            </div>
          )
        }}
      </form.AppField>
    </FormDrawer>
  )
}

/** El horario del local: el mismo de «Datos de la tienda» (`store_agent.team_hours`). */
function LocalHoursForm({
  schedule,
  onClose,
}: {
  schedule: ScheduleSettings
  onClose: () => void
}) {
  const { store } = useStoreContext()
  const refresh = useRefreshSchedule()
  return (
    <WeekForm
      title="Cambiar el horario del local"
      description="Las citas se ofrecen solo dentro de estas horas. Cada persona tiene el suyo, dentro de este."
      initial={weekOfLocal(schedule.openingHours)}
      onClose={onClose}
      onSave={async (week) => {
        await api(`/api/stores/${store.id}/details`, {
          method: "PATCH",
          body: { teamHours: localOfWeek(week) },
        })
        toast.success("Horario del local guardado")
        await refresh()
      }}
    />
  )
}

/** El horario de una persona: las horas de cada día, o «Cerrado». */
function PersonHoursForm({
  schedule,
  userId,
  onClose,
}: {
  schedule: ScheduleSettings
  userId: string
  onClose: () => void
}) {
  const { store } = useStoreContext()
  const refresh = useRefreshSchedule()
  const member = schedule.members.find((m) => m.userId === userId)
  if (!member) return null
  const split = splitDaysOf(member.workHours)
  return (
    <WeekForm
      title={`Cambiar el horario de ${firstName(member.name)}`}
      description="Cuándo atiende. Un día cerrado no se le ofrece."
      initial={weekOfRanges(member.workHours)}
      note={
        split.length > 0
          ? `Tenía más de un horario el mismo día (${split.map((d) => dayLabel(d).toLowerCase()).join(", ")}); al guardar queda el primero.`
          : undefined
      }
      onClose={onClose}
      onSave={async (week) => {
        await api(`/api/stores/${store.id}/team/${encodeURIComponent(userId)}/schedule`, {
          method: "PATCH",
          body: { workHours: rangesOfWeek(week) },
        })
        toast.success(`Horario de ${firstName(member.name)} guardado`)
        await refresh()
      }}
    />
  )
}

/** Los feriados: el local no atiende ese día. Quitar uno vuelve a ofrecer sus horas. */
function HolidaysForm({
  schedule,
  today,
  onClose,
}: {
  schedule: ScheduleSettings
  today: string
  onClose: () => void
}) {
  const { store } = useStoreContext()
  const refresh = useRefreshSchedule()
  const remove = useMutation({
    mutationFn: (day: string) =>
      api(`/api/stores/${store.id}/delivery/holidays/${day}`, { method: "DELETE" }),
    onSuccess: async () => {
      toast.success("Feriado quitado: ese día vuelven a ofrecerse horas")
      await refresh()
    },
  })
  const form = useAppForm({
    defaultValues: { day: "", name: "" },
    onSubmit: async ({ value }) => {
      if (!value.day || !value.name.trim()) return
      await api(`/api/stores/${store.id}/delivery/holidays`, {
        method: "POST",
        body: { day: value.day, name: value.name.trim() },
      })
      toast.success("Feriado guardado: ese día no se ofrecen horas")
      await refresh()
      onClose()
    },
  })
  const surface = useFormSurface(form)
  return (
    <FormDrawer
      {...surface}
      open
      title="Cambiar los feriados"
      description="Ese día el local no atiende y no se ofrecen horas. Las citas ya agendadas no se mueven solas."
      submitLabel="Agregar feriado"
      onClose={onClose}
    >
      <div className="flex min-w-0 flex-col gap-5">
        {schedule.holidays.length > 0 ? (
          <ul className="flex flex-col gap-1">
            {schedule.holidays.map((holiday) => (
              <li key={holiday.day} className="flex items-center justify-between gap-2 text-sm">
                <span className="flex items-center gap-2">
                  <CalendarX aria-hidden className="size-4 text-muted-foreground" />
                  <span className="capitalize">{dayWords(holiday.day)}</span>
                  <span className="text-muted-foreground">· {holiday.name}</span>
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-8 touch:size-11"
                  aria-label={`Quitar el feriado del ${dayWords(holiday.day)}`}
                  disabled={remove.isPending}
                  onClick={() => remove.mutate(holiday.day)}
                >
                  <Trash2 aria-hidden />
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Todavía no marcaste feriados.</p>
        )}
        <form.AppField
          name="day"
          validators={{ onSubmit: ({ value }) => (value ? undefined : "Elige el día") }}
        >
          {(field) => (
            <field.Control label="Día">
              {(control) => (
                <DatePickerButton
                  id={control.id}
                  value={field.state.value}
                  onChange={(next) => {
                    field.handleChange(next)
                    field.handleBlur()
                  }}
                  min={today}
                  emptyLabel="Elegir el día"
                  aria-invalid={control.invalid || undefined}
                  aria-describedby={control.describedBy}
                  className="w-full sm:w-56"
                />
              )}
            </field.Control>
          )}
        </form.AppField>
        <form.AppField
          name="name"
          validators={{
            onSubmit: ({ value }) => (value.trim() ? undefined : "Escribe qué feriado es"),
          }}
        >
          {(field) => (
            <field.TextField
              label="Qué feriado es"
              placeholder="Navidad"
              maxLength={60}
              autoComplete="off"
            />
          )}
        </form.AppField>
      </div>
    </FormDrawer>
  )
}

/** Los bloqueos: un rato en que nadie (o una persona) atiende. No anulan citas ya agendadas. */
function BlocksForm({
  schedule,
  blocks,
  today,
  onClose,
}: {
  schedule: ScheduleSettings
  blocks: ScheduleBlock[]
  today: string
  onClose: () => void
}) {
  const { store } = useStoreContext()
  const refresh = useRefreshSchedule()
  const remove = useMutation({
    mutationFn: (id: string) =>
      api(`/api/stores/${store.id}/schedule/blocks/${id}`, { method: "DELETE" }),
    onSuccess: async () => {
      toast.success("Bloqueo quitado: vuelven a ofrecerse esas horas")
      await refresh()
    },
  })
  const everyone = "all"
  const form = useAppForm({
    defaultValues: {
      who: everyone,
      startDay: "",
      startTime: "09:00",
      endDay: "",
      endTime: "10:00",
      reason: "",
    },
    onSubmit: async ({ value }) => {
      if (!value.startDay) return
      const endDay = value.endDay || value.startDay
      const done = await api<{ crossedAppointments: number }>(
        `/api/stores/${store.id}/schedule/blocks`,
        {
          method: "POST",
          body: {
            staffUserId: value.who === everyone ? null : value.who,
            startsAt: instantIn(value.startDay, value.startTime, store.timeZone),
            endsAt: instantIn(endDay, value.endTime, store.timeZone),
            reason: value.reason.trim() || null,
          },
        },
      )
      toast.success(
        done.crossedAppointments > 0
          ? `Bloqueo guardado. Cruza ${done.crossedAppointments === 1 ? "una cita ya agendada" : `${done.crossedAppointments} citas ya agendadas`}: no se movieron, puedes cambiarlas en la Agenda.`
          : "Bloqueo guardado: esas horas ya no se ofrecen",
      )
      await refresh()
      onClose()
    },
  })
  const surface = useFormSurface(form)
  const whoOptions = [
    { value: everyone, label: "Todo el local" },
    ...schedule.members.filter((m) => m.attends).map((m) => ({ value: m.userId, label: m.name })),
  ]
  return (
    <FormDrawer
      {...surface}
      open
      title="Cambiar los bloqueos"
      description="Un rato en que no se ofrecen horas. Las citas ya agendadas no se anulan."
      submitLabel="Agregar bloqueo"
      onClose={onClose}
    >
      <div className="flex min-w-0 flex-col gap-5">
        {blocks.length > 0 ? (
          <ul className="flex flex-col gap-1">
            {blocks.map((block) => (
              <li key={block.id} className="flex items-center justify-between gap-2 text-sm">
                <span>{blockWords(block, schedule, store.timeZone)}</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-8 shrink-0 touch:size-11"
                  aria-label={`Quitar el bloqueo: ${blockWords(block, schedule, store.timeZone)}`}
                  disabled={remove.isPending}
                  onClick={() => remove.mutate(block.id)}
                >
                  <Trash2 aria-hidden />
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Sin bloqueos en los próximos 60 días.</p>
        )}
        <form.AppField name="who">
          {(field) => <field.SelectField label="Quién" options={whoOptions} />}
        </form.AppField>
        <div className="grid grid-cols-2 gap-3">
          <form.AppField
            name="startDay"
            validators={{ onSubmit: ({ value }) => (value ? undefined : "Elige el día") }}
          >
            {(field) => (
              <field.Control label="Desde el día">
                {(control) => (
                  <DatePickerButton
                    id={control.id}
                    value={field.state.value}
                    onChange={(next) => {
                      field.handleChange(next)
                      field.handleBlur()
                    }}
                    min={today}
                    emptyLabel="Elegir el día"
                    aria-invalid={control.invalid || undefined}
                    aria-describedby={control.describedBy}
                    className="w-full"
                  />
                )}
              </field.Control>
            )}
          </form.AppField>
          <form.AppField name="startTime">
            {(field) => (
              <field.Control label="Desde la hora">
                {(control) => (
                  <TimeSelect
                    id={control.id}
                    value={field.state.value}
                    onChange={(next) => field.handleChange(next)}
                  />
                )}
              </field.Control>
            )}
          </form.AppField>
          <form.AppField name="endDay">
            {(field) => (
              <field.Control label="Hasta el día">
                {(control) => (
                  <DatePickerButton
                    id={control.id}
                    value={field.state.value}
                    onChange={(next) => field.handleChange(next)}
                    min={today}
                    emptyLabel="El mismo día"
                    aria-describedby={control.describedBy}
                    className="w-full"
                  />
                )}
              </field.Control>
            )}
          </form.AppField>
          <form.AppField name="endTime">
            {(field) => (
              <field.Control label="Hasta la hora">
                {(control) => (
                  <TimeSelect
                    id={control.id}
                    value={field.state.value}
                    onChange={(next) => field.handleChange(next)}
                  />
                )}
              </field.Control>
            )}
          </form.AppField>
        </div>
        <form.AppField name="reason">
          {(field) => (
            <field.TextField
              label="Motivo (opcional)"
              placeholder="Almuerzo, vacaciones…"
              maxLength={120}
              autoComplete="off"
            />
          )}
        </form.AppField>
      </div>
    </FormDrawer>
  )
}

/* --------------------------------------------------------------------- Cobros: cuándo te pagan */

/** «Cuándo te pagan»: en el local, un adelanto con su porcentaje o todo antes. */
export function PayTimingCard({ canEdit }: { canEdit: boolean }) {
  const { store } = useStoreContext()
  const schedule = useQuery({
    queryKey: SCHEDULE_KEY(store.id),
    queryFn: () => api<ScheduleSettings>(`/api/stores/${store.id}/schedule`),
  })
  const [open, setOpen] = useState(false)
  if (!schedule.data) return null
  const { payTiming, advancePercent } = schedule.data
  return (
    <>
      <SettingCard title="Cuándo te pagan" onChange={canEdit ? () => setOpen(true) : undefined}>
        <p className="text-sm font-medium">{payTimingWords(payTiming, advancePercent)}</p>
        <p className="text-sm text-muted-foreground">
          {PAY_TIMING_WORDS[payTiming].description} Vale para las citas nuevas.
        </p>
      </SettingCard>
      {open ? <PayTimingForm schedule={schedule.data} onClose={() => setOpen(false)} /> : null}
    </>
  )
}

function PayTimingForm({ schedule, onClose }: { schedule: ScheduleSettings; onClose: () => void }) {
  const { store } = useStoreContext()
  const queryClient = useQueryClient()
  const form = useAppForm({
    defaultValues: {
      payTiming: schedule.payTiming as PayTiming,
      percent: String(schedule.advancePercent ?? 50),
    },
    onSubmit: async ({ value }) => {
      await api(`/api/stores/${store.id}/schedule`, {
        method: "PATCH",
        body: {
          payTiming: value.payTiming,
          ...(value.payTiming === "advance" ? { advancePercent: Number(value.percent) } : {}),
        },
      })
      toast.success("Guardado: vale para las citas nuevas")
      await queryClient.invalidateQueries({ queryKey: SCHEDULE_KEY(store.id) })
      await queryClient.invalidateQueries({ queryKey: SUMMARY_KEY(store.id) })
      onClose()
    },
  })
  const surface = useFormSurface(form, { fieldMap: { advancePercent: "percent" } })
  return (
    <FormDrawer
      {...surface}
      open
      title="Cambiar cuándo te pagan"
      description="Vale para las citas nuevas; las que ya agendaste siguen como estaban."
      submitLabel="Guardar"
      onClose={onClose}
    >
      <div className="flex min-w-0 flex-col gap-5">
        <form.Subscribe selector={(state) => state.values.percent}>
          {(percent) => (
            <form.AppField name="payTiming">
              {(field) => (
                <field.Group
                  legend="Cuándo te pagan"
                  description={PAY_TIMING_WORDS[field.state.value].description}
                  id="pay-timing"
                >
                  {(control) => (
                    <RadioChips
                      id={control.id}
                      value={field.state.value}
                      options={(["at_store", "advance", "upfront"] as const).map((value) => ({
                        value,
                        // «Adelanto del 50 %»: la opción dice cuánto es, no solo «Un adelanto».
                        label:
                          value === "advance" && !percentProblem(percent)
                            ? payTimingWords("advance", Number(percent))
                            : PAY_TIMING_WORDS[value].label,
                      }))}
                      onChange={(next) => field.handleChange(next)}
                      onBlur={control.onBlur}
                      invalid={control.invalid}
                      aria-label="Cuándo te pagan"
                      aria-describedby={control.describedBy}
                    />
                  )}
                </field.Group>
              )}
            </form.AppField>
          )}
        </form.Subscribe>
        <form.Subscribe selector={(state) => state.values.payTiming}>
          {(timing) =>
            timing === "advance" ? (
              <form.AppField
                name="percent"
                validators={{ onChange: ({ value }) => percentProblem(value) }}
              >
                {(field) => (
                  <field.TextField
                    label="Cuánto se adelanta (%)"
                    inputMode="numeric"
                    maxLength={2}
                    autoComplete="off"
                    description="De 1 a 99. Es lo que la clienta paga al agendar."
                  />
                )}
              </form.AppField>
            ) : null
          }
        </form.Subscribe>
      </div>
    </FormDrawer>
  )
}
