import { createFileRoute } from "@tanstack/react-router"
import { AdsPage } from "../../../../../ads"

// Anuncios (Meta Ads): cada promoción con dónde se publicó, su anuncio, lo que gastó y lo que vendió.
export const Route = createFileRoute("/_signed-in/s/$id/ads/")({ component: AdsPage })
