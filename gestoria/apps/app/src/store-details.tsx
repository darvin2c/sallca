import { Badge, Button, cn, Skeleton, toast } from "@shared/ui"
import { ToggleGroup, ToggleGroupItem } from "@shared/ui/components/toggle-group"
import {
  ConfirmDialog,
  type CountryCode,
  countryOptions,
  ErrorState,
  FormDrawer,
  FormFieldGroup,
  normalizeCountry,
  openSupportRequest,
  RadioChips,
  SkeletonRegion,
  TimeSelect,
  useAppForm,
  useFormSurface,
} from "@shared/ui-patterns"
import { useStore } from "@tanstack/react-form"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { CircleAlert, Info, Lock, Sparkles } from "lucide-react"
import { type ReactNode, useEffect, useId, useRef, useState } from "react"
import {
  cleanRuc,
  hoursLabel,
  IGV_PERCENT,
  MAX_HOLD_HOURS,
  MIN_HOLD_HOURS,
  orderCode,
  REGIMES,
  RUC_REGIMES,
  rucKind,
  rucProblem,
  separatesTax,
  splitTax,
  TAX_COUNTRY,
  validRuc,
} from "../../api/src/store-rules"
import { ToggleField } from "./fields"
import { api, type MyStore } from "./lib/api"
import { shortCurrency } from "./lib/settings"
import { currencySymbol, fractionDigits, money } from "./lib/store"
import {
  type DataValues,
  invoiceBlockOf,
  isChanged,
  payloadOf,
  problemsOf,
  SERVER_FIELDS,
  type StoreProfile,
  valuesOf,
} from "./lib/store-details"
import { StoreHeader, useCurrencies, useStoreContext } from "./stores"
import { useZones, zoneLabel } from "./time"

/**
 * Ajustes › Datos de la tienda: cómo está hoy, resumido en cinco tarjetas, y «Cambiar» abre solo lo
 * de esa tarjeta en el formulario común de la columna lateral, como en Sofi. Nada de lo nuevo es
 * obligatorio. Las reglas las decide el servidor (`apps/api/src/store-details.ts`); la pantalla
 * avisa mientras se escribe con las mismas (`store-rules.ts`). La dirección del local vive en
 * Formas de entrega: aquí se ve y se enlaza.
 */

type Section = "business" | "sells" | "tax" | "contact" | "hours" | "orders"

const PROFILE_KEY = (storeId: string) => ["store-details", storeId]

/** «Soles (S/)»: la moneda y su símbolo. */
const currencyName = (code: string): string => `${shortCurrency(code)} (${currencySymbol(code)})`

const countryName = (code: string): string =>
  countryOptions(code as CountryCode, undefined, "es").find((c) => c.value === code)?.label ?? code

export function StoreDataPage() {
  const { store } = useStoreContext()
  const canEdit = store.permissions.includes("settings")
  /** Lo que se dice después de cambiar la moneda, hasta «Entendido». */
  const [notice, setNotice] = useState<string | null>(null)
  const profile = useQuery({
    queryKey: PROFILE_KEY(store.id),
    queryFn: () =>
      api<{ details: StoreProfile }>(`/api/stores/${store.id}/details`).then((r) => r.details),
  })
  const [editing, setEditing] = useState<Section | null>(null)
  return (
    <>
      <StoreHeader
        title="Datos de la tienda"
        subtitle="Quién eres, cómo te encuentran y cómo se cuentan tus ventas."
      />
      {notice ? (
        <p
          role="status"
          className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-warning/40 bg-warning-soft p-3 text-sm"
        >
          <CircleAlert aria-hidden className="size-4 shrink-0 text-warning" />
          <span className="min-w-0 flex-1 basis-56">{notice}</span>
          <InlineLink to={`/s/${store.id}/catalog`}>Revisar mis precios</InlineLink>
          <Button
            type="button"
            variant="ghost"
            className="min-h-11"
            onClick={() => setNotice(null)}
          >
            Entendido
          </Button>
        </p>
      ) : null}
      {profile.isPending ? (
        <SkeletonRegion
          message="Cargando los datos de tu tienda"
          className="grid gap-4 lg:grid-cols-2"
        >
          {[0, 1, 2, 3].map((card) => (
            <div key={card} className="elevated flex flex-col gap-4 rounded-xl border bg-card p-5">
              <Skeleton className="h-5 w-1/3" />
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-4 w-1/2" />
            </div>
          ))}
        </SkeletonRegion>
      ) : !profile.data ? (
        <ErrorState error={profile.error} onRetry={() => void profile.refetch()} />
      ) : (
        <>
          <Summary
            store={store}
            profile={profile.data}
            onChange={canEdit ? setEditing : undefined}
          />
          {editing ? (
            <SectionDrawer
              key={editing}
              section={editing}
              store={store}
              profile={profile.data}
              onClose={() => setEditing(null)}
              onCurrencyChanged={setNotice}
            />
          ) : null}
        </>
      )}
    </>
  )
}

