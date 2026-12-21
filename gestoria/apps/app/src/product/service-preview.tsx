import { Button } from "@shared/ui"
import { Eye } from "lucide-react"
import { type ReactNode, useState } from "react"
import { BrowserFrame, PhoneFrame } from "../storefront/frames"
import { PreviewShell } from "./preview"

/**
 * «Vista previa» de un servicio: lo que ve la clienta en la vitrina, con lo que hay escrito ahora.
 * El cajón es el mismo de la ficha del producto (`PreviewShell`: Celular o Web); la tarjeta «Así lo
 * ve tu clienta» deja ver lo mismo sin abrir nada. Se usa en «Nuevo servicio» (con el borrador) y
 * en la ficha del servicio (con lo guardado).
 */

export interface ServiceLook {
  name: string
  /** «S/ 45.00», o vacío si todavía no hay precio. */
  price: string
  /** «60 min», o vacío si todavía no hay duración. */
  duration: string
  description: string
  /** La primera foto, ya dibujada (una copia local o la guardada); nada: «Sin fotos todavía». */
  photo: ReactNode | null
  storeName: string
}

function ServiceStorefront({ look, wide }: { look: ServiceLook; wide?: boolean }) {
  const facts = [look.duration, look.price].filter(Boolean).join(" · ")
  return (
    <div className="flex h-full flex-col overflow-y-auto bg-background text-foreground">
      <p className="border-b px-4 py-3 text-sm font-semibold">{look.storeName}</p>
      <div className={wide ? "grid gap-6 p-6 md:grid-cols-2" : "flex flex-col gap-3 p-4"}>
        <div className="aspect-square w-full overflow-hidden rounded-xl bg-muted">
          {look.photo ?? (
            <div className="grid size-full place-items-center text-sm text-muted-foreground">
              Sin fotos todavía
            </div>
          )}
        </div>
        <div className="flex flex-col gap-3">
          <h3 className="text-xl font-semibold">{look.name.trim() || "Sin nombre todavía"}</h3>
          <p className="text-sm font-medium tabular-nums">{facts || "Sin precio todavía"}</p>
          {look.description.trim() ? (
            <p className="whitespace-pre-line text-sm text-muted-foreground">
              {look.description.trim()}
            </p>
          ) : null}
          <span className="mt-2 inline-flex h-11 items-center justify-center rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground">
            Elige una hora
          </span>
        </div>
      </div>
    </div>
  )
}

/** El cajón «Vista previa» del servicio, con el mismo cascarón que el del producto. */
export function ServicePreviewDrawer({
  look,
  note,
  onClose,
}: {
  look: ServiceLook
  note: string
  onClose: () => void
}) {
  return (
    <PreviewShell description={note} onClose={onClose}>
      {(mode) =>
        mode === "celular" ? (
          <div className="h-[min(720px,calc(100dvh-14rem))] py-2">
            <PhoneFrame height={800}>
              <ServiceStorefront look={look} />
            </PhoneFrame>
          </div>
        ) : (
          <div className="py-2">
            <BrowserFrame url={look.storeName}>
              <ServiceStorefront look={look} wide />
            </BrowserFrame>
          </div>
        )
      }
    </PreviewShell>
  )
}

/** «Así lo ve tu clienta»: el servicio en un celular, y «Vista previa» para verlo más grande. */
export function ServicePreviewCard({ look, note }: { look: ServiceLook; note: string }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <div className="flex flex-col gap-3">
        <div className="h-[26rem]">
          <PhoneFrame height={560} className="h-full">
            <ServiceStorefront look={look} />
          </PhoneFrame>
        </div>
        <Button
          type="button"
          variant="outline"
          className="self-start max-sm:min-h-11"
          onClick={() => setOpen(true)}
        >
          <Eye aria-hidden />
          Vista previa
        </Button>
      </div>
      {open ? (
        <ServicePreviewDrawer look={look} note={note} onClose={() => setOpen(false)} />
      ) : null}
    </>
  )
}
