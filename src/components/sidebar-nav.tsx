"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BarChart3,
  Coins,
  Globe,
  HandCoins,
  LayoutDashboard,
  Mail,
  Package,
  RefreshCw,
  Repeat,
  Settings,
  StickyNote,
  Store,
  Users,
  Wrench,
} from "lucide-react";
import { cn } from "@/lib/utils";

// UN seul menu (Keven, 2026-12-08). Avant, Tâches, Diffusion et Notes vivaient
// dans le basculeur du haut, à côté d'ITCloud et d'Hébergement : y cliquer
// vidait le menu du bas. Ce sont des pages comme les autres — elles sont
// maintenant ici. Le basculeur ne garde que ITCloud / Hébergement, qui change
// ce que montrent les pages du premier groupe.
//
// Retirés le même jour : Facturation, Rapports, Calendrier, Alertes,
// Recherche, Assistant IA et Administration n'ouvraient qu'une page « ce
// module sera livré en phase… ». Ils reviendront avec leur page.
const GROUPES = [
  [
    { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
    // Tout réuni, les deux divisions et les tâches : ne suit pas le basculeur.
    { href: "/total", label: "Dashboard total", icon: BarChart3 },
    { href: "/clients", label: "Clients", icon: Users },
    { href: "/revendeurs", label: "Revendeurs", icon: Store },
    { href: "/domaines", label: "Domaines", icon: Globe },
    { href: "/produits", label: "Produits", icon: Package },
    { href: "/couts", label: "Coûts", icon: Coins },
    { href: "/services", label: "Services", icon: Wrench },
    { href: "/synchronisation", label: "Synchronisation", icon: RefreshCw },
  ],
  [
    { href: "/taches", label: "Tâches récurrentes", icon: Repeat },
    { href: "/commissions", label: "Malcom", icon: HandCoins },
    { href: "/diffusion", label: "Liste de diffusion", icon: Mail },
    { href: "/notes", label: "Notes", icon: StickyNote },
  ],
  [{ href: "/parametres", label: "Paramètres", icon: Settings }],
];

export function SidebarNav({ division }: { division: string }) {
  const pathname = usePathname();
  const visible = (href: string) => {
    // La synchro ITCloud n'a aucun sens côté Hébergement : ces produits sont
    // maison et ne viennent d'aucun rapport ITCloud.
    if (href === "/synchronisation") return division === "ITCLOUD";
    // Les coûts fixes (un serveur, une licence illimitée) et les domaines
    // sont propres à l'hébergement : côté ITCloud le coût est par licence,
    // sur le produit, et aucun site n'est en jeu.
    if (href === "/couts" || href === "/domaines") return division !== "ITCLOUD";
    return true;
  };

  return (
    <nav className="flex flex-col p-2">
      {GROUPES.map((groupe, g) => (
        <div key={g} className={cn("flex flex-col gap-1", g > 0 && "mt-2 border-t pt-2")}>
          {groupe.filter((i) => visible(i.href)).map(({ href, label, icon: Icon }) => {
            const active = pathname === href || pathname.startsWith(`${href}/`);
            return (
              <Link
                key={href}
                href={href}
                className={cn(
                  "flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                  active
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                <Icon className="h-4 w-4 shrink-0" />
                {label}
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}