/** Los días de la semana, ISO 8601: 1 = lunes … 7 = domingo. */
const WEEK = [
  { value: 1, short: "Lun", label: "Lunes" },
  { value: 2, short: "Mar", label: "Martes" },
  { value: 3, short: "Mié", label: "Miércoles" },
  { value: 4, short: "Jue", label: "Jueves" },
  { value: 5, short: "Vie", label: "Viernes" },
  { value: 6, short: "Sáb", label: "Sábado" },
  { value: 7, short: "Dom", label: "Domingo" },
]

function InlineLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link
      to={to}
      className="inline-flex min-h-11 items-center rounded-md font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/30 sm:min-h-0"
    >
      {children}
    </Link>
  )
}

/** Un dato que no se escribe aquí: su nombre, su valor y una línea. */
function Row({ label, value, children }: { label: string; value?: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium">{label}</span>
      {value ? <span className="text-sm font-semibold break-words">{value}</span> : null}
      {children ? <div className="text-sm text-muted-foreground">{children}</div> : null}
    </div>
  )
}

/** Un dato del resumen; sin valor, lo dice en gris. */
function Fact({
  label,
  value,
  empty = "Sin poner",
  children,
}: {
  label: string
  value?: string | null
  empty?: string
  children?: ReactNode
}) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd
        className={cn(
          "text-sm break-words whitespace-pre-line",
          value ? "font-medium" : "text-muted-foreground",
        )}
      >
        {value || empty}
        {children ? (
          <div className="text-xs font-normal text-muted-foreground">{children}</div>
        ) : null}
      </dd>
    </div>
  )
}

/** Una tarjeta del resumen: su título, «Cambiar» y sus datos. */
function SummaryCard({
  title,
  action = "Cambiar",
  onChange,
  wide,
  stacked,
  footer,
  children,
}: {
  title: string
  action?: string
  onChange?: () => void
  /** Ocupa las dos columnas, con sus datos en una fila. */
  wide?: boolean
  /** Un dato por línea: para valores largos que no deben partirse (correo, redes). */
  stacked?: boolean
  footer?: ReactNode
  children: ReactNode
}) {
  const id = useId()
  return (
    <section
      aria-labelledby={id}
      className={cn(
        "elevated flex min-w-0 flex-col gap-4 rounded-xl border bg-card p-4 sm:p-5",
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
            aria-label={`${action}: ${title}`}
            className="shrink-0 max-sm:min-h-11"
            onClick={onChange}
          >
            {action}
          </Button>
        ) : null}
      </div>
      <dl
        className={cn(
          "grid gap-4",
          !stacked && "@sm:grid-cols-2",
          wide && "grid-cols-2 @2xl:grid-cols-4",
        )}
      >
        {children}
      </dl>
      {footer ? <div className="mt-auto text-sm">{footer}</div> : null}
    </section>
  )
}

