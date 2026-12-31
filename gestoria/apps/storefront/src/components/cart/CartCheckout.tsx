import { noNumber, type Pin, pinAt, safePoint, tellsPlace } from "@gestoria/app/address/pin"
import { money } from "@gestoria/app/money"
import { clockText, type FlashView, useFlashLeft } from "@gestoria/app/storefront/flash"
import { coverPhoto, type Showcase, storeFreeFrom } from "@gestoria/app/storefront/lib"
import { VpFreeBar, VpSheet } from "@gestoria/app/storefront/product"
import { BackLink, ShopFrame, unitsText } from "@gestoria/app/storefront/shop"
import { Plus, ReceiptText } from "lucide-react"
import {
  type InputHTMLAttributes,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { localPhone } from "../../lib/arrival"
import {
  type CartDelivery,
  type CartLineView,
  type CartPreviewQuote,
  type CartView,
  cartAmounts,
  centsOf,
  changeVariant,
  choiceAt,
  countOf,
  type DeliveryOption,
  dayFor,
  daysOf,
  hoursText,
  limitFor,
  orderPath,
  type PaymentOption,
  paymentOptions,
  placePriceText,
  productQuantity,
  publicZone,
  samePayment,
  setQuantity,
  together,
  UNPAID_WORDS,
  zoneAt,
} from "../../lib/cart"
import {
  type AddDetail,
  type AddedResultDetail,
  type CartDetail,
  type CartLiveDetail,
  EVENTS,
  request,
} from "../../lib/events"
import { type InvoiceDraft, readInvoiceDraft, writeInvoiceDraft } from "../../lib/invoice"
import { openWhatsApp, whatsappMessage } from "../useStorefront"
import { CartAddress } from "./CartAddress"
import { ChangeItemSheet, InvoiceSheet } from "./CartSheets"
import {
  arrivalWords,
  Choice,
  ContactIcon,
  dayOption,
  ItemRow,
  MethodIcon,
  methodPrice,
  Next,
  PayChoices,
  type Step,
  Sure,
} from "./OrderSteps"
import { PlacePicker } from "./PlacePicker"
import { useCart } from "./useCart"
import "./cart.css"

/**
 * La ficha para «Cambiar» con lo que dijo el servidor de esa línea: la ficha se cargó antes y no
 * sabe que su talla se agotó estando en el pedido, así que no la ofrece como disponible.
 */
function withLineStock(page: Showcase | undefined, line: CartLineView): Showcase | undefined {
  if (!page || line.problem?.code !== "sold_out") return page
  return {
    ...page,
    product: {
      ...page.product,
      variants: page.product.variants.map((v) =>
        v.id === line.variantId ? { ...v, available: false, left: 0 } : v,
      ),
    },
  }
}

/**
 * Lo que ahorra con las promociones de hoy, con su nombre si es una sola: solo lo que es verdad
 * (lista menos el precio que dio el servidor), nunca una urgencia.
 */
function promoSavingOf(lines: CartLineView[]): { name: string | null; cents: number } | null {
  const promoted = lines.filter(
    (l) =>
      l.promotion &&
      !l.problem &&
      l.unitCents !== null &&
      l.listUnitCents !== null &&
      l.listUnitCents > l.unitCents,
  )
  const cents = promoted.reduce(
    (sum, l) => sum + ((l.listUnitCents ?? 0) - (l.unitCents ?? 0)) * l.quantity,
    0,
  )
  if (cents <= 0) return null
  const names = [...new Set(promoted.map((l) => l.promotion?.name ?? null))]
  return { name: names.length === 1 ? (names[0] ?? null) : null, cents }
}

/** En el pedido cada línea de relámpago dice su propia hora (D14): el contador es del servidor. */
function LineFlash({ flash }: { flash: FlashView }) {
  const left = useFlashLeft(flash)
  if (left <= 0) return <small>La oferta relámpago terminó: tu total se actualiza al pedir.</small>
  return (
    <small>
      ⚡ Pide antes de que termine ({flash.endsText.replace("hoy hasta", "hoy a")}) para llevarla a
      este precio. Quedan <time dateTime={flash.endsAt}>{clockText(left)}</time>
    </small>
  )
}

/** El pago en línea empieza en la página del pedido, con el mismo envío POST de su botón. */
function startPayment(path: string) {
  const form = document.createElement("form")
  form.method = "post"
  form.action = path
  document.body.append(form)
  form.submit()
  form.remove()
}

function dayWords(
  isoDate: string | null | undefined,
  days?: { date: string; label: string }[],
): string | null {
  if (!isoDate) return null
  const found = days?.find((d) => d.date === isoDate)
  if (found) return found.label
  const parsed = new Date(`${isoDate}T12:00:00Z`)
  if (Number.isNaN(parsed.getTime())) return isoDate
  const word = new Intl.DateTimeFormat("es-PE", {
    weekday: "long",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(parsed)
  return word.charAt(0).toUpperCase() + word.slice(1)
}

function useProducts(ids: string[]) {
  const [pages, setPages] = useState<Record<string, Showcase>>({})
  const wanted = [...new Set(ids)].sort().join(",")
  // biome-ignore lint/correctness/useExhaustiveDependencies: se pide una vez por producto
  useEffect(() => {
    let alive = true
    for (const id of wanted.split(",").filter(Boolean)) {
      if (pages[id]) continue
      fetch(`/api/product/${id}`)
        .then((r) => (r.ok ? (r.json() as Promise<Showcase>) : null))
        .then((page) => {
          if (alive && page) setPages((all) => ({ ...all, [id]: page }))
        })
        .catch(() => {})
    }
    return () => {
      alive = false
    }
  }, [wanted])
  return pages
}

/** Lo que se está escribiendo: la entrega, con el pin de su dirección. */
interface DeliveryForm extends CartDelivery {
  pin: Pin | null
  /** La ubicación que mandó por WhatsApp y si la entrega va ahí (por omisión, sí). */
  sent: { id: string; use: boolean } | null
}

const EMPTY_DELIVERY: DeliveryForm = {
  deliveryMethodId: "",
  zone: null,
  district: null,
  address: "",
  agency: "",
  destination: "",
  pickupName: "",
  pickupDocument: "",
  customerName: "",
  customerPhone: "",
  notes: "",
  deliverOn: null,
  slot: null,
  pin: null,
  sent: null,
}

/** La entrega guardada, otra vez en el formulario. */
const formOf = (saved: CartDelivery): DeliveryForm => ({
  ...EMPTY_DELIVERY,
  ...saved,
  pin: saved.point ? pinAt(saved.point, saved.address) : null,
})

const draftKey = (link: string) => `gestoria-cart-draft:${link}`

function readDraft(link: string): DeliveryForm | null {
  try {
    const saved = sessionStorage.getItem(draftKey(link))
    return saved ? { ...EMPTY_DELIVERY, ...(JSON.parse(saved) as Partial<DeliveryForm>) } : null
  } catch {
    return null
  }
}

function keepDraft(link: string, draft: DeliveryForm | null) {
  try {
    if (draft) sessionStorage.setItem(draftKey(link), JSON.stringify(draft))
    else sessionStorage.removeItem(draftKey(link))
  } catch {
    // Sin almacenamiento vive en memoria.
  }
}

/** Sin otra persona, recoge en la agencia quien compra. */
function payloadOf(form: DeliveryForm, method: DeliveryOption): CartDelivery {
  const parcel = method.type === "ParcelService"
  const toDoor = method.type === "DeliveryModeOwnFleet"
  const home = !parcel && method.type !== "OnSitePickup"
  const only = (on: boolean, value: string) => (on ? value.trim() : "")
  return {
    deliveryMethodId: method.id,
    zone: method.zoneBy === "zone" ? form.zone : null,
    district: method.zoneBy === "district" ? form.district : null,
    address: only(home, form.address),
    agency: only(parcel, form.agency),
    destination: only(parcel, form.destination),
    pickupName: only(parcel, form.pickupName.trim() || form.customerName),
    pickupDocument: only(parcel, form.pickupDocument),
    customerName: form.customerName.trim(),
    customerPhone: form.customerPhone.trim(),
    notes: form.notes.trim(),
    deliverOn: parcel ? null : (form.deliverOn ?? null),
    slot: parcel ? null : (form.slot ?? null),
    point: toDoor && !form.sent?.use ? safePoint(form.pin) : null,
    chatPlace: toDoor && form.sent?.use ? form.sent.id : null,
  }
}

type MissingFieldKey =
  | "customerName"
  | "customerPhone"
  | "district"
  | "zone"
  | "address"
  | "agency"
  | "destination"
  | "pickupName"
  | "pickupDocument"

const FIELD_DOM_ID: Record<MissingFieldKey, string> = {
  customerName: "d-nombre",
  customerPhone: "d-cel",
  district: "d-distrito",
  zone: "d-zona",
  address: "d-calle",
  agency: "d-agencia",
  destination: "d-destino",
  pickupName: "d-recoge",
  pickupDocument: "d-dni",
}

const FIELD_HINT: Record<MissingFieldKey, string> = {
  customerName: "Escribe tu nombre, con dos letras como mínimo.",
  customerPhone: "Escribe tu número de celular.",
  district: "Elige tu distrito de la lista.",
  zone: "Elige tu zona de la lista.",
  address: "Incluye la calle y el número de tu dirección.",
  agency: "Indica la agencia de envío.",
  destination: "Escribe la ciudad de destino.",
  pickupName: "Escribe el nombre de quien recoge.",
  pickupDocument: "Escribe el DNI o carné de quien recoge.",
}

/** El paso donde se escribe cada dato: lo que falta se pide ahí mismo. */
const CONTACT_FIELDS: MissingFieldKey[] = [
  "customerName",
  "customerPhone",
  "pickupName",
  "pickupDocument",
]
const stepOf = (field: MissingFieldKey): Step =>
  CONTACT_FIELDS.includes(field) ? "contact" : "address"

/** Lo primero que falta, en el orden en que se pregunta. */
function firstMissingField(
  form: DeliveryForm,
  method: DeliveryOption | undefined,
  otherPickup: boolean,
): MissingFieldKey | null {
  if (!method) return null
  const parcel = method.type === "ParcelService"
  if (method.zoneBy === "district" && !form.district) return "district"
  if (method.zoneBy === "zone" && !form.zone) return "zone"
  if (parcel) {
    if (!form.destination.trim()) return "destination"
    if (!form.agency.trim()) return "agency"
  } else if (
    method.type !== "OnSitePickup" &&
    (form.address.trim().length < 5 || noNumber(form.pin, form.address))
  )
    return "address"
  if (form.customerName.trim().length < 2) return "customerName"
  if (form.customerPhone.replace(/\D/g, "").length < 6) return "customerPhone"
  if (parcel) {
    if (otherPickup && !form.pickupName.trim()) return "pickupName"
    if (form.pickupDocument.trim().length < 6) return "pickupDocument"
  }
  return null
}

/** Tapa la dirección dejando solo el inicio reconocible («Av. Los ••••»). */
export function maskAddress(address: string): string {
  const clean = address.trim()
  if (!clean) return ""
  const keep = clean.length > 8 ? 7 : Math.max(1, Math.floor(clean.length / 2))
  return `${clean.slice(0, keep).trimEnd()} ••••`
}

/** Tapa el celular dejando solo los últimos 3 dígitos («•••• 418»). */
export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "")
  if (digits.length <= 3) return "••••"
  return `•••• ${digits.slice(-3)}`
}

/** Lo que guarda el navegador de cada paso: «Volver» y el botón atrás hacen lo mismo. */
interface Place {
  fromStore?: boolean
  step?: Step
  /** Cuántos pasos lleva desde que abrió el pedido. */
  depth?: number
}
const placeNow = () => (window.history.state ?? {}) as Place

/**
 * La compra por pasos (lienzo V18): lo que toca responder a la izquierda y su pedido a la derecha;
 * en el celular, una sola columna. Cómo lo recibe, a dónde, a nombre de quién y cómo paga.
 */
export function CartCheckout({ store }: { store: Showcase["store"] }) {
  const link = store.link ?? ""
  const cart = useCart(link)
  const [open, setOpen] = useState(false)
  const [editingDelivery, setEditingDelivery] = useState(false)
  const [notice, setNotice] = useState("")
  const message = useRef<HTMLParagraphElement>(null)
  const [missingField, setMissingField] = useState<MissingFieldKey | null>(null)
  const [changingLine, setChangingLine] = useState<CartLineView | null>(null)
  const [cancelOpen, setCancelOpen] = useState(false)
  const [invoiceOpen, setInvoiceOpen] = useState(false)
  const [invoiceDraft, setInvoiceDraft] = useState<InvoiceDraft | null>(null)
  const [step, setStep] = useState<Step | null>(null)
  const [otherPickup, setOtherPickup] = useState(false)
  const [noteOpen, setNoteOpen] = useState(false)
  /** Lo que tiene a la vista al elegir el pago: solo eso se puede confirmar. */
  const [review, setReview] = useState<{ view: CartView } | null>(null)
  const [payId, setPayId] = useState<string | null>(null)
  /** El total cambió solo: aunque haya un único medio, lo vuelve a elegir. */
  const [changed, setChanged] = useState(false)
  const [paysWith, setPaysWith] = useState("")
  const [paysError, setPaysError] = useState<string | null>(null)
  const paymentOpen = review !== null && samePayment(review.view, cart.view)
  const [finishing, setFinishing] = useState(false)
  const returnTo = useRef<{ scroll: number; element: HTMLElement | null } | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const [localDone, setLocalDone] = useState<{ code: string; path?: string } | null>(null)
  const [form, setForm] = useState<DeliveryForm>(EMPTY_DELIVERY)
  const [previewQuote, setPreviewQuote] = useState<CartPreviewQuote | null>(null)

  const { add, clearProblem, quoteDelivery, refresh } = cart
  const data = cart.view?.cart ?? null
  const options = cart.view?.options ?? null

  const productIds = useMemo(
    () => [
      ...(data?.lines.flatMap((l) => (l.productId ? [l.productId] : [])) ?? []),
      ...(data?.order?.lines.flatMap((l) => (l.productId ? [l.productId] : [])) ?? []),
    ],
    [data?.lines, data?.order?.lines],
  )
  const pages = useProducts(productIds)
  const editingPage = changingLine?.productId ? pages[changingLine.productId] : undefined
  const changePage = useMemo(
    () => (changingLine ? withLineStock(editingPage, changingLine) : undefined),
    [changingLine, editingPage],
  )

  // Inicializar ?cart=1 y factura guardada en esta sesión.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (params.has("cart")) {
      setOpen(true)
      setStep(placeNow().step ?? null)
    }
    setInvoiceDraft(readInvoiceDraft(link))
    const onPop = () => {
      const p = new URLSearchParams(window.location.search)
      setOpen(p.has("cart"))
      setStep(placeNow().step ?? null)
      setMissingField(null)
      setReview(null)
      setFinishing(false)
      setCancelOpen(false)
      setInvoiceOpen(false)
      setChangingLine(null)
    }
    const back = (event: PageTransitionEvent) => {
      if (event.persisted) setFinishing(false)
    }
    window.addEventListener("pageshow", back)
    window.addEventListener("popstate", onPop)
    return () => {
      window.removeEventListener("pageshow", back)
      window.removeEventListener("popstate", onPop)
    }
  }, [link])

  // La vuelta conserva la posición y el foco.
  useLayoutEffect(() => {
    if (!open) return
    const root = document.documentElement
    const previous = document.activeElement
    const target = previous instanceof HTMLElement && previous !== document.body ? previous : null
    const back = returnTo.current ?? { scroll: window.scrollY, element: target }
    if (target?.isConnected && !target.closest("dialog")) back.element = target
    root.classList.add("cart-open")
    window.scrollTo(0, 0)
    heading.current?.focus({ preventScroll: true })
    return () => {
      root.classList.remove("cart-open")
      window.scrollTo(0, back.scroll)
      back.element?.focus({ preventScroll: true })
      returnTo.current = null
    }
  }, [open])

  const openCart = useCallback(() => {
    const url = new URL(window.location.href)
    if (!url.searchParams.has("cart")) {
      returnTo.current = {
        scroll: window.scrollY,
        element: document.activeElement as HTMLElement | null,
      }
      url.searchParams.set("cart", "1")
      window.history.pushState({ fromStore: true, depth: 0 } satisfies Place, "", url)
      setStep(null)
    }
    setOpen(true)
  }, [])

  const closeCart = useCallback(() => {
    const place = placeNow()
    if (place.fromStore) {
      window.history.go(-1 - (place.depth ?? 0))
      return
    }
    const url = new URL(window.location.href)
    url.searchParams.delete("cart")
    window.history.replaceState(null, "", url)
    setOpen(false)
  }, [])

  const goStep = useCallback((next: Step) => {
    const place = placeNow()
    window.history.pushState(
      { ...place, step: next, depth: (place.depth ?? 0) + 1 } satisfies Place,
      "",
      window.location.href,
    )
    setStep(next)
    requestAnimationFrame(() => {
      window.scrollTo(0, 0)
      heading.current?.focus({ preventScroll: true })
    })
  }, [])

  // Sincronizar formulario de entrega con el borrador o lo que ya guardó el carrito, sin pisar una edición abierta.
  const deliveryKey = JSON.stringify(data?.delivery ?? null)
  const person = data?.person ?? null
  const personKey = person ? `${person.name}|${person.phone}` : ""
  const deliveryOptionsKey = options
    ? `${options.deliveries.map((d) => d.id).join(",")}|${options.days?.map((d) => d.date).join(",") ?? ""}`
    : ""
  const chatPlace = data?.chatPlace ?? null
  // biome-ignore lint/correctness/useExhaustiveDependencies: sincroniza solo al cambiar la entrega guardada o las opciones disponibles
  useEffect(() => {
    if (!options || (editingDelivery && form.sent?.id === chatPlace?.id)) return
    const orderable = options.deliveries.filter((d) => d.orderable)
    const saved = data?.delivery
    const draft = readDraft(link)
    // Llegó desde su WhatsApp: su nombre y su número ya se saben; los puede cambiar.
    const kept: DeliveryForm =
      draft ??
      (saved
        ? formOf(saved)
        : {
            ...EMPTY_DELIVERY,
            customerName: person?.name ?? "",
            customerPhone: localPhone(person?.phone),
          })
    const chosenMethod = orderable.find((d) => d.id === kept.deliveryMethodId) ?? orderable[0]
    // Vale lo último que dio: si mandó otra ubicación, lo escrito era de la anterior.
    const base: DeliveryForm = { ...kept, sent: null }
    if (chatPlace) {
      const toDoor = (id?: string) =>
        orderable.find((d) => d.id === id)?.type === "DeliveryModeOwnFleet"
      const said = draft?.sent?.id === chatPlace.id ? draft.sent.use : null
      // Guardada para recoger o por agencia, no dice nada de su puerta: si cambia a reparto, vale esta.
      const wrote = toDoor(saved?.deliveryMethodId) && !draft
      const use = said ?? (!wrote || chatPlace.used || chatPlace.another)
      base.sent = { id: chatPlace.id, use }
      if (use) base.pin = null
      if (use && chosenMethod && toDoor(chosenMethod.id)) {
        if (said === null && (draft?.sent || draft?.pin)) base.address = ""
        Object.assign(base, choiceAt(chatPlace, chosenMethod))
      }
    }
    // El distrito o la zona los elige ella: sin elegir, no se cotiza ni se promete un envío.
    // Un borrador con un lugar que la tienda ya no tiene se vuelve a elegir.
    const defaultDistrict =
      chosenMethod?.zoneBy === "district" &&
      chosenMethod.zones.some((z) => z.districts.some((d) => d.code === base.district))
        ? base.district
        : null
    const defaultZone =
      chosenMethod?.zoneBy === "zone" && chosenMethod.zones.some((z) => z.name === base.zone)
        ? base.zone
        : null
    const defaultDay = dayFor(chosenMethod, options, base.deliverOn)
    const defaultSlot =
      (options.slots?.some((s) => s.start === base.slot?.start && s.end === base.slot?.end)
        ? base.slot
        : null) ??
      (options.slots && options.slots.length > 0
        ? {
            start: (options.slots[1] ?? options.slots[0])!.start,
            end: (options.slots[1] ?? options.slots[0])!.end,
          }
        : null)
    const agencies = chosenMethod?.agencies ?? []
    const agency =
      agencies.length === 1
        ? agencies[0]!
        : agencies.length && !agencies.includes(base.agency)
          ? ""
          : base.agency
    if (
      saved &&
      (draft ||
        chosenMethod?.id !== saved.deliveryMethodId ||
        defaultDistrict !== saved.district ||
        defaultZone !== saved.zone ||
        (chosenMethod?.type === "ParcelService"
          ? agency !== saved.agency
          : (saved.deliverOn && defaultDay !== saved.deliverOn) ||
            (saved.slot && defaultSlot !== saved.slot)))
    )
      setEditingDelivery(true)
    setOtherPickup(Boolean(base.pickupName && base.pickupName !== base.customerName))
    setNoteOpen(Boolean(base.notes))
    setForm({
      ...EMPTY_DELIVERY,
      ...base,
      deliveryMethodId: chosenMethod?.id ?? "",
      agency,
      district: defaultDistrict,
      zone: defaultZone,
      deliverOn: defaultDay,
      slot: defaultSlot,
    })
  }, [link, deliveryKey, deliveryOptionsKey, personKey, chatPlace?.id])

  // Pedir al servidor (`POST /api/cart/quote`) la cotización cuando cambia método, distrito o zona antes de guardar la entrega.
  const orderableDeliveries = options?.deliveries.filter((d) => d.orderable) ?? []
  const method =
    orderableDeliveries.find((d) => d.id === form.deliveryMethodId) ?? orderableDeliveries[0]
  const wantedMethodId = method?.id ?? ""
  const wantedZone = method?.zoneBy === "zone" ? form.zone : null
  const wantedDistrict = method?.zoneBy === "district" ? form.district : null
  const linesSignature = useMemo(
    () => (data?.lines ?? []).map((l) => `${l.variantId}:${l.quantity}`).join(","),
    [data?.lines],
  )
  useEffect(() => {
    if (!open || data?.order || !linesSignature || !wantedMethodId) {
      setPreviewQuote(null)
      return
    }
    if (data?.quote && !editingDelivery) {
      setPreviewQuote(null)
      return
    }
    setPreviewQuote(null)
    const def = data?.defaultQuote
    if (
      def &&
      def.deliveryMethodId === wantedMethodId &&
      def.zone === wantedZone &&
      def.district === wantedDistrict
    ) {
      setPreviewQuote(def)
      return
    }
    let alive = true
    void quoteDelivery({
      deliveryMethodId: wantedMethodId,
      zone: wantedZone,
      district: wantedDistrict,
    }).then((q) => {
      if (alive) setPreviewQuote(q)
    })
    return () => {
      alive = false
    }
  }, [
    open,
    data?.order,
    data?.quote,
    data?.defaultQuote,
    editingDelivery,
    linesSignature,
    wantedMethodId,
    wantedZone,
    wantedDistrict,
    quoteDelivery,
  ])

  const storeFree = storeFreeFrom(store)
  const pending = data?.order ?? null
  const matchingPreview =
    [previewQuote, data?.defaultQuote].find(
      (q) =>
        q &&
        q.deliveryMethodId === wantedMethodId &&
        q.zone === wantedZone &&
        q.district === wantedDistrict,
    ) ?? null
  // Al borrar el distrito no se vuelve a cobrar en pantalla el envío del lugar anterior.
  const activeQuote = open && (editingDelivery || !data?.quote) ? matchingPreview : undefined
  const amounts = useMemo(
    () => cartAmounts(data, storeFree, activeQuote),
    [data, storeFree, activeQuote],
  )
  const { subtotalCents, discountCents, deliveryCents, totalCents, free: freeNote } = amounts

  // Emitir estado enriquecido (`cartLive`) para portada, producto y panel de Sofi.
  const count = countOf(data)
  // El plazo para pagar es del pedido (`held_until`), nunca del carrito.
  // Si ya se vendió no corre ningún plazo: ese pedido no se puede pagar.
  const unsold = data?.order?.soldOut?.length ? null : data?.order
  const heldUntil = unsold?.heldUntil ?? null

  // Lo que lleva, con su foto y su talla en palabras: para la portada, la ficha, Sofi y WhatsApp.
  const liveLines = useMemo<CartLiveDetail["lines"]>(
    () =>
      data?.order
        ? data.order.lines.map((l, idx) => {
            const matching = l.variantId
              ? data.lines.find((x) => x.variantId === l.variantId)
              : data.lines.find((x) => x.productName === l.productName)
            const prodId = l.productId ?? matching?.productId ?? null
            const varId = l.variantId ?? matching?.variantId ?? null
            const page = prodId ? pages[prodId] : undefined
            const v = varId ? page?.product.variants.find((item) => item.id === varId) : undefined
            const photo = page
              ? (coverPhoto(page.media, v?.color ?? null)?.thumbnail ?? null)
              : null
            return {
              variantId: varId ?? `${idx}`,
              productId: prodId,
              productName: l.productName,
              variantName: l.variantName || null,
              quantity: l.quantity,
              unitCents: l.unitCents,
              photo,
            }
          })
        : (data?.lines ?? []).map((l) => {
            const page = l.productId ? pages[l.productId] : undefined
            const v = page?.product.variants.find((item) => item.id === l.variantId)
            const photo = page
              ? (coverPhoto(page.media, v?.color ?? null)?.thumbnail ?? null)
              : null
            const formattedVariant = v
              ? [v.color, v.size ? `${page?.product.columnLabel ?? "Talla"} ${v.size}` : null]
                  .filter(Boolean)
                  .join(" · ") || l.variantName
              : l.variantName
            return {
              variantId: l.variantId,
              productId: l.productId,
              productName: l.productName ?? "Producto",
              variantName: formattedVariant,
              quantity: l.quantity,
              unitCents: l.unitCents,
              photo,
            }
          }),
    [data, pages],
  )

  // Un toque abre WhatsApp con lo que quiere ya escrito (y el código del carrito, si hay).
  const startWhatsApp = useRef((_looking: string | null) => {})
  startWhatsApp.current = (looking) => {
    const message = whatsappMessage(liveLines, data?.currency ?? store.currency, {
      orderCode: data?.order?.code ?? null,
      looking,
    })
    void openWhatsApp(store, message).then((error) => {
      if (error) setNotice(error)
    })
  }

  useEffect(() => {
    if (!cart.loaded) return
    const detail: CartLiveDetail = {
      store: link,
      count,
      totalCents: amounts.totalCents,
      deliveryPending: amounts.deliveryPending,
      free: amounts.free,
      currency: data?.currency ?? store.currency,
      cartOpen: open,
      heldUntil,
      heldUntilText: unsold?.heldUntilText ?? null,
      soldOut: Boolean(data?.order?.soldOut?.length),
      customerName:
        data?.order?.customerName || data?.delivery?.customerName?.split(/\s+/)[0] || null,
      orderCode: data?.order?.code ?? null,
      orderUrl: data?.order?.url ?? null,
      lines: liveLines,
    }
    const tell = () =>
      window.dispatchEvent(new CustomEvent<CartLiveDetail>(EVENTS.cartLive, { detail }))
    const onReady = (e: Event) => {
      if ((e as CustomEvent<{ store?: string }>).detail?.store === link) tell()
    }
    window.addEventListener(EVENTS.ready, onReady)
    tell()
    return () => window.removeEventListener(EVENTS.ready, onReady)
  }, [cart.loaded, count, heldUntil, unsold, data, amounts, link, liveLines, open, store.currency])

  const adding = useRef(false)
  // Escuchar eventos `add`, `cart` y `whatsapp`.
  useEffect(() => {
    const onAdd = (event: Event) => {
      const detail = (event as CustomEvent<AddDetail>).detail
      if (detail?.store !== link) return
      event.preventDefault()
      if (adding.current) return
      adding.current = true
      void (async () => {
        const ok = await add({ variantId: detail.variantId, quantity: detail.quantity })
        const now = cart.latest.current
        const prob = cart.lastProblem.current
        adding.current = false
        const showCart = Boolean(detail.openCart || prob?.code === "ORDER_OPEN")
        const line = now?.cart.lines.find((l) => l.variantId === detail.variantId)
        const addedDetail: AddedResultDetail = {
          store: link,
          ok,
          openCart: showCart,
          productName: line?.productName ?? detail.productName,
          variantName: line?.variantName ?? null,
          quantity: line?.quantity ?? detail.quantity,
          problem: ok ? null : (prob?.message ?? "No pudimos agregar ese producto."),
        }
        window.dispatchEvent(
          new CustomEvent<AddedResultDetail>(EVENTS.added, { detail: addedDetail }),
        )
        if (showCart) openCart()
      })()
    }
    const onCart = (event: Event) => {
      const detail = (event as CustomEvent<CartDetail>).detail
      if (detail?.store !== link) return
      event.preventDefault()
      if (detail.close) {
        closeCart()
        return
      }
      clearProblem()
      setNotice("")
      openCart()
      void refresh()
    }
    const onWhatsApp = (event: Event) => {
      const detail = (event as CustomEvent<{ store?: string; looking?: string | null }>).detail
      if (detail?.store !== link) return
      event.preventDefault()
      startWhatsApp.current(detail.looking ?? null)
    }
    const onRefresh = (event: Event) => {
      const detail = (event as CustomEvent<{ store?: string }>).detail
      if (detail?.store !== link) return
      void refresh()
    }
    window.addEventListener(EVENTS.add, onAdd)
    window.addEventListener(EVENTS.cart, onCart)
    window.addEventListener(EVENTS.whatsapp, onWhatsApp)
    window.addEventListener("gestoria:storefront:cart-refresh", onRefresh)
    return () => {
      window.removeEventListener(EVENTS.add, onAdd)
      window.removeEventListener(EVENTS.cart, onCart)
      window.removeEventListener(EVENTS.whatsapp, onWhatsApp)
      window.removeEventListener("gestoria:storefront:cart-refresh", onRefresh)
    }
  }, [add, cart.lastProblem, cart.latest, clearProblem, closeCart, link, openCart, refresh])

  const hasItems = Boolean(data?.order ? data.order.lines.length : data?.lines.length)

  // Algo cambió sin que lo tocara (otra pestaña, Sofi, el precio): se avisa y vuelve a elegir.
  useEffect(() => {
    if (review && !paymentOpen && !finishing) {
      setReview(null)
      setPayId(null)
      setChanged(true)
      // Sin productos ya lo dice el título, y no hay total que revisar.
      if (hasItems)
        setNotice("Tu pedido o la forma de pago cambió. Revisa el total antes de confirmar.")
    }
  }, [review, paymentOpen, finishing, hasItems])

  /** Mandó otra ubicación por WhatsApp después de guardar su entrega: falta su calle. */
  const sentAnother = Boolean(data?.delivery && chatPlace?.another)
  // Al cerrar una hoja, el aviso del servidor puede quedar varias pantallas más arriba.
  const problem =
    cart.problem?.message ??
    (data?.delivery && (!editingDelivery || sentAnother) ? data.problem : null)
  const showProblem = !cancelOpen && !changingLine && !missingField
  useEffect(() => {
    if (open && showProblem && (notice || problem))
      message.current?.scrollIntoView({ block: "nearest" })
  }, [open, showProblem, notice, problem])

  // Llegó al pago con la entrega guardada: lo que ve ahora es lo que puede confirmar.
  const deliverySaved = Boolean(data?.delivery && data.quote && !editingDelivery)
  const deliveryKept = Boolean(data?.delivery && !editingDelivery)
  const single = orderableDeliveries.length === 1
  const first: Step = single ? "address" : "shipping"
  const wanted: Step = step ?? (sentAnother ? "address" : deliveryKept ? "pay" : first)
  // Volver atrás hasta el pago deja la entrega como estaba guardada.
  const stage: Step =
    wanted !== "pay" ? wanted : !data?.delivery ? first : sentAnother ? "address" : "pay"
  const restoring = open && stage === "pay" && editingDelivery && Boolean(data?.quote)
  useEffect(() => {
    if (!restoring || !data?.delivery) return
    keepDraft(link, null)
    setEditingDelivery(false)
    setForm({
      ...formOf(data.delivery),
      sent: chatPlace && { id: chatPlace.id, use: chatPlace.used },
    })
    setOtherPickup(
      Boolean(data.delivery.pickupName && data.delivery.pickupName !== data.delivery.customerName),
    )
  }, [restoring, data?.delivery, link, chatPlace])
  useEffect(() => {
    if (!open || stage !== "pay" || !deliverySaved || review || changingLine || finishing) return
    if (cart.view && !cart.view.cart.order) setReview({ view: cart.view })
  }, [open, stage, deliverySaved, review, changingLine, finishing, cart.view])

  if (!open) return null

  const currency = data?.currency ?? store.currency
  const m = (cents: number) => money(cents, currency)
  const districts = method?.zones.flatMap((z) => z.districts.map((d) => ({ ...d, zone: z }))) ?? []

  // Sin el distrito o la zona, el total todavía no lleva el envío: se dice, no se esconde.
  const totalText =
    totalCents === null
      ? "—"
      : `${m(totalCents)}${!pending && deliveryCents === null ? " + envío" : ""}`

  // Lo que ahorra con las promociones de hoy (precio de lista menos el que da el servidor).
  const promoSaving = pending ? null : promoSavingOf(data?.lines ?? [])

  const placeName = pending
    ? publicZone(pending.deliveryZone)
    : (matchingPreview?.placeLabel ??
      (method?.zoneBy === "district"
        ? (districts.find((d) => d.code === form.district)?.name ?? null)
        : method?.zoneBy === "zone"
          ? form.zone
          : null))
  const shippingLabel = pending
    ? [pending.deliveryName, publicZone(pending.deliveryZone)].filter(Boolean).join(" · ") ||
      "Envío"
    : method?.type === "OnSitePickup"
      ? "Recojo"
      : placeName
        ? `Envío a ${placeName}`
        : "Envío"

  const methods = paymentOptions(options?.payments ?? [], data?.quote ?? null)
  const hasPayment = Boolean(options?.payments.length)
  const canOrder = Boolean(method && hasPayment)
  // Con una sola forma de pagar no hay nada que elegir; el medio se puede cambiar ahí mismo.
  const oneWay = new Set(methods.map((p) => p.collection)).size === 1
  const chosen =
    methods.find((p) => p.id === payId) ?? (oneWay && !changed ? (methods[0] ?? null) : null)
  const pendingPath = orderPath(pending?.url ?? null)
  const firstName =
    pending?.customerName ||
    (form.customerName.trim() ? form.customerName.trim().split(/\s+/)[0] : "")

  const placeGiven = form.sent?.use ? chatPlace : tellsPlace(form.pin) ? form.pin : null

  const busy = cart.busy !== null || finishing
  const days = daysOf(method, options)
  const slots = options?.slots ?? []

  const updateForm = (patch: Partial<DeliveryForm>) => {
    const next: DeliveryForm = {
      ...form,
      deliveryMethodId: method?.id ?? form.deliveryMethodId,
      ...patch,
    }
    setForm(next)
    keepDraft(link, next)
    setMissingField(null)
    setNotice("")
    clearProblem()
  }

  const openSofi = (prompt?: string) => {
    request("chat", {
      store: link,
      productId: null,
      variantId: null,
      color: null,
      size: null,
      prompt: prompt ?? null,
    })
  }

  const saveInvoiceToOrder = async (
    tokenPath: string,
    draft: InvoiceDraft | null,
  ): Promise<boolean> => {
    if (!draft) return true
    const token = tokenPath.split("/").pop()
    if (!token) return true
    try {
      const res = await fetch(`/api/order/${token}/invoice`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draft),
      })
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as {
          error?: { message?: string }
        } | null
        setNotice(
          err?.error?.message ??
            "No pudimos guardar los datos de tu factura. Revisa el RUC e inténtalo de nuevo.",
        )
        return false
      }
      writeInvoiceDraft(link, null)
      setInvoiceDraft(null)
      return true
    } catch {
      setNotice("No pudimos guardar los datos de tu factura. Inténtalo en un momento.")
      return false
    }
  }

  const fieldError = (key: MissingFieldKey) =>
    missingField !== key
      ? undefined
      : cart.problem?.fields[key] ||
        (key === "address" && noNumber(form.pin, form.address)
          ? "Falta el número de tu puerta. Si no tiene, escribe «s/n»."
          : FIELD_HINT[key])

  /** Elige otro distrito o zona a mano: el punto era de otro lugar. */
  const placeByHand = (patch: Pick<Partial<DeliveryForm>, "district" | "zone">) =>
    updateForm({ ...patch, pin: null, sent: form.sent && { ...form.sent, use: false } })

  /** Un dato de la entrega: se escribe una vez y vale para WhatsApp y para la tienda. */
  const field = (
    key: MissingFieldKey,
    label: string,
    value: string,
    onValue: (value: string) => void,
    more: InputHTMLAttributes<HTMLInputElement>,
  ) => {
    const error = fieldError(key)
    return (
      <label className="vp-field" htmlFor={FIELD_DOM_ID[key]}>
        {label}
        <input
          id={FIELD_DOM_ID[key]}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "d-error" : undefined}
          {...more}
          value={value}
          onChange={(e) => onValue(e.target.value)}
        />
        {error ? (
          <span className="mal" id="d-error" role="alert">
            {error}
          </span>
        ) : null}
      </label>
    )
  }

  const focusField = (field: MissingFieldKey) => {
    setMissingField(field)
    setEditingDelivery(true)
    if (stepOf(field) !== stage) goStep(stepOf(field))
    requestAnimationFrame(() => {
      const el = document.getElementById(FIELD_DOM_ID[field])
      el?.focus({ preventScroll: true })
      el?.scrollIntoView({ block: "center" })
    })
  }

  // Una sola entrada al pago. Guardar la entrega nunca confirma el pedido.
  const choosePayment = async () => {
    if (busy) return
    clearProblem()
    setNotice("")
    if (pending) {
      if (!pendingPath) return openSofi()
      setFinishing(true)
      if (await saveInvoiceToOrder(pendingPath, invoiceDraft)) window.location.assign(pendingPath)
      else setFinishing(false)
      return
    }
    if (!method || !hasPayment) return openSofi()
    const missing = firstMissingField(form, method, otherPickup)
    if (missing) {
      focusField(missing)
      return
    }
    if (!deliverySaved || !data?.quote) {
      if (!(await cart.saveDelivery(payloadOf(form, method)))) {
        const field = Object.keys(cart.lastProblem.current?.fields ?? {})[0] as MissingFieldKey
        if (Object.hasOwn(FIELD_DOM_ID, field)) focusField(field)
        return
      }
      keepDraft(link, null)
      setEditingDelivery(false)
    }
    const current = cart.latest.current
    const quote = current?.cart.quote
    if (!quote || !paymentOptions(current.options.payments, quote).length) {
      setNotice(
        current?.cart.problem ??
          "No hay formas de pago para esta entrega. Elige otra o pregúntale a Sofi.",
      )
      setEditingDelivery(true)
      return
    }
    setReview({ view: current })
    goStep("pay")
  }

  /** Lo de este paso está completo: sigue el que falte, o el pago. */
  const next = () => {
    clearProblem()
    setNotice("")
    const missing = firstMissingField(form, method, otherPickup)
    if (missing && stepOf(missing) === "address") return focusField(missing)
    if (missing && stage === "address") return goStep("contact")
    void choosePayment()
  }

  const placeWithPayment = async (payment: PaymentOption, paysWithCents: number | null) => {
    if (busy || !review || !paymentOpen) return
    setFinishing(true)
    if (!(await cart.order(review.view, payment, paysWithCents))) {
      setFinishing(false)
      if (cart.lastProblem.current?.code === "CART_CHANGED" || !cart.latest.current?.cart.quote) {
        setReview(null)
        setPayId(null)
        setChanged(true)
      }
      return
    }
    setReview(null)

    const now = cart.latest.current
    const latestOrder = now?.cart.order ?? now?.cart.orders[0]
    const path = orderPath(latestOrder?.url ?? null)
    if (path) {
      if (!(await saveInvoiceToOrder(path, invoiceDraft))) {
        // El pedido ya existe aunque falle la factura. Reintentar solo guarda sus datos.
        setLocalDone({ code: latestOrder?.code ?? "", path })
        setInvoiceOpen(true)
        window.scrollTo(0, 0)
        setFinishing(false)
        return
      }
      if (payment.collection === "link") {
        startPayment(path)
        return
      }
      if (payment.collection === "proof") {
        window.location.assign(`${path}?manual=${encodeURIComponent(payment.id)}`)
        return
      }
      window.location.assign(path)
      return
    }

    setFinishing(false)
    if (latestOrder) setLocalDone({ code: latestOrder.code })
  }

  const confirmPayment = () => {
    if (!chosen || !data?.quote) return
    const cash = chosen.kind === "cash" && chosen.collection === "on_delivery"
    const cents = cash && paysWith.trim() ? centsOf(paysWith, currency) : null
    if (cash && paysWith.trim() && cents === null) {
      setPaysError("Escribe el monto con el que vas a pagar.")
      document.getElementById("f-cambio")?.focus()
      return
    }
    void placeWithPayment(chosen, cents)
  }

  const expired = Boolean(pending?.heldUntil && Date.parse(pending.heldUntil) <= Date.now())
  const soldOut = pending?.soldOut?.length ? pending.soldOut.join(" y ") : null
  const abandonOrder = async (orderId: string) => {
    if (!(await cart.abandon(orderId))) return
    setCancelOpen(false)
    setNotice(
      soldOut
        ? "Pedido anulado. Cambia o quita lo que ya se vendió y pide lo demás."
        : "Pedido anulado. Puedes cambiar los productos o la entrega y volver a pedir.",
    )
    window.scrollTo(0, 0)
  }
  const pickup = method?.type === "OnSitePickup"
  const parcel = method?.type === "ParcelService"
  /** Cambia algo de una entrega que ya estaba guardada. */
  const editing = editingDelivery && Boolean(data?.delivery)
  // Ya dio sus datos: del lugar pasa directo al pago.
  const contactReady =
    form.customerName.trim().length > 1 &&
    form.customerPhone.replace(/\D/g, "").length > 5 &&
    (!parcel ||
      (form.pickupDocument.trim().length > 5 && (!otherPickup || Boolean(form.pickupName.trim()))))
  const nextLabel = cart.busy ?? (editing ? "Guardar cambios" : "Elegir pago")

  const told =
    showProblem && (problem || notice) ? (
      <p
        ref={message}
        className={problem || changed ? "sh-told warn" : "sh-told"}
        role={problem ? "alert" : "status"}
      >
        {problem || notice}
      </p>
    ) : null

  const back = (to: Step) => (
    <BackLink
      onBack={() => {
        setMissingField(null)
        if ((placeNow().depth ?? 0) > 0) window.history.back()
        else {
          window.history.replaceState({ ...placeNow(), step: to }, "", window.location.href)
          setStep(to)
        }
      }}
    />
  )

  // ---- El pedido, siempre a la vista -------------------------------------------------------
  const photoOf = (productId: string | null, variantId: string | null) => {
    const page = productId ? pages[productId] : undefined
    const variant = page?.product.variants.find((item) => item.id === variantId)
    return {
      page,
      variant,
      photo: page ? (coverPhoto(page.media, variant?.color ?? null)?.thumbnail ?? null) : null,
    }
  }
  const knowsDelivery = !pending && stage !== "shipping"
  const showsWhere = stage === "contact" || stage === "pay"
  const oneLine = !pending && data?.lines.length === 1
  const fee = deliveryCents === null ? null : deliveryCents === 0 ? "Gratis" : m(deliveryCents)
  // Con un producto y sin nada que sumar, su precio ya es la cuenta.
  const plain = oneLine && discountCents === 0 && (!knowsDelivery || deliveryCents === 0)

  /** «Negra · Talla 37 · 2 unidades», igual antes y después de pedir. */
  const detailOf = (
    page: ReturnType<typeof photoOf>["page"],
    variant: ReturnType<typeof photoOf>["variant"],
    line: { variantName: string | null; quantity: number },
  ) =>
    [
      variant?.size ? variant.color : null,
      variant?.size ? `${page?.product.columnLabel ?? "Talla"} ${variant.size}` : line.variantName,
      line.quantity > 1 ? unitsText(line.quantity) : null,
    ]
      .filter(Boolean)
      .join(" · ")

  const items = pending
    ? pending.lines.map((line, index) => {
        const matching = line.variantId
          ? data?.lines.find((x) => x.variantId === line.variantId)
          : data?.lines.find((x) => x.productName === line.productName)
        const variantId = line.variantId ?? matching?.variantId ?? null
        const { page, variant, photo } = photoOf(
          line.productId ?? matching?.productId ?? null,
          variantId,
        )
        return (
          <ItemRow
            key={variantId ?? `${line.productName}-${line.variantName}`}
            big={index === 0}
            photo={photo}
            name={line.productName}
            detail={detailOf(page, variant, line)}
            price={m(line.unitCents * line.quantity)}
          />
        )
      })
    : (data?.lines ?? []).map((line, index) => {
        const { page, variant, photo } = photoOf(line.productId, line.variantId)
        return (
          <ItemRow
            key={line.variantId}
            big={index === 0}
            photo={photo}
            name={line.productName ?? "Producto ya no disponible"}
            detail={detailOf(page, variant, line)}
            label={plain ? (knowsDelivery ? "Total" : "Subtotal") : null}
            price={line.unitCents !== null ? m(line.unitCents * line.quantity) : null}
            action={
              <button
                type="button"
                className="sh-link"
                aria-label={`Cambiar ${line.productName ?? "este producto"}`}
                disabled={busy}
                onClick={() => setChangingLine(line)}
              >
                Cambiar
              </button>
            }
          >
            {line.problem ? <small className="mal">{line.problem.message}</small> : null}
            {line.promotion?.flash ? <LineFlash flash={line.promotion.flash} /> : null}
          </ItemRow>
        )
      })

  const pendingWhen = pending
    ? [
        dayWords(pending.deliverOn, options?.days),
        pending.slot?.label ? `de ${together(pending.slot.label)}` : null,
      ]
        .filter(Boolean)
        .join(", ")
    : ""
  const where = pending ? (
    <div className="sh-item sh-rule">
      <MethodIcon method={options?.deliveries.find((d) => d.name === pending.deliveryName)} />
      <div>
        <b>{pending.deliveryName || "Entrega coordinada"}</b>
        <small>
          {[pending.customerName, publicZone(pending.deliveryZone)].filter(Boolean).join(" · ")}
        </small>
        {pendingWhen && !soldOut ? <small className="ok">{pendingWhen}</small> : null}
      </div>
      <div className="sh-end">
        <b>{fee ?? "—"}</b>
      </div>
    </div>
  ) : method && showsWhere ? (
    <div className="sh-item sh-rule">
      <MethodIcon method={method} />
      <div>
        <b>{method.name}</b>
        <small>
          {pickup
            ? method.details
            : parcel
              ? [form.agency, form.destination].filter(Boolean).join(" · ")
              : [form.address.trim(), placeName].filter(Boolean).join(", ")}
        </small>
        {arrivalWords(method, form, options) ? (
          <small className="ok">{arrivalWords(method, form, options)}</small>
        ) : null}
        {stage === "pay" ? (
          <small>
            {form.customerName} · {form.customerPhone}
          </small>
        ) : null}
        {stage === "pay" && parcel && otherPickup ? <small>Recoge {form.pickupName}</small> : null}
      </div>
      <div className="sh-end">
        <b>{fee ?? "—"}</b>
        {stage === "pay" ? (
          <button
            type="button"
            className="sh-link"
            aria-label="Cambiar la entrega o tus datos"
            disabled={busy}
            onClick={() => {
              setEditingDelivery(true)
              setReview(null)
              setNotice("")
              goStep("shipping")
            }}
          >
            Cambiar
          </button>
        ) : null}
      </div>
    </div>
  ) : knowsDelivery && method ? (
    <div className="sh-sum sh-rule">
      <span>{shippingLabel}</span>
      <b>
        {/* Ya eligió el lugar y su precio está por llegar: no se le pide otra vez. */}
        {fee ??
          (method.zoneBy === "district"
            ? form.district
              ? "Por calcular"
              : "Elige tu distrito"
            : method.zoneBy === "zone"
              ? form.zone
                ? "Por calcular"
                : "Elige tu zona"
              : "Se acuerda")}
      </b>
    </div>
  ) : null

  const invoice =
    stage === "pay" && !pending && options?.issuesInvoices ? (
      <div className="sh-item sh-rule">
        {invoiceDraft ? (
          <>
            <span className="sh-ico">
              <ReceiptText aria-hidden />
            </span>
            <div>
              <b>Factura</b>
              <small>
                {invoiceDraft.legalName} · RUC {invoiceDraft.taxId}
              </small>
            </div>
          </>
        ) : (
          <div>Boleta</div>
        )}
        <div className="sh-end">
          <button
            type="button"
            className="sh-link"
            disabled={busy}
            onClick={() => setInvoiceOpen(true)}
          >
            {invoiceDraft ? "Cambiar" : "Pedir factura"}
          </button>
          {invoiceDraft ? (
            <button
              type="button"
              className="sh-link"
              disabled={busy}
              onClick={() => {
                setInvoiceDraft(null)
                writeInvoiceDraft(link, null)
              }}
            >
              Prefiero boleta
            </button>
          ) : null}
        </div>
      </div>
    ) : null

  /** El enlace lo abrió otra persona: se queda con lo suyo y no con los datos de quien lo recibió. */
  const notMe = async () => {
    setNotice("")
    if (!(await cart.leave())) {
      setNotice("No pudimos cerrar esta compra. Revisa tu conexión y vuelve a tocar «No soy yo».")
      return
    }
    keepDraft(link, null)
    setEditingDelivery(false)
    setForm(EMPTY_DELIVERY)
    setReview(null)
    setPayId(null)
  }

  const receipt = (
    <section
      className={pending ? "sh-order named" : "sh-order"}
      aria-label={pending ? `Pedido ${pending.code}` : "Tu pedido"}
    >
      <div className="sh-receipt">
        <div className="sh-order-top">
          <h2>{pending ? `Pedido ${pending.code}` : "Tu pedido"}</h2>
          {pending ? (
            <b className={soldOut || expired ? "warn" : undefined}>
              {soldOut ? "Ya se vendió" : expired ? "Plazo vencido" : "Por pagar"}
            </b>
          ) : null}
        </div>
        {person ? (
          <p className="sh-person">
            <span>
              Compras como <b>{person.name ?? maskPhone(person.phone ?? "")}</b>
            </span>
            <button type="button" className="sh-link" onClick={() => void notMe()}>
              No soy yo
            </button>
          </p>
        ) : null}
        {items}
        {pending ? null : (
          <a className="sh-link sh-add" href="/">
            <Plus aria-hidden />
            Agregar otro modelo
          </a>
        )}
        {where}
        {invoice}
        {discountCents > 0 ? (
          <div className="sh-sum sh-rule ok">
            <span>Oferta de Sofi</span>
            <b>−{m(discountCents)}</b>
          </div>
        ) : null}
        {promoSaving ? (
          <div className="sh-sum sh-rule ok">
            <span>{promoSaving.name ? `Ahorras con «${promoSaving.name}»` : "Ahorras hoy"}</span>
            <b>{m(promoSaving.cents)}</b>
          </div>
        ) : null}
        {plain ? null : (
          <div className="sh-total">
            <span>{pending || knowsDelivery ? "Total" : "Subtotal"}</span>
            <b aria-live="polite">
              {pending || knowsDelivery
                ? totalText
                : subtotalCents === null
                  ? "—"
                  : m(subtotalCents)}
            </b>
          </div>
        )}
        {!pending && stage === "shipping" && !editing && orderableDeliveries.length ? (
          <small className="sh-later">El costo del envío depende de dónde lo recibes.</small>
        ) : null}
      </div>
      {freeNote && stage !== "pay" ? <VpFreeBar currency={currency} note={freeNote} /> : null}
      {stage === "pay" || pending ? <Sure store={store} /> : null}
    </section>
  )

  // ---- Lo que toca responder ---------------------------------------------------------------
  const steps: Record<
    Step,
    () => { turn: string; aside?: ReactNode; pick: ReactNode; bar?: ReactNode }
  > = {
    shipping: () => ({
      turn: editing ? "¿Qué quieres cambiar?" : "¿Cómo quieres recibirlo?",
      aside: editing ? back("pay") : null,
      pick: (
        <div className="sh-choices">
          {orderableDeliveries.map((d) => (
            <Choice
              key={d.id}
              icon={<MethodIcon method={d} choice />}
              title={d.name}
              detail={d.type === "ParcelService" ? d.eta || d.details : d.details || d.eta}
              price={methodPrice(d, subtotalCents, currency)}
              on={editing && d.id === method?.id}
              disabled={busy}
              onClick={() => {
                if (d.id !== method?.id)
                  updateForm({
                    deliveryMethodId: d.id,
                    agency: d.agencies.length === 1 ? d.agencies[0]! : "",
                    district: null,
                    zone: null,
                    // El lugar que ya dio dice la zona de esta otra forma de entrega.
                    ...(placeGiven ? choiceAt(placeGiven, d) : {}),
                    deliverOn: dayFor(d, options, form.deliverOn),
                  })
                goStep("address")
              }}
            />
          ))}
          {editing ? (
            <Choice
              icon={<ContactIcon />}
              title="Tus datos"
              detail={`${form.customerName} · ${form.customerPhone}`}
              disabled={busy}
              onClick={() => goStep("contact")}
            />
          ) : null}
        </div>
      ),
    }),
    address: () => ({
      turn: pickup
        ? "¿Cuándo pasas a recogerlo?"
        : parcel
          ? "¿A dónde te lo envío?"
          : "¿A dónde te lo llevo?",
      aside: first === "address" && !step ? null : back("shipping"),
      pick: (
        <form
          className="sh-form"
          noValidate
          onSubmit={(event) => {
            event.preventDefault()
            next()
          }}
        >
          {pickup && (method.details || method.openingHours.length > 0) ? (
            <p className="sh-plain">
              {method.details}
              {method.openingHours.map((hours) => (
                <span key={hoursText(hours)} className="block">
                  {hoursText(hours)}
                </span>
              ))}
            </p>
          ) : null}
          {method?.zoneBy === "district" ? (
            <PlacePicker
              id="d-distrito"
              label="Distrito"
              sorted
              placeholder="Escribe tu distrito"
              note={form.district && fee ? `Envío ${fee}` : undefined}
              error={fieldError("district")}
              value={form.district}
              onChange={(district) => placeByHand({ district })}
              options={districts.map((d) => ({
                value: d.code,
                name: d.name,
                price: placePriceText(d.zone, m),
              }))}
            />
          ) : null}
          {method?.zoneBy === "zone" ? (
            <PlacePicker
              id="d-zona"
              label="Tu zona"
              placeholder="Elige tu zona"
              note={form.zone && fee ? `Envío ${fee}` : undefined}
              error={fieldError("zone")}
              value={form.zone}
              onChange={(zone) => placeByHand({ zone })}
              options={method.zones.map((z) => ({
                value: z.name,
                name: z.name,
                price: placePriceText(z, m),
              }))}
            />
          ) : null}
          {parcel ? (
            <>
              <div className="sh-two">
                {field(
                  "destination",
                  "Ciudad",
                  form.destination,
                  (destination) => updateForm({ destination }),
                  { autoComplete: "address-level2", maxLength: 80, placeholder: "Ej. Trujillo" },
                )}
                {method.agencies.length > 0 ? (
                  <label className="vp-field" htmlFor="d-agencia">
                    Agencia
                    <select
                      id="d-agencia"
                      aria-invalid={fieldError("agency") ? true : undefined}
                      aria-describedby={fieldError("agency") ? "d-error" : undefined}
                      value={form.agency}
                      onChange={(e) => updateForm({ agency: e.target.value })}
                    >
                      <option value="">Elige una</option>
                      {method.agencies.map((a) => (
                        <option key={a} value={a}>
                          {a}
                        </option>
                      ))}
                    </select>
                    {fieldError("agency") ? (
                      <span className="mal" id="d-error" role="alert">
                        {fieldError("agency")}
                      </span>
                    ) : null}
                  </label>
                ) : (
                  field("agency", "Agencia", form.agency, (agency) => updateForm({ agency }), {
                    maxLength: 60,
                    placeholder: "Ej. Shalom",
                  })
                )}
              </div>
              {method.eta || method.details ? (
                <p className="sh-plain">
                  {[method.eta, method.details].filter(Boolean).join(" · ")}
                </p>
              ) : null}
            </>
          ) : pickup ? null : method?.type === "DeliveryModeOwnFleet" ? (
            <CartAddress
              method={method}
              address={form.address}
              pin={form.pin}
              district={form.district}
              sent={form.sent?.use ? chatPlace : null}
              error={fieldError("address")}
              priceOf={(place) => {
                const zone = zoneAt(place, method)
                return zone === null ? "No llegamos" : zone ? placePriceText(zone, m) : null
              }}
              onChange={(patch) => updateForm(patch)}
              onOther={() =>
                updateForm({
                  sent: form.sent && { ...form.sent, use: false },
                  ...(method.zoneBy ? { district: null, zone: null } : {}),
                })
              }
            />
          ) : (
            field("address", "Dirección", form.address, (address) => updateForm({ address }), {
              autoComplete: "street-address",
              maxLength: 240,
              placeholder: "Calle y número",
            })
          )}
          {!parcel && (days.length > 0 || slots.length > 0) ? (
            <div className="sh-two">
              {days.length > 0 ? (
                <label className="vp-field" htmlFor="d-dia">
                  Día
                  <select
                    id="d-dia"
                    value={form.deliverOn ?? ""}
                    onChange={(e) => updateForm({ deliverOn: e.target.value })}
                  >
                    {days.map((d) => (
                      <option key={d.date} value={d.date}>
                        {dayOption(d, true)}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              {slots.length > 0 ? (
                <label className="vp-field" htmlFor="d-hora">
                  Hora
                  <select
                    id="d-hora"
                    value={form.slot ? `${form.slot.start}-${form.slot.end}` : ""}
                    onChange={(e) => {
                      const slot = slots.find((s) => `${s.start}-${s.end}` === e.target.value)
                      if (slot) updateForm({ slot: { start: slot.start, end: slot.end } })
                    }}
                  >
                    {slots.map((s) => (
                      <option key={`${s.start}-${s.end}`} value={`${s.start}-${s.end}`}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
            </div>
          ) : null}
          {noteOpen ? (
            <label className="vp-field" htmlFor="d-ref">
              {pickup ? "Nota para la tienda (opcional)" : "Referencia (opcional)"}
              <input
                id="d-ref"
                maxLength={500}
                placeholder={pickup ? "Ej. Paso con mi hermana" : "Ej. Frente al parque"}
                value={form.notes}
                onChange={(e) => updateForm({ notes: e.target.value })}
              />
            </label>
          ) : (
            <button
              type="button"
              className="sh-link sh-add"
              onClick={() => {
                setNoteOpen(true)
                requestAnimationFrame(() => document.getElementById("d-ref")?.focus())
              }}
            >
              <Plus aria-hidden />
              {pickup ? "Agregar una nota" : "Agregar referencia"}
            </button>
          )}
          <Next disabled={busy}>{contactReady ? nextLabel : "Continuar"}</Next>
        </form>
      ),
    }),
    contact: () => ({
      turn: "¿A nombre de quién va el pedido?",
      aside: back("address"),
      pick: (
        <form
          className="sh-form"
          noValidate
          onSubmit={(event) => {
            event.preventDefault()
            next()
          }}
        >
          {field(
            "customerName",
            "Tu nombre",
            form.customerName,
            (customerName) => updateForm({ customerName }),
            { autoComplete: "name", maxLength: 120, placeholder: "Nombre y apellido" },
          )}
          {field(
            "customerPhone",
            "Tu celular",
            form.customerPhone,
            (customerPhone) => updateForm({ customerPhone }),
            {
              type: "tel",
              inputMode: "tel",
              autoComplete: "tel",
              maxLength: 30,
              placeholder: "Tu número con WhatsApp",
            },
          )}
          {parcel ? (
            <>
              <label className="sh-check">
                <input
                  type="checkbox"
                  checked={otherPickup}
                  onChange={(e) => {
                    setOtherPickup(e.target.checked)
                    updateForm({ pickupName: "", pickupDocument: "" })
                  }}
                />
                Lo recoge otra persona
              </label>
              {otherPickup
                ? field(
                    "pickupName",
                    "Quién lo recoge",
                    form.pickupName,
                    (pickupName) => updateForm({ pickupName }),
                    { maxLength: 80, placeholder: "Nombre y apellido" },
                  )
                : null}
              {field(
                "pickupDocument",
                otherPickup ? "Su DNI o carné de extranjería" : "Tu DNI o carné de extranjería",
                form.pickupDocument,
                (pickupDocument) => updateForm({ pickupDocument }),
                { maxLength: 20, placeholder: "Lo pide la agencia al recoger" },
              )}
            </>
          ) : null}
          <Next disabled={busy}>{nextLabel}</Next>
        </form>
      ),
    }),
    pay: () => {
      // Falta algo del pedido (una talla se agotó): se arregla ahí mismo, sin volver a empezar.
      if (!data?.quote || !methods.length)
        return {
          turn: "Revisa tu pedido",
          pick: (
            <div className="sh-form">
              <p>
                {data?.quote
                  ? "No hay formas de pago para esta entrega. Elige otra o pregúntale a Sofi."
                  : "Cambia lo que está marcado para ver el total y pagar."}
              </p>
              <button
                type="button"
                className="sh-alt"
                disabled={busy}
                onClick={() => {
                  setEditingDelivery(true)
                  goStep("shipping")
                }}
              >
                Cambiar la entrega
              </button>
            </div>
          ),
        }
      const cash = chosen?.kind === "cash" && chosen.collection === "on_delivery"
      const due = data.quote.totalCents - (data.quote.onDeliveryAdvanceCents ?? 0)
      const paying = cash && paysWith.trim() ? centsOf(paysWith, currency) : null
      const confirm = chosen ? (
        <Next form="pago" disabled={busy || !paymentOpen}>
          {busy
            ? "Confirmando tu pedido…"
            : `${chosen.collection === "link" ? "Pedir y pagar" : "Confirmar pedido"} · ${m(data.quote.totalCents)}`}
        </Next>
      ) : null
      return {
        turn: methods.length > 1 ? "¿Cómo quieres pagar?" : "Confirma tu pedido",
        pick: (
          <form
            id="pago"
            className="sh-form"
            noValidate
            onSubmit={(event) => {
              event.preventDefault()
              confirmPayment()
            }}
          >
            <PayChoices
              methods={methods}
              chosen={chosen}
              pickup={pickup}
              totalCents={data.quote.totalCents}
              advanceCents={data.quote.onDeliveryAdvanceCents ?? null}
              currency={currency}
              busy={busy}
              onChoose={(p) => {
                clearProblem()
                setPaysError(null)
                setChanged(false)
                setNotice("")
                setPayId(p.id)
              }}
            >
              {cash ? (
                <div className="vp-field">
                  <label htmlFor="f-cambio">¿Con cuánto vas a pagar? (opcional)</label>
                  <input
                    id="f-cambio"
                    aria-invalid={Boolean(paysError) || undefined}
                    aria-describedby="f-cambio-nota"
                    inputMode="decimal"
                    maxLength={10}
                    placeholder="Ej. 200"
                    value={paysWith}
                    onChange={(e) => {
                      clearProblem()
                      setPaysWith(e.target.value)
                      setPaysError(null)
                    }}
                  />
                  <span id="f-cambio-nota" className="contents">
                    {paysError ? (
                      <span className="mal" role="alert">
                        {paysError}
                      </span>
                    ) : paying !== null && paying > due ? (
                      <small aria-live="polite">Tu vuelto es {m(paying - due)}</small>
                    ) : null}
                  </span>
                </div>
              ) : null}
            </PayChoices>
            {confirm ? <div className="sh-buy">{confirm}</div> : null}
          </form>
        ),
        // En el celular, confirmar queda a la vista, como «Comprar ahora» en el producto.
        bar: confirm,
      }
    },
  }

  const askSofi = (
    <button type="button" className="sh-alt" onClick={() => openSofi()}>
      Pregúntale a Sofi
    </button>
  )
  const now: {
    turn: string
    aside?: ReactNode
    pick?: ReactNode
    lead?: ReactNode
    receiptFirst?: boolean
    bar?: ReactNode
  } = !cart.loaded
    ? {
        turn: "Tu pedido",
        pick: cart.problem ? (
          <div className="sh-form">
            <p className="sh-told warn" role="alert">
              {cart.problem.message}
            </p>
            <button
              type="button"
              className="sh-main"
              onClick={() => {
                clearProblem()
                void refresh()
              }}
            >
              Volver a intentar
            </button>
          </div>
        ) : (
          <p className="sh-plain" role="status">
            Cargando tu pedido…
          </p>
        ),
      }
    : localDone
      ? {
          turn: `¡Gracias${firstName ? `, ${firstName}` : ""}!`,
          pick: (
            <div className="sh-form">
              <p>Tu pedido {localDone.code} quedó registrado.</p>
              {localDone.path ? (
                <>
                  <p role="alert" className="sh-told warn">
                    {notice}
                  </p>
                  <button type="button" className="sh-main" onClick={() => setInvoiceOpen(true)}>
                    Revisar factura
                  </button>
                  <a className="sh-alt" href={localDone.path}>
                    Ver pedido
                  </a>
                </>
              ) : (
                <>
                  <p className="sh-plain">Guarda el número para consultar tu pedido.</p>
                  <a className="sh-main" href="/">
                    Seguir comprando
                  </a>
                  {askSofi}
                </>
              )}
            </div>
          ),
        }
      : !hasItems && finishing
        ? {
            turn: "Abriendo tu pedido…",
            pick: (
              <p className="sh-plain" role="status">
                Un momento.
              </p>
            ),
          }
        : !hasItems
          ? {
              turn: "Tu pedido está vacío",
              pick: (
                <div className="sh-form">
                  <a className="sh-main" href="/">
                    Ver productos
                  </a>
                </div>
              ),
              lead: data?.orders.length ? (
                <section className="sh-order" aria-label="Tus pedidos">
                  <div className="sh-order-top">
                    <h2>Tus pedidos</h2>
                  </div>
                  <div className="sh-receipt">
                    {data.orders.slice(0, 5).map((o) => {
                      const path = orderPath(o.url ?? null)
                      return (
                        <div key={o.id} className="sh-item">
                          <div>
                            <b>Pedido {o.code}</b>
                          </div>
                          <div className="sh-end">
                            <b>{m(o.totalCents)}</b>
                            {path ? (
                              <a className="sh-link" href={path}>
                                Ver pedido
                              </a>
                            ) : null}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </section>
              ) : null,
            }
          : pending
            ? {
                turn: soldOut
                  ? "Ya se vendió"
                  : expired
                    ? "Venció el plazo para pagar"
                    : "Tu pedido está por pagar",
                lead: receipt,
                receiptFirst: true,
                pick: (
                  <div className="sh-form">
                    {soldOut ? (
                      <>
                        <p>Ya no alcanza el stock: {soldOut}. No pagues este pedido.</p>
                        {pending.canAbandon ? (
                          <button
                            type="button"
                            className="sh-main"
                            disabled={busy}
                            onClick={() => void abandonOrder(pending.id)}
                          >
                            {busy ? "Un momento…" : "Anular y elegir otra opción"}
                          </button>
                        ) : null}
                      </>
                    ) : pending.heldUntilText && !expired ? (
                      <>
                        <p>Puedes pagarlo hasta {pending.heldUntilText}</p>
                        <p className="sh-plain">{UNPAID_WORDS}</p>
                      </>
                    ) : null}
                    {pendingPath ? (
                      <button
                        type="button"
                        className={soldOut && pending.canAbandon ? "sh-link" : "sh-main"}
                        disabled={busy}
                        onClick={() => void choosePayment()}
                      >
                        {busy && !soldOut ? "Un momento…" : "Ver pedido"}
                      </button>
                    ) : (
                      <>
                        <p className="sh-plain">Coordina este pedido con la tienda.</p>
                        {askSofi}
                      </>
                    )}
                    {pending.canAbandon && !soldOut ? (
                      <button
                        type="button"
                        className="sh-link"
                        disabled={busy}
                        onClick={() => setCancelOpen(true)}
                      >
                        Anular pedido
                      </button>
                    ) : null}
                  </div>
                ),
              }
            : !canOrder
              ? {
                  turn: "Coordinemos tu pedido",
                  lead: receipt,
                  receiptFirst: true,
                  pick: (
                    <div className="sh-form">
                      <p>
                        {method
                          ? "El pago de esta tienda se coordina por chat."
                          : "La entrega de esta tienda se coordina por chat."}
                      </p>
                      {askSofi}
                    </div>
                  ),
                }
              : {
                  ...steps[stage](),
                  lead: receipt,
                  receiptFirst: stage === "shipping" || stage === "pay",
                }

  return (
    <ShopFrame
      store={store}
      first={now.receiptFirst ? "lead" : "pick"}
      turn={now.turn}
      turnLevel="h1"
      turnRef={heading}
      turnAside={now.aside}
      homeHref="/"
      onWhatsApp={() => startWhatsApp.current(null)}
      say={cart.loaded && !localDone ? told : null}
      pick={now.pick}
      lead={now.lead}
      bar={now.bar}
      sheets={
        <>
          {/* Hoja «Cambiar» producto */}
          {changingLine ? (
            <ChangeItemSheet
              line={changingLine}
              limit={limitFor(data?.lines, changingLine.variantId)}
              otherUnits={Math.max(
                0,
                productQuantity(data?.lines, changingLine.productId) - changingLine.quantity,
              )}
              error={cart.problem?.message}
              onEdit={clearProblem}
              page={changePage}
              currency={currency}
              busy={busy}
              onClose={() => setChangingLine(null)}
              onChat={() => openSofi()}
              onSave={async (toVariantId, nextQty) => {
                const fromVariantId = changingLine.variantId
                const ok = await cart.edit((lines) =>
                  changeVariant(lines, fromVariantId, toVariantId, nextQty),
                )
                if (ok) {
                  setChangingLine(null)
                  setNotice("Cambio guardado.")
                }
              }}
              onRemove={async () => {
                const fromVariantId = changingLine.variantId
                const ok = await cart.edit((lines) => setQuantity(lines, fromVariantId, 0))
                if (ok) {
                  setChangingLine(null)
                  setNotice("Quitamos ese producto.")
                }
              }}
            />
          ) : null}

          {cancelOpen && pending?.canAbandon ? (
            <VpSheet
              title={`¿Anular el pedido ${pending.code}?`}
              onClose={() => setCancelOpen(false)}
            >
              <p>Los productos siguen aquí por si quieres pedirlos otra vez.</p>
              {cart.problem ? (
                <p className="mal" role="alert">
                  {cart.problem.message}
                </p>
              ) : null}
              <button
                type="button"
                className="sh-main"
                disabled={busy}
                onClick={() => setCancelOpen(false)}
              >
                Conservar pedido
              </button>
              <button
                type="button"
                className="sh-link"
                disabled={busy}
                onClick={() => void abandonOrder(pending.id)}
              >
                Anular pedido
              </button>
            </VpSheet>
          ) : null}

          {/* Hoja «Datos para tu factura» */}
          {invoiceOpen ? (
            <InvoiceSheet
              initial={invoiceDraft}
              saving={finishing}
              serverError={localDone?.path ? notice : null}
              onClose={() => setInvoiceOpen(false)}
              onSave={async (draft) => {
                setInvoiceDraft(draft)
                writeInvoiceDraft(link, draft)
                if (localDone?.path) {
                  setFinishing(true)
                  if (await saveInvoiceToOrder(localDone.path, draft))
                    window.location.assign(localDone.path)
                  else setFinishing(false)
                  return
                }
                setInvoiceOpen(false)
              }}
            />
          ) : null}
        </>
      }
    />
  )
}
