// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, expect, it } from "vitest"
import {
  PromptInput,
  PromptInputBody,
  PromptInputButton,
  PromptInputTextarea,
  usePromptInputAttachments,
} from "./prompt-input"

/** La caja de escribir que comparten las Bandejas: pegar no pierde nada y sus botones no se anidan. */
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let host: HTMLDivElement
let root: Root
let count = 0

function Count() {
  count = usePromptInputAttachments().files.length
  return null
}

beforeEach(() => {
  // jsdom no trae `createObjectURL`, y el adjunto lo usa para su vista previa.
  URL.createObjectURL ??= () => "blob:prueba"
  URL.revokeObjectURL ??= () => {}
  count = 0
  host = document.createElement("div")
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

function paste(target: HTMLTextAreaElement, types: string[], files: File[]) {
  const event = new Event("paste", { bubbles: true, cancelable: true }) as Event & {
    clipboardData: unknown
  }
  event.clipboardData = {
    types,
    items: files.map((f) => ({ kind: "file", getAsFile: () => f })),
    files,
  }
  act(() => {
    target.dispatchEvent(event)
  })
  return event
}

async function show(onPaste?: (e: React.ClipboardEvent<HTMLTextAreaElement>) => void) {
  await act(async () =>
    root.render(
      <PromptInput onSubmit={() => {}}>
        <PromptInputBody>
          <PromptInputTextarea onPaste={onPaste} />
          <Count />
        </PromptInputBody>
        <PromptInputButton tooltip="Adjuntar" aria-label="Adjuntar">
          +
        </PromptInputButton>
      </PromptInput>,
    ),
  )
  return host.querySelector("textarea")!
}

const shot = new File(["x"], "captura.png", { type: "image/png" })

it("una captura sola se adjunta", async () => {
  const box = await show()
  const event = paste(box, ["Files"], [shot])
  expect(event.defaultPrevented).toBe(true)
  expect(count).toBe(1)
})

it("si lo pegado trae texto, se pega el texto y no se cambia por su imagen", async () => {
  const box = await show()
  const event = paste(box, ["text/plain", "text/html", "Files"], [shot])
  expect(event.defaultPrevented).toBe(false)
  expect(count).toBe(0)
})

it("el onPaste de quien usa la caja va primero y, si lo resolvió, la caja no lo toca", async () => {
  const box = await show((e) => e.preventDefault())
  paste(box, ["Files"], [shot])
  expect(count).toBe(0)
})

it("el botón con ayuda es un solo botón, no uno dentro de otro", async () => {
  await show()
  const button = host.querySelector('[aria-label="Adjuntar"]')!
  expect(button.tagName).toBe("BUTTON")
  expect(button.querySelector("button")).toBeNull()
  expect(button.closest("button")).toBe(button)
  expect(host.querySelectorAll("button button")).toHaveLength(0)
})