/** Cómo está cada cosa hoy. Sin `onChange` (soporte de gestorIA, ADR 0214) solo se mira. */
function Summary({
  store,
  profile,
  onChange,
}: {
  store: MyStore
  profile: StoreProfile
  onChange?: (section: Section) => void
}) {
  const { tax, contact } = profile
  const base = `/s/${store.id}`
  const edit = (section: Section) => (onChange ? () => onChange(section) : undefined)
  const peru = profile.country === TAX_COUNTRY
  const socials = [
    contact.instagram ? `Instagram @${contact.instagram}` : null,
    contact.tiktok ? `TikTok @${contact.tiktok}` : null,
    contact.facebook ? `Facebook @${contact.facebook}` : null,
  ].filter(Boolean)
  return (
    <div className="@container">
      <div className="grid gap-4 @2xl:grid-cols-2">
        <SummaryCard title="Tu negocio" wide onChange={edit("business")}>
          <Fact label="Nombre" value={profile.name} />
          <Fact label="País" value={profile.country ? countryName(profile.country) : null} />
          <Fact label="Hora" value={zoneLabel(profile.timeZone)} />
          <Fact label="Moneda" value={currencyName(profile.currency)}>
            {profile.sales > 0 ? "Fija: ya tienes ventas." : null}
          </Fact>
        </SummaryCard>

        <SummaryCard title="Qué vendes" wide onChange={edit("sells")}>
          <Fact
            label="Tu tienda vende"
            value={profile.sells === "services" ? "Servicios" : "Productos"}
          >
            {profile.sales > 0
              ? "Fijo: ya tienes ventas."
              : profile.sells === "services"
                ? "Se agendan: tu tienda gira en torno a la Agenda."
                : "Se entregan: tu tienda gira en torno a las Entregas."}
          </Fact>
        </SummaryCard>

        <SummaryCard
          title="Impuestos"
          action={peru && !tax.regime ? "Completar" : "Cambiar"}
          onChange={peru ? edit("tax") : undefined}
          footer={
            peru && onChange ? (
              <InlineLink to={`${base}/settings/integrations/tax`}>
                Configurar boletas y facturas
              </InlineLink>
            ) : null
          }
        >
          {!peru ? (
            <Fact label="IGV" value="No se separa">
              Por ahora gestorIA separa impuestos solo en Perú.
            </Fact>
          ) : tax.regime === null || tax.regime === "no_ruc" ? (
            <Fact
              label="RUC"
              value={tax.regime ? "Todavía no tienes RUC" : null}
              empty="Todavía no dices si tienes"
            >
              Puedes vender igual.
            </Fact>
          ) : (
            <>
              <Fact label="RUC" value={tax.taxId} />
              <Fact label="Régimen" value={REGIMES[tax.regime].label}>
                {separatesTax(tax.regime)
                  ? `Tus precios incluyen el IGV (${IGV_PERCENT}\u00a0%).`
                  : "No se separa el IGV."}
              </Fact>
              <Fact label="Razón social" value={tax.legalName} />
              <Fact label="Dirección fiscal" value={tax.fiscalAddress} />
            </>
          )}
        </SummaryCard>

        <SummaryCard title="Contacto" stacked onChange={edit("contact")}>
          <Fact label="WhatsApp de ventas" value={contact.whatsapp} />
          <Fact label="Correo" value={contact.email} />
          <Fact label="Redes" value={socials.join("\n")} />
        </SummaryCard>

        <SummaryCard
          title="Atención y local"
          onChange={edit("hours")}
          footer={
            onChange ? (
              profile.sells === "services" ? (
                <InlineLink to={`${base}/settings/schedule`}>
                  Ver el horario de cada persona, los feriados y los bloqueos
                </InlineLink>
              ) : (
                <InlineLink to={`${base}/settings/delivery`}>
                  {profile.pickups.length > 0
                    ? "Cambiar el local en Formas de entrega"
                    : "Poner tu local en Formas de entrega"}
                </InlineLink>
              )
            ) : null
          }
        >
          <Fact
            label="Horario de atención"
            value={
              profile.hours ? profile.hours.charAt(0).toUpperCase() + profile.hours.slice(1) : null
            }
          />
          {profile.sells === "services" ? null : (
            <Fact
              label="Recojo en tienda"
              value={profile.pickups
                .map((pickup) => [pickup.name, pickup.details].filter(Boolean).join(" · "))
                .join(" / ")}
              empty="Sin local de recojo"
            />
          )}
        </SummaryCard>

        <SummaryCard
          title={profile.sells === "services" ? "Ventas" : "Pedidos"}
          onChange={edit("orders")}
        >
          <Fact
            label={profile.sells === "services" ? "Tu próxima venta" : "Tu próximo pedido"}
            value={orderCode(profile.orderPrefix, profile.nextNumber)}
          />
          <Fact label="Horas para pagar" value={hoursLabel(profile.holdHours)}>
            {profile.sells === "services"
              ? "Si debe pagar antes y no paga en ese tiempo, la cita se cancela sola."
              : "Si no paga en ese tiempo, el pedido se anula solo."}
          </Fact>
        </SummaryCard>
      </div>
    </div>
  )
}

/** El cajón de cada tarjeta: su título y, si hace falta, una línea. */
const DRAWER: Record<Section, { title: string; description?: string }> = {
  business: { title: "Cambiar tu negocio" },
  sells: {
    title: "Cambiar qué vendes",
    description: "Solo se cambia mientras no tengas ventas.",
  },
  tax: { title: "Cambiar tus impuestos", description: "Es opcional: puedes vender igual sin RUC." },
  contact: {
    title: "Cambiar tu contacto",
    description:
      "Sofi se lo da a tu clienta si lo pide, y va al pie de tu tienda en línea. Todo es opcional.",
  },
  hours: {
    title: "Cambiar tu horario",
    description: "Con él, Sofi dice cuándo responde una persona.",
  },
  orders: { title: "Cambiar tus pedidos", description: "Vale para los pedidos nuevos." },
}

