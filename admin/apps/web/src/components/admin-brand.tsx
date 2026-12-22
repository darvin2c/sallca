/** La marca de la administración (ADR 0091): la «A» grafito con «Administración». */
/** La «A» grafito de la administración, la misma de la pestaña. */
export function AdminMark() {
  return (
    <span
      aria-hidden
      className="flex size-8 shrink-0 items-center justify-center rounded-[9px] bg-primary text-base font-extrabold text-primary-foreground"
    >
      A
    </span>
  )
}

/** «A» + «Administración». */
export function AdminBrand() {
  return (
    <span className="flex items-center gap-2.5">
      <AdminMark />
      <span className="font-heading text-lg font-extrabold tracking-tight">Administración</span>
    </span>
  )
}
