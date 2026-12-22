import { useIsMobile, useSidebar } from "@shared/ui"
import {
  AppShell,
  isNavItemActive,
  type AppShellNavEntry,
  type AppShellNavItem,
  PagePending,
  type ShellLinkComponent,
  SideDockProvider,
  SideDockSlot,
} from "@shared/ui-patterns"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute, getRouteApi, Link, redirect, Outlet, useMatches, useRouter, useRouterState } from "@tanstack/react-router"
import {
  ArrowLeft,
  BookOpen,
  Bot,
  Building2,
  CalendarDays,
  ChartColumn,
  CircleHelp,
  Coins,
  CreditCard,
  House,
  Inbox,
  Menu,
  ShieldCheck,
  TrendingUp,
  UserRound,
} from "lucide-react"
import type { ComponentType, ReactNode } from "react"
import { z } from "zod"
import { AdminBrand, AdminMark } from "../components/admin-brand"
import { useInboxCount } from "../components/arm/inbox-api"
import { api } from "../lib/api"
import { authClient } from "../lib/auth-client"
import { DraftGuard } from "../lib/draft-guard"
import { panelUrl } from "../lib/host"
import { isPartnerPath, rememberSeenSession, requireAdminSession, type SeenSession, useSeenSession } from "../lib/session"

export const Route = createFileRoute("/_app")({
  // Sin SSR: si el código hace falta lo decide la API con la cookie del equipo
  // y el país de quien mira (ADR 0090), y eso solo lo tiene su navegador.
  ssr: false,
  beforeLoad: async ({ location }) => {
    const adminSession = await requireAdminSession()
    // Un partner solo abre lo suyo (`isPartnerPath`); la API además le cierra el resto.
    if (adminSession.actor.role === "partner" && !isPartnerPath(location.pathname)) throw redirect({ to: "/earnings" })
    return { adminSession }
  },
  pendingComponent: AdminPending,
  component: AdminLayout,
})

const RouterLink: ShellLinkComponent = ({ to, search, ...props }) => (
  <Link to={to} search={search} {...props} />
)
const appRoute = getRouteApi("/_app")

/**
 * Al recargar, mientras la API confirma la sesión: el marco y el esqueleto de la
 * pantalla de la dirección, si esta pestaña ya sabe quién trabaja en ella. Sin saberlo
 * (al hidratar, o en una pestaña nueva) la espera general: el esqueleto de una pantalla
 * depende del rol. Sin números en el menú: esos se piden con la sesión confirmada.
 */
function AdminPending() {
  const router = useRouter()
  const leaf = useMatches({ select: (matches) => matches.at(-1)?.routeId })
  const own = leaf ? (router.routesById as unknown as Record<string, { options: { pendingComponent?: unknown } }>)[leaf]?.options.pendingComponent : undefined
  const Screen = (own ?? PagePending) as ComponentType
  const seen = useSeenSession()
  return seen ? (
    <AdminFrame session={seen}>
      <Screen />
    </AdminFrame>
  ) : (
    <PagePending />
  )
}

function AdminLayout() {
  const { adminSession } = appRoute.useRouteContext()
  // Un partner no usa estos números: la API no se los da, así que ni se piden.
  const staff = adminSession.actor.role !== "partner"
  // Hojas sin responder: el número rojo del menú (decisión 6 del lienzo).
  const complaints = useQuery({
    queryKey: ["admin", "complaints-summary"],
    queryFn: async () =>
      z
        .object({ pending: z.number() })
        .parse(await api<unknown>("/api/admin/consumer-complaints/summary")),
    staleTime: 60_000,
    enabled: staff,
  })
  // El número de «Soporte»: el mismo de «Casos de soporte por atender» en Hoy (lo cuenta el
  // servidor con la misma regla).
  const queues = useQuery({
    queryKey: ["admin", "overview", "nav"],
    queryFn: async () => api<{ items: { key: string; count: number }[] }>("/api/admin/overview"),
    select: (data) => ({
      support: data.items.find((item) => item.key === "support-open")?.count ?? 0,
    }),
    staleTime: 60_000,
    enabled: staff,
  })
  // Lo que te toca responder en la Bandeja (solo Administración: Soporte no la tiene). Kairós no
  // lleva número: lo que espera un sí ya cuenta en Hoy.
  const inbox = useInboxCount({ enabled: adminSession.actor.role === "admin" })
  return (
    <AdminFrame
      session={{ role: adminSession.actor.role, user: adminSession.user }}
      inbox={inbox.data?.teToca}
      support={queues.data?.support}
      complaints={complaints.data?.pending}
    >
      <Outlet />
    </AdminFrame>
  )
}

/** El menú empieza angosto, con el nombre de cada entrada, y queda como lo dejó la persona. */
const sidebarLeftOpen = () =>
  typeof document !== "undefined" && /(?:^|;\s*)sidebar_state=true(?:;|$)/.test(document.cookie)