/** Los campos de una sola tarjeta, en el formulario común. */
function SectionDrawer({
  section,
  store,
  profile,
  onClose,
  onCurrencyChanged,
}: {
  section: Section
  store: MyStore
  profile: StoreProfile
  onClose: () => void
  onCurrencyChanged: (notice: string) => void
}) {
  const queryClient = useQueryClient()
  const id = useId()
  // Lo guardado cuando se abrió: con eso se compara, así solo viaja lo que esta persona cambió.
  const [saved] = useState(() => valuesOf(profile))
  /** El RUC válido al que pertenecen la razón social y la dirección escritas. */
  const lastRuc = useRef(saved.taxId)
  const zones = useZones(store.timeZone)
  const currencies = useCurrencies()
  const [help, setHelp] = useState(false)
  /** El cambio de moneda que espera su «Cambiar moneda». */
  const [asking, setAsking] = useState<{ to: string; answer: (yes: boolean) => void } | null>(null)
  const form = useAppForm({
    defaultValues: saved,
    onSubmit: async ({ value }) => {
      const currency = value.currency
      if (currency !== saved.currency) {
        const yes = await new Promise<boolean>((answer) => setAsking({ to: currency, answer }))
        setAsking(null)
        if (!yes) return
      }
      await api(`/api/stores/${store.id}/details`, {
        method: "PATCH",
        body: payloadOf(value, saved),
      })
      if (currency !== saved.currency)
        onCurrencyChanged(
          `La moneda ahora es ${currencyName(currency)}. ${
            profile.products > 0
              ? `Revisa tus precios: ${profile.products === 1 ? "tu producto conserva su cifra" : `tus ${profile.products} productos conservan su cifra`} anterior.`
              : "Revisa tus precios y tus envíos."
          }`,
        )
      toast.success("Datos de la tienda guardados")
      // El nombre, la moneda, la hora y los impuestos se leen en toda la app: se vuelve a pedir.
      await queryClient.invalidateQueries()
      onClose()
    },
  })
  const surface = useFormSurface(form, { fieldMap: SERVER_FIELDS })
  // Cada campo revisa lo suyo: al guardar salen todos a la vez, aunque otro ya esté mal. Va al
  // escribir y no solo al guardar: así el aviso no se borra al salir del campo si sigue mal (la
  // pantalla saltaría bajo el dedo) y se va en cuanto se corrige.
  const check = (name: keyof DataValues) => ({
    onChange: () => problemsOf(form.state.values)[name],
  })
  const values = useStore(form.store, (state) => state.values)
  /** Por qué no se puede dar factura con lo que dice ahora el formulario (no solo lo guardado). */
  const invoiceBlock = invoiceBlockOf(values)
  // Sin RUC o en Nuevo RUS se apaga en el formulario, como lo apaga el servidor al guardar.
  useEffect(() => {
    if (invoiceBlock && form.getFieldValue("issuesInvoices"))
      form.setFieldValue("issuesInvoices", false)
  }, [invoiceBlock, form])
  /** El campo de la moneda ya dice lo que pasa (se salió de él o se quiso guardar). */
  const currencySaid = useStore(form.store, (state) => {
    const meta = state.fieldMeta.currency
    return Boolean(meta?.errors.length && (meta.isBlurred || state.submissionAttempts > 0))
  })
  /** A una moneda con otros decimales no se pasa con cifras puestas: ni se pide confirmarlo. */
  const otherDecimals = (to: string) =>
    profile.hasAmounts && fractionDigits(to) !== fractionDigits(saved.currency)
  const changed = isChanged(values, saved)
  const locked = profile.sales > 0
  const drawer =
    section === "orders" && profile.sells === "services"
      ? { title: "Cambiar tus ventas", description: "Vale para las ventas nuevas." }
      : DRAWER[section]
  const decimalsProblem = otherDecimals(values.currency)

  return (
    <>
      <FormDrawer
        {...surface}
        isDirty={changed}
        open
        title={drawer.title}
        description={drawer.description}
        submitLabel="Guardar"
        onClose={onClose}
      >
        {/* En el teléfono, todo lo que se toca mide 44 px. */}
        <div className="@container flex min-w-0 flex-col gap-5 max-sm:[&_button[aria-haspopup]]:h-11 max-sm:[&_input:not([type=radio])]:h-11">
          {section === "business" ? (
            <>
              <form.AppField name="name" validators={check("name")}>
                {(field) => (
                  <field.TextField
                    label="Nombre de la tienda"
                    id={`${id}-name`}
                    maxLength={80}
                    description={<>El que ve tu clienta, si no pones otro en «Tu marca».</>}
                  />
                )}
              </form.AppField>
              <div className="grid gap-5 @sm:grid-cols-2">
                <form.AppField name="country">
                  {(field) => (
                    // El nombre del país, no el prefijo del teléfono: aquí se elige dónde vende.
                    <field.SelectField
                      label="País de tu tienda"
                      id={`${id}-country`}
                      options={countryOptions(
                        field.state.value as CountryCode,
                        undefined,
                        "es",
                      ).map((c) => ({ value: c.value, label: c.label }))}
                      description="Con él sabemos qué impuestos aplican."
                    />
                  )}
                </form.AppField>
                <form.AppField name="timeZone">
                  {(field) => (
                    <field.SelectField
                      label="Hora de la tienda"
                      id={`${id}-time-zone`}
                      options={zones}
                      description="Con ella se cuentan tus reportes y promociones."
                    />
                  )}
                </form.AppField>
              </div>
              {locked ? (
                <Row label="Moneda de tu tienda" value={currencyName(saved.currency)}>
                  <p className="flex items-start gap-2">
                    <Lock aria-hidden className="mt-0.5 size-4 shrink-0" />
                    <span>
                      Está fija porque ya tienes{" "}
                      {profile.sales === 1
                        ? "1 pedido de una clienta"
                        : `${profile.sales} pedidos de clientas`}{" "}
                      (los de prueba no cuentan). Cambiarla mezclaría tus ventas en dos monedas y
                      tus reportes y tu caja ya no cuadrarían.
                    </span>
                  </p>
                  <Button
                    type="button"
                    variant="link"
                    className="h-auto min-h-11 w-fit p-0 pl-6 sm:min-h-0"
                    onClick={() =>
                      openSupportRequest("Mi tienda ya tiene ventas y necesito otra moneda: ")
                    }
                  >
                    Pedir ayuda con la moneda
                  </Button>
                </Row>
              ) : (
                <>
                  <form.AppField
                    name="currency"
                    validators={{
                      onChange: ({ value }) =>
                        otherDecimals(value)
                          ? `Con precios o envíos ya puestos no se puede pasar a ${currencyName(value)}: usa otra cantidad de decimales y tus cifras cambiarían.`
                          : undefined,
                    }}
                  >
                    {(field) => (
                      <field.SelectField
                        label="Moneda de tu tienda"
                        id={`${id}-currency`}
                        options={currencies.map((c) => ({
                          value: c.code,
                          label: currencyName(c.code),
                        }))}
                        description={
                          profile.testOrders > 0
                            ? `Puedes cambiarla porque todavía no vendes. ${profile.testOrders === 1 ? "Tu pedido de prueba no cuenta" : `Tus ${profile.testOrders} pedidos de prueba no cuentan`}.`
                            : "Puedes cambiarla porque todavía no vendes. Con tu primera venta queda fija."
                        }
                      />
                    )}
                  </form.AppField>
                  {values.currency !== saved.currency && !(decimalsProblem && currencySaid) ? (
                    <p
                      role="status"
                      className={cn(
                        "flex items-start gap-2 rounded-lg p-3 text-sm",
                        decimalsProblem ? "bg-danger-soft" : "bg-warning-soft",
                      )}
                    >
                      <CircleAlert
                        aria-hidden
                        className={cn(
                          "mt-0.5 size-4 shrink-0",
                          decimalsProblem ? "text-danger" : "text-warning",
                        )}
                      />
                      <span>
                        {decimalsProblem ? (
                          <>
                            Con precios o envíos ya puestos no se puede pasar a{" "}
                            {currencyName(values.currency)}: usa otra cantidad de decimales y tus
                            cifras cambiarían.
                          </>
                        ) : (
                          <>
                            Tus precios <b>no se convierten solos</b>
                            {profile.example
                              ? `: lo que hoy dice ${money(profile.example.priceCents, saved.currency)} diría ${money(profile.example.priceCents, values.currency)}.`
                              : "."}{" "}
                            Te pediré que los revises.
                            {profile.wallets && values.currency !== "PEN"
                              ? " Yape y Plin cobran en soles."
                              : ""}
                          </>
                        )}
                      </span>
                    </p>
                  ) : null}
                </>
              )}
            </>
          ) : null}

          {section === "tax" ? (
            <>
              {values.country !== TAX_COUNTRY ? (
                <p className="flex items-start gap-2 text-sm text-muted-foreground">
                  <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
                  Por ahora gestorIA separa impuestos solo en Perú. Tus precios se muestran tal cual
                  los pones.
                </p>
              ) : (
                <>
                  <form.AppField name="hasRuc">
                    {(field) => (
                      <field.Group legend="¿Tienes RUC?">
                        {(control) => (
                          <>
                            <RadioChips
                              id={control.id}
                              aria-label="¿Tienes RUC?"
                              aria-describedby={control.describedBy}
                              invalid={control.invalid}
                              className="max-sm:[&_label]:min-h-11"
                              value={field.state.value}
                              options={[
                                { value: "no" as const, label: "Todavía no tengo RUC" },
                                { value: "yes" as const, label: "Sí, tengo RUC" },
                              ]}
                              onChange={(next) => field.handleChange(next)}
                            />
                          </>
                        )}
                      </field.Group>
                    )}
                  </form.AppField>

                  {values.hasRuc === "yes" ? (
                    <>
                      <form.AppField
                        name="taxId"
                        validators={check("taxId")}
                        listeners={{
                          // La razón social y la dirección son de un RUC: con otro, no se arrastran.
                          onChange: ({ value }) => {
                            const ruc = cleanRuc(value)
                            if (!validRuc(ruc) || ruc === lastRuc.current) return
                            const mine = ruc === saved.taxId
                            // El primero que se escribe no borra nada: todavía no había otro.
                            if (lastRuc.current) {
                              form.setFieldValue("legalName", mine ? saved.legalName : "")
                              form.setFieldValue("fiscalAddress", mine ? saved.fiscalAddress : "")
                            }
                            lastRuc.current = ruc
                            if (
                              rucKind(ruc) === "business" &&
                              form.getFieldValue("regime") === "rus"
                            )
                              form.setFieldValue("regime", null)
                          },
                        }}
                      >
                        {(field) => {
                          // Con las 11 cifras se dice enseguida, sin esperar a que salga del campo
                          // (al salir, o al guardar, lo dice el campo).
                          const typed =
                            !field.state.meta.isBlurred && form.state.submissionAttempts === 0
                          const now =
                            typed && cleanRuc(field.state.value).length >= 11
                              ? rucProblem(field.state.value)
                              : undefined
                          return (
                            <field.TextField
                              label="Tu RUC"
                              id={`${id}-ruc`}
                              inputMode="numeric"
                              autoComplete="off"
                              maxLength={14}
                              placeholder="11 cifras"
                              description={
                                now ? (
                                  <span role="alert" className="text-danger">
                                    {now}
                                  </span>
                                ) : undefined
                              }
                            />
                          )
                        }}
                      </form.AppField>
                      {validRuc(values.taxId) ? (
                        <>
                          <Badge variant="soft" className="-mt-2 w-fit">
                            {rucKind(values.taxId) === "person"
                              ? "Persona natural (RUC 10)"
                              : "Empresa (RUC 20)"}
                          </Badge>
                          <form.AppField name="legalName">
                            {(field) => (
                              <field.TextField
                                label="Razón social (opcional)"
                                id={`${id}-legal-name`}
                                maxLength={160}
                              />
                            )}
                          </form.AppField>
                          <form.AppField name="fiscalAddress">
                            {(field) => (
                              <field.TextField
                                label="Dirección fiscal (opcional)"
                                id={`${id}-fiscal-address`}
                                maxLength={250}
                                description="Tus clientas no la ven."
                              />
                            )}
                          </form.AppField>
                          <form.AppField name="regime" validators={check("regime")}>
                            {(field) => (
                              <div className="flex flex-col gap-2">
                                <field.Group legend="¿En qué régimen estás?">
                                  {(control) => (
                                    <>
                                      <RadioChips
                                        id={control.id}
                                        aria-label="¿En qué régimen estás?"
                                        aria-describedby={control.describedBy}
                                        invalid={control.invalid}
                                        className="max-sm:[&_label]:min-h-11"
                                        value={field.state.value}
                                        options={RUC_REGIMES.filter(
                                          (r) =>
                                            !(r === "rus" && rucKind(values.taxId) === "business"),
                                        ).map((r) => ({ value: r, label: REGIMES[r].label }))}
                                        onChange={(next) => field.handleChange(next)}
                                      />
                                      {rucKind(values.taxId) === "business" ? (
                                        <p className="text-sm text-muted-foreground">
                                          Las empresas (RUC 20) no pueden estar en Nuevo RUS, por
                                          eso no aparece.
                                        </p>
                                      ) : null}
                                    </>
                                  )}
                                </field.Group>
                                <Button
                                  type="button"
                                  variant="link"
                                  className="h-auto min-h-11 w-fit p-0 sm:min-h-0"
                                  aria-expanded={help}
                                  onClick={() => setHelp((shown) => !shown)}
                                >
                                  ¿No sabes cuál es el tuyo?
                                </Button>
                                {help ? <RegimeHelp /> : null}
                              </div>
                            )}
                          </form.AppField>
                        </>
                      ) : null}
                    </>
                  ) : null}

                  <TaxExample
                    regime={
                      values.hasRuc === "no"
                        ? "no_ruc"
                        : values.hasRuc === "yes" && validRuc(values.taxId)
                          ? values.regime
                          : null
                    }
                    currency={values.currency}
                    code={orderCode(values.prefix.trim().toUpperCase() || null, profile.nextNumber)}
                    example={profile.example}
                    missing={
                      values.hasRuc !== "yes"
                        ? "Elige una opción"
                        : validRuc(values.taxId)
                          ? "Elige tu régimen"
                          : "Escribe tu RUC y elige tu régimen"
                    }
                  />
                </>
              )}
            </>
          ) : null}

          {section === "contact" ? (
            <>
              <form.AppField name="whatsapp">
                {(field) => (
                  <field.PhoneField
                    label="WhatsApp de ventas"
                    id={`${id}-whatsapp`}
                    defaultCountry={normalizeCountry(values.country) as CountryCode | undefined}
                    description="El número al que tu clienta te escribe."
                  />
                )}
              </form.AppField>
              <form.AppField name="email" validators={check("email")}>
                {(field) => (
                  <field.TextField
                    label="Correo de la tienda"
                    id={`${id}-email`}
                    type="email"
                    inputMode="email"
                    autoComplete="email"
                    maxLength={254}
                  />
                )}
              </form.AppField>
              <div className="grid gap-5">
                {(
                  [
                    ["instagram", "Instagram"],
                    ["tiktok", "TikTok"],
                    ["facebook", "Facebook"],
                  ] as const
                ).map(([name, label]) => (
                  <form.AppField key={name} name={name} validators={check(name)}>
                    {(field) => (
                      <field.TextField
                        label={label}
                        id={`${id}-${name}`}
                        placeholder="@tutienda"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                      />
                    )}
                  </form.AppField>
                ))}
              </div>
            </>
          ) : null}

          {section === "sells" ? (
            <form.AppField name="sells">
              {(field) => (
                <field.Group legend="¿Qué vendes?">
                  {(control) => (
                    <>
                      <RadioChips
                        id={control.id}
                        aria-label="¿Qué vendes?"
                        aria-describedby={control.describedBy}
                        invalid={control.invalid}
                        disabled={locked}
                        className="max-sm:[&_label]:min-h-11"
                        value={field.state.value}
                        options={[
                          { value: "products" as const, label: "Productos" },
                          { value: "services" as const, label: "Servicios" },
                        ]}
                        onChange={(next) => field.handleChange(next)}
                      />
                      <p className="text-sm text-muted-foreground">
                        {values.sells === "services"
                          ? "Se agendan: tu tienda gira en torno a la Agenda."
                          : "Se entregan: tu tienda gira en torno a las Entregas."}
                      </p>
                      {locked ? (
                        <p className="flex items-start gap-2 text-sm text-muted-foreground">
                          <Lock aria-hidden className="mt-0.5 size-4 shrink-0" />
                          <span>
                            Ya tienes ventas, así que esto queda como está. Cambiarlo mezclaría
                            citas y entregas en las mismas ventas.
                          </span>
                        </p>
                      ) : null}
                    </>
                  )}
                </field.Group>
              )}
            </form.AppField>
          ) : null}

          {section === "hours" ? (
            <>
              {/* El horario de atención (decisión 10 de «gestorIA · Sofi, solo lo suyo»): es un dato de
              la tienda y se cambia aquí. Sofi lo usa para decir cuándo responde una persona; qué
              hace fuera de él se elige en Sofi. No es el horario en que Sofi escribe primero
              (ese es de Argos). */}
              <form.AppField name="hoursOn">
                {() => (
                  <ToggleField
                    label="Horario de atención"
                    description="Qué hace Sofi fuera de él se elige en Sofi."
                  />
                )}
              </form.AppField>
              {values.hoursOn ? (
                <>
                  <form.AppField name="days" validators={check("days")}>
                    {(field) => (
                      <FormFieldGroup legend="Días de atención">
                        {(control) => (
                          <ToggleGroup
                            aria-label="Días de atención"
                            aria-describedby={control.describedBy}
                            multiple
                            spacing={1}
                            className="flex-wrap"
                            value={field.state.value.map(String)}
                            onValueChange={(next: unknown[]) =>
                              field.handleChange(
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
                    )}
                  </form.AppField>
                  <div className="grid grid-cols-2 gap-3 sm:max-w-sm">
                    <form.AppField name="from">
                      {(field) => (
                        <field.Control label="Desde">
                          {(control) => (
                            <TimeSelect
                              id={control.id}
                              aria-describedby={control.describedBy}
                              invalid={control.invalid}
                              value={field.state.value}
                              onChange={(next) => field.handleChange(next)}
                            />
                          )}
                        </field.Control>
                      )}
                    </form.AppField>
                    <form.AppField name="to" validators={check("to")}>
                      {(field) => (
                        <field.Control label="Hasta">
                          {(control) => (
                            <TimeSelect
                              id={control.id}
                              aria-describedby={control.describedBy}
                              invalid={control.invalid}
                              value={field.state.value}
                              onChange={(next) => field.handleChange(next)}
                            />
                          )}
                        </field.Control>
                      )}
                    </form.AppField>
                  </div>
                </>
              ) : null}
            </>
          ) : null}

          {section === "orders" ? (
            <>
              <div className="flex flex-col gap-2">
                <form.AppField
                  name="prefix"
                  validators={check("prefix")}
                  listeners={{
                    onChange: ({ value, fieldApi }) => {
                      const letters = value.toUpperCase().replace(/[^A-Z]/g, "")
                      if (letters !== value) fieldApi.setValue(letters)
                    },
                  }}
                >
                  {(field) => (
                    <field.TextField
                      label={
                        profile.sells === "services"
                          ? "Letras del número de venta (opcional)"
                          : "Letras del número de pedido (opcional)"
                      }
                      id={`${id}-prefix`}
                      maxLength={4}
                      autoCapitalize="characters"
                      autoCorrect="off"
                      spellCheck={false}
                      description={
                        profile.sells === "services"
                          ? "De 2 a 4 letras. Solo cambian las ventas nuevas: el número sigue y las que ya tienes conservan el suyo."
                          : "De 2 a 4 letras. Solo cambian los pedidos nuevos: el número sigue y los que ya tienes conservan el suyo."
                      }
                    />
                  )}
                </form.AppField>
                {!values.prefix && profile.suggestedPrefix ? (
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-11 w-fit"
                    onClick={() => form.setFieldValue("prefix", profile.suggestedPrefix ?? "")}
                  >
                    <Sparkles aria-hidden />
                    Usar «{profile.suggestedPrefix}», las iniciales de tu tienda
                  </Button>
                ) : null}
              </div>
              <p className="flex flex-wrap items-center gap-2 text-sm">
                {profile.sells === "services" ? "Tu próxima venta:" : "Tu próximo pedido:"}
                <Badge variant="soft" className="font-mono text-sm">
                  {orderCode(values.prefix.length >= 2 ? values.prefix : null, profile.nextNumber)}
                </Badge>
                <span className="text-muted-foreground">
                  {profile.sells === "services"
                    ? "en el cobro y en lo que ve tu clienta."
                    : "en el cobro, en el despacho y en lo que ve tu clienta."}
                </span>
              </p>
              <form.AppField name="holdHours" validators={check("holdHours")}>
                {(field) => (
                  <field.TextField
                    label="Horas para pagar"
                    id={`${id}-holdHours`}
                    inputMode="numeric"
                    maxLength={2}
                    description={
                      profile.sells === "services"
                        ? `De ${MIN_HOLD_HOURS} a ${MAX_HOLD_HOURS}. Es lo que una cita que se paga antes le guarda la hora a tu clienta; si no paga, se cancela sola. Vale para las citas nuevas.`
                        : `De ${MIN_HOLD_HOURS} a ${MAX_HOLD_HOURS}. Es el tiempo que tiene tu clienta para pagar; si no paga, el pedido se anula solo. No le guarda el producto: se lo lleva quien paga primero. Vale para los pedidos nuevos.`
                    }
                  />
                )}
              </form.AppField>
            </>
          ) : null}
        </div>
      </FormDrawer>

      <ConfirmDialog
        open={asking !== null}
        variant="default"
        title={`¿Cambiar la moneda a ${asking ? currencyName(asking.to) : ""}?`}
        description={`Tus precios no se convierten solos: ${profile.products > 0 ? `${profile.products === 1 ? "tu producto conserva" : `tus ${profile.products} productos conservan`} la misma cifra con otra moneda` : "cada cifra queda igual con otra moneda"}. Revisa también tus envíos y tus cobros. Todavía no tienes ventas, por eso puedes hacerlo.`}
        confirmLabel="Cambiar moneda"
        cancelLabel="Mejor no"
        onClose={() => asking?.answer(false)}
        onConfirm={() => asking?.answer(true)}
      />
    </>
  )
}

/** Los cuatro regímenes, en una línea cada uno: se abren ahí mismo. */
function RegimeHelp() {
  return (
    <section
      aria-label="¿Cuál es mi régimen?"
      className="flex flex-col gap-3 rounded-lg bg-muted/60 p-3 text-sm"
    >
      <p className="text-muted-foreground">
        Es la forma en que pagas tus impuestos. Míralo en tu constancia de inscripción o pregúntale
        a tu contador: los topes de ventas cambian cada año.
      </p>
      <ul className="flex flex-col divide-y">
        {RUC_REGIMES.map((regime) => (
          <li key={regime} className="flex flex-col gap-0.5 py-2">
            <b>{REGIMES[regime].label}</b>
            <span>{REGIMES[regime].short}.</span>
            <span className="text-muted-foreground">
              {REGIMES[regime].separates
                ? `Cobras IGV (${IGV_PERCENT} %).`
                : "No cobras IGV aparte."}{" "}
              {REGIMES[regime].receipts}. {REGIMES[regime].who}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** «Así se verá»: el precio, el resumen de un pedido y Reportes, con un ejemplo de la tienda. */
function TaxExample({
  regime,
  currency,
  code,
  example,
  missing,
}: {
  regime: string | null
  currency: string
  code: string
  example: StoreProfile["example"]
  /** Lo que falta responder para mostrar el ejemplo. */
  missing: string
}) {
  if (!regime)
    return (
      <p className="flex items-start gap-2 rounded-lg bg-muted/60 p-3 text-sm text-muted-foreground">
        <Sparkles aria-hidden className="mt-0.5 size-4 shrink-0" />
        {missing} y te muestro cómo se verán tus precios, tus pedidos y tus reportes.
      </p>
    )
  const unit = 10 ** fractionDigits(currency)
  const name = example?.name ?? "Tu producto"
  const price = example?.priceCents ?? 100 * unit
  const delivery = 10 * unit
  const total = price + delivery
  const split = separatesTax(regime) ? splitTax(total) : null
  const taxLines = split ? (
    <>
      <Line label="Sin IGV" value={money(split.baseCents, currency)} muted />
      <Line label={`IGV (${IGV_PERCENT} %)`} value={money(split.taxCents, currency)} muted />
    </>
  ) : null
  return (
    <div className="flex flex-col gap-3">
      <p className="flex items-start gap-2 text-sm">
        <Sparkles aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />
        <span>
          <b>Así se verá, con un ejemplo.</b>{" "}
          {split
            ? `Tus precios ya incluyen el IGV (${IGV_PERCENT} %): lo que ve tu clienta es lo que paga. El IGV se separa solo en tus pedidos y reportes.`
            : "Tus precios son finales y nada de esto frena tus ventas. No se separa ningún impuesto."}
        </span>
      </p>
      <div className="grid gap-3">
        <ExampleCard title="Lo que ve tu clienta">
          <span className="break-words">{name}</span>
          <b className="text-lg">{money(price, currency)}</b>
          <span className="text-xs text-muted-foreground">
            {split ? "Con el IGV incluido." : "Tu precio final."}
          </span>
        </ExampleCard>
        <ExampleCard title={`Resumen del pedido ${code}`}>
          <Line label={name} value={money(price, currency)} />
          <Line label="Envío" value={money(delivery, currency)} />
          {taxLines}
          <Line label="Total" value={money(total, currency)} strong />
        </ExampleCard>
        <ExampleCard title="Reportes">
          <Line label="Vendido y cobrado" value={money(total, currency)} strong />
          {taxLines ?? (
            <span className="text-xs text-muted-foreground">Sin separar impuestos.</span>
          )}
        </ExampleCard>
      </div>
    </div>
  )
}

function ExampleCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-xl border p-3 text-sm">
      <span className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        {title}
      </span>
      {children}
    </div>
  )
}

function Line({
  label,
  value,
  muted,
  strong,
}: {
  label: string
  value: string
  muted?: boolean
  strong?: boolean
}) {
  return (
    <span
      className={cn(
        "flex justify-between gap-3",
        muted && "text-muted-foreground",
        strong && "border-t pt-1 font-semibold",
      )}
    >
      <span className="min-w-0 break-words">{label}</span>
      <span className="shrink-0 tabular-nums">{value}</span>
    </span>
  )
}
