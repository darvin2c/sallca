import { createFileRoute } from "@tanstack/react-router"
import { AdPage } from "../../../../../ads"

export const Route = createFileRoute("/_signed-in/s/$id/ads/$promotionId")({ component: AdPage })
