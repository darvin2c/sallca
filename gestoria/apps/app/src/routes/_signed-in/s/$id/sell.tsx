import { createFileRoute } from "@tanstack/react-router"
import { SellPage } from "../../../../sell"

export const Route = createFileRoute("/_signed-in/s/$id/sell")({ component: SellPage })
