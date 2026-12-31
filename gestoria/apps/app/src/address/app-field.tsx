import { Input } from "@shared/ui"
import type { ComponentProps, ReactNode } from "react"
import { api } from "../lib/api"
import { type Address, type AddressApi, AddressCombo, type AddressLook } from "./field"

/** La dirección en la app (ADR 0266): su servidor y sus clases. */

export const storePlaces = (storeId: string): AddressApi => {
  const to =
    (path: "search" | "at") =>
    <T,>(body: unknown) =>
      api<T>(`/api/stores/${storeId}/places/${path}`, { method: "POST", body })
  return { search: (text) => to("search")({ text }), at: (input) => to("at")(input) }
}

const LOOK: AddressLook = {
  list: "absolute top-[calc(100%+6px)] left-0 z-50 max-h-80 w-full overflow-y-auto rounded-3xl bg-popover p-1.5 text-popover-foreground shadow-lg ring-1 ring-foreground/5",
  option:
    "flex min-h-11 w-full items-center gap-2 rounded-2xl px-3 py-2 text-left text-sm font-normal",
  on: "bg-accent text-accent-foreground",
  words: "flex min-w-0 flex-1 flex-col [overflow-wrap:anywhere]",
  detail: "text-xs text-muted-foreground",
  foot: "px-3 pt-1 pb-1.5 text-xs font-normal text-muted-foreground",
}

/** El campo con su lista debajo. */
export function AddressInput({
  address,
  value,
  ...input
}: { address: Address; value: string } & Omit<
  ComponentProps<typeof Input>,
  "value" | "onChange" | "onKeyDown" | "onFocus" | "onBlur" | "ref"
>): ReactNode {
  return (
    <div className="relative min-w-0 flex-1">
      <AddressCombo
        address={address}
        value={value}
        look={LOOK}
        field={(props) => <Input {...input} {...props} />}
      />
    </div>
  )
}

/** Lo que se dice del punto. */
export const AddressWords = ({ address, away }: { address: Address; away?: string | null }) =>
  away ? (
    <strong className="text-amber-800 dark:text-amber-400">{away}</strong>
  ) : (
    address.words().map((word) => (
      <span
        key={word.text}
        className={word.warn ? "text-amber-800 dark:text-amber-400" : undefined}
      >
        {word.strong ? <strong>{word.text}</strong> : word.text}{" "}
      </span>
    ))
  )