function AdminFrame({
  session,
  inbox,
  support,
  complaints,
  children,
}: {
  session: SeenSession
  inbox?: number
  support?: number
  complaints?: number
  children: ReactNode
}) {
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const queryClient = useQueryClient()
  // En el menú angosto cabe una palabra; en el celular, el nombre entero.
  const full = useIsMobile()
  const partner = session.role === "partner"
  const admin = session.role === "admin"
  const hoy: AppShellNavItem = { label: "Hoy", to: "/", icon: House }
  const agenda: AppShellNavItem = { label: "Agenda", to: "/agenda", icon: CalendarDays }
  // La Bandeja (ADR 0196): lo que nos escriben desde fuera de la app; solo Administración.
  const bandeja: AppShellNavItem = { label: "Bandeja", to: "/inbox", icon: Inbox, badge: inbox || undefined, badgeLabel: "te toca responder" }
  const clientes: AppShellNavItem = { label: "Clientes", to: "/clients", icon: Building2 }
  const soporte: AppShellNavItem = { label: "Soporte", to: "/support", icon: CircleHelp, badge: support || undefined, badgeLabel: "te toca responder" }
  // Los cuatro grupos (ADR 0264). El tablero de ventas es una vista de Clientes; las demos, de
  // Agenda; y los usuarios, de Soporte.
  const items: AppShellNavEntry[] = partner
    ? [{ label: full ? "Mis ganancias" : "Ganancias", to: "/earnings", icon: TrendingUp }, agenda, clientes, soporte]
    : [
        { label: "Día a día", children: [hoy, agenda, ...(admin ? [bandeja] : [])] },
        { label: "Ventas", children: [clientes, { label: "Kairós", to: "/kairos", icon: Bot }] },
        {
          label: "Atención",
          children: [
            soporte,
            {
              label: full ? "Libro de Reclamaciones" : "Reclamos",
              to: "/complaints",
              icon: BookOpen,
              badge: complaints || undefined,
              badgeLabel: "sin responder",
            },
          ],
        },
        {
          label: "Negocio",
          children: [
            ...(admin
              ? [
                  { label: full ? "Cobros y planes" : "Cobros", to: "/billing", icon: CreditCard },
                  { label: "Comisiones", to: "/commissions", icon: Coins },
                  { label: "Reportes", to: "/reports", icon: ChartColumn },
                ]
              : []),
            // Soporte también: ahí marca su horario para presentaciones, su sala y sus ausencias.
            { label: "Equipo", to: "/team", icon: ShieldCheck },
          ],
        },
      ]
  const shortcuts = partner ? (items as AppShellNavItem[]) : [hoy, agenda, admin ? bandeja : soporte, clientes]
  return (
    <AppShell
      iconLabels
      defaultSidebarOpen={sidebarLeftOpen()}
      items={items}
      LinkComponent={RouterLink}
      pathname={pathname}
      user={{
        name: session.user.name,
        email: session.user.email,
        avatarUrl: session.user.image ?? undefined,
      }}
      userMenuItems={[
        // Otra app (el panel): un enlace normal y no del router.
        { label: "Mis organizaciones", icon: ArrowLeft, href: panelUrl() },
        { label: "Mi cuenta", icon: UserRound, href: panelUrl("/profile") },
        { label: "Seguridad de acceso", icon: ShieldCheck, to: "/security" },
      ]}
      brand={<AdminBrand />}
      brandIcon={<AdminMark />}
      onSignOut={async () => {
        await authClient.signOut()
        rememberSeenSession(null)
        queryClient.clear()
        window.location.assign(panelUrl("/login"))
      }}
    >
      <SideDockProvider draftGuard={DraftGuard}>
        <div className="flex min-w-0 flex-1">
          <div className="flex min-w-0 flex-1 flex-col">{children}</div>
          <SideDockSlot />
        </div>
        <BottomNav items={shortcuts} pathname={pathname} more={!partner} />
      </SideDockProvider>
    </AppShell>
  )
}

/** Lo que se abre desde una lista (una ficha, una cuenta) ocupa toda la pantalla del celular. */
const isInside = (pathname: string) => pathname.split("/").filter(Boolean).length > 1 || pathname === "/security"

/** En el celular, abajo: lo de todos los días a un toque; «Más» abre el menú entero. */
function BottomNav({ items, pathname, more }: { items: AppShellNavItem[]; pathname: string; more: boolean }) {
  const { toggleSidebar, openMobile } = useSidebar()
  return (
    <nav aria-label="Atajos" className="bottom-nav" data-inside={isInside(pathname) ? "" : undefined}>
      {items.map((item) => (
        <Link key={item.to} to={item.to} aria-current={isNavItemActive(pathname, item.to) ? "page" : undefined}>
          <span>
            <item.icon aria-hidden />
            {item.badge ? (
              <i>
                {item.badge}
                <span className="sr-only"> {item.badgeLabel}</span>
              </i>
            ) : null}
          </span>
          {item.label === "Mis ganancias" ? "Ganancias" : item.label}
        </Link>
      ))}
      {more ? (
        <button type="button" data-more aria-expanded={openMobile} onClick={toggleSidebar}>
          <span>
            <Menu aria-hidden />
          </span>
          Más
        </button>
      ) : null}
    </nav>
  )
}
