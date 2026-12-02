"use client";

import { useState, useMemo, useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  Package,
  ListChecks,
  ClipboardList,
  BookOpen,
  ShoppingCart,
  MonitorCheck,
  Users,
  BarChart3,
  Settings,
  ArrowLeft,
  Tag,
  Gift,
  Sparkles,
  GraduationCap,
  Share2,
  CreditCard,
  QrCode,
  BotMessageSquare,
  ImageIcon,
  Briefcase,
  Inbox,
  Boxes,
  Building2,
  Map as MapIcon,
  Wrench,
  Zap,
  Search,
  Brain,
  Palette,
  Coffee,
  Trash2,
  ChevronDown,
  ChevronRight,
  Mail,
  Bell,
  Download,
  RefreshCw,
  CheckCircle2,
  Star,
  History,
  Menu,
  X,
  Upload,
  TrendingUp,
  Handshake,
  Lock,
} from "lucide-react";
import { cn } from "@/lib/utils";

interface AdminNavLink {
  href: string;
  label: string;
  icon: typeof LayoutDashboard;
  badge?: string;
}

interface AdminNavGroup {
  id: string;
  label: string;
  links: AdminNavLink[];
}

const ADMIN_NAV_GROUPS: AdminNavGroup[] = [
  {
    id: "command",
    label: "Command & Intelligence",
    links: [
      { href: "/admin/command-center", label: "Command Center", icon: Zap },
      { href: "/admin/kaizen", label: "Kaizen & C2 Brain", icon: Sparkles },
      { href: "/admin", label: "Dashboard", icon: LayoutDashboard },
      { href: "/admin/inbox", label: "Inbox", icon: Inbox },
      { href: "/admin/analytics", label: "Analytics", icon: BarChart3 },
      { href: "/admin/insights", label: "Growth Insights", icon: TrendingUp },
      { href: "/admin/strategist", label: "AI Strategist", icon: Brain },
    ],
  },
  {
    id: "operations",
    label: "Café & Kitchen Ops",
    links: [
      { href: "/admin/kds", label: "KDS", icon: MonitorCheck },
      { href: "/admin/orders", label: "Orders", icon: ShoppingCart },
      { href: "/admin/orders/history", label: "Order History", icon: History },
      { href: "/admin/checklists", label: "Checklists", icon: ClipboardList },
      { href: "/admin/recipes", label: "Recipes", icon: Coffee },
      { href: "/admin/how-to", label: "How-To Guides", icon: Wrench },
      { href: "/admin/ingredients", label: "Ingredients & Pars", icon: Boxes },
      { href: "/admin/inventory", label: "Inventory", icon: Package },
      { href: "/admin/waste", label: "Waste Report", icon: Trash2 },
      { href: "/admin/qr-tables", label: "QR Tables", icon: QrCode },
    ],
  },
  {
    id: "commerce",
    label: "Commerce & Merch",
    links: [
      { href: "/admin/designs/studio", label: "Design Studio", icon: Palette, badge: "Private" },
      { href: "/admin/designs", label: "Curated Designs", icon: Sparkles },
      { href: "/admin/pricing", label: "Pricing Rules", icon: Tag },
      { href: "/admin/products", label: "Products", icon: Package },
      { href: "/admin/catalog", label: "POS Catalog", icon: ListChecks },
      { href: "/admin/specials", label: "Monthly Specials", icon: Star },
      { href: "/admin/promo-codes", label: "Promo Codes", icon: Tag },
      { href: "/admin/gift-cards", label: "Gift Cards", icon: Gift },
      { href: "/admin/subscriptions", label: "Subscriptions", icon: RefreshCw },
      { href: "/admin/b2b", label: "B2B / Wholesale", icon: Building2 },
      { href: "/admin/customers", label: "Customers", icon: Users },
      { href: "/admin/affiliates", label: "Affiliates", icon: Handshake },
    ],
  },
  {
    id: "marketing",
    label: "Marketing & Growth",
    links: [
      { href: "/admin/marketing", label: "Marketing Hub", icon: Share2 },
      { href: "/admin/marketing/approvals", label: "Approvals Queue", icon: CheckCircle2 },
      { href: "/admin/marketing/social", label: "Social Scheduler", icon: Share2 },
      { href: "/admin/marketing/content-drop", label: "Content Drop", icon: Upload },
      { href: "/admin/marketing/media-drop", label: "Media Drop", icon: ImageIcon },
      { href: "/admin/newsletters", label: "Newsletters", icon: Mail },
      { href: "/admin/marketing/chat", label: "Marketing AI Chat", icon: BotMessageSquare },
      { href: "/admin/marketing/images", label: "Image Studio", icon: ImageIcon },
      { href: "/admin/marketing/validator", label: "X Validator", icon: Zap },
      { href: "/admin/marketing/dashboard", label: "Marketing Pulse", icon: BarChart3 },
    ],
  },
  {
    id: "team",
    label: "Team & Academy",
    links: [
      { href: "/admin/team", label: "Team & Access", icon: Users },
      { href: "/admin/team-ops", label: "Team Ops", icon: BookOpen },
      { href: "/admin/chat", label: "Team Chat", icon: BotMessageSquare },
      { href: "/admin/media", label: "Team Media", icon: ImageIcon },
      { href: "/admin/careers", label: "Careers & Hiring", icon: Briefcase },
      { href: "/admin/training", label: "Training Academy", icon: GraduationCap },
    ],
  },
  {
    id: "system",
    label: "System & Data",
    links: [
      { href: "/admin/square", label: "Square POS", icon: CreditCard },
      { href: "/admin/image-sync", label: "Image Sync", icon: ImageIcon },
      { href: "/admin/notifications", label: "Notifications", icon: Bell },
      { href: "/admin/data-export", label: "Data Export", icon: Download },
      { href: "/admin/sitemap", label: "Site Map", icon: MapIcon },
      { href: "/admin/settings", label: "Settings", icon: Settings },
    ],
  },
];

const MOBILE_PINNED: AdminNavLink[] = [
  { href: "/admin/command-center", label: "Command", icon: Zap },
  { href: "/admin/orders", label: "Orders", icon: ShoppingCart },
  { href: "/admin/kds", label: "KDS", icon: MonitorCheck },
  { href: "/admin/designs/studio", label: "Studio", icon: Palette },
];

function isLinkActive(pathname: string, href: string): boolean {
  if (href === "/admin") return pathname === "/admin";
  if (href === "/admin/orders") return pathname === "/admin/orders";
  if (href === "/admin/designs") return pathname === "/admin/designs";
  if (href === "/admin/marketing") return pathname === "/admin/marketing";
  return pathname === href || pathname.startsWith(`${href}/`);
}

export default function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const [navQuery, setNavQuery] = useState("");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Determine which group owns the active pathname so it's always expanded
  const activeGroupId = useMemo(() => {
    for (const group of ADMIN_NAV_GROUPS) {
      if (group.links.some((l) => isLinkActive(pathname, l.href))) {
        return group.id;
      }
    }
    return "command";
  }, [pathname]);

  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    command: true,
    operations: true,
    commerce: true,
    marketing: false,
    team: false,
    system: false,
  });

  useEffect(() => {
    setOpenGroups((prev) => ({ ...prev, [activeGroupId]: true }));
    setMobileMenuOpen(false);
  }, [activeGroupId, pathname]);

  const toggleGroup = (id: string) => {
    setOpenGroups((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const filteredGroups = useMemo(() => {
    const q = navQuery.trim().toLowerCase();
    if (!q) return ADMIN_NAV_GROUPS;
    return ADMIN_NAV_GROUPS.map((group) => ({
      ...group,
      links: group.links.filter(
        (l) =>
          l.label.toLowerCase().includes(q) ||
          l.href.toLowerCase().includes(q) ||
          group.label.toLowerCase().includes(q)
      ),
    })).filter((g) => g.links.length > 0);
  }, [navQuery]);

  const isSearching = navQuery.trim().length > 0;

  return (
    <div className="min-h-screen bg-surface">
      {/* Admin Header */}
      <header className="sticky top-0 z-40 border-b border-latte bg-surface text-sand shadow-[0_4px_30px_rgba(0,0,0,0.1)]">
        <div className="flex items-center justify-between px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3 sm:gap-4">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden rounded-lg p-2 text-sand hover:bg-white/10 min-h-[44px] min-w-[44px] flex items-center justify-center"
              aria-label="Open admin navigation"
            >
              <Menu className="h-5 w-5" />
            </button>
            <Link href="/admin/command-center" className="font-heading text-xl font-bold tracking-tight text-white drop-shadow-sm">
              Kynda Admin
            </Link>
            <div className="hidden sm:block h-5 w-px bg-latte" />
            <span className="hidden sm:inline text-xs font-medium tracking-[0.08em] font-body text-mocha uppercase">
              Operating System
            </span>
          </div>
          <div className="flex items-center gap-3">
            <Link
              href="/staff/copilot"
              className="hidden md:inline-flex items-center gap-1.5 rounded-lg border border-latte/30 bg-white/5 px-3 py-1.5 text-xs font-medium text-sand hover:bg-white/10 transition-colors"
            >
              <Sparkles className="h-3.5 w-3.5 text-forest-300" />
              Staff Co-Pilot
            </Link>
            <Link
              href="/"
              className="flex items-center gap-1.5 rounded-lg text-sm text-sand hover:text-white transition-colors"
            >
              <ArrowLeft className="h-4 w-4" />
              <span className="hidden sm:inline">Back to Live Site</span>
            </Link>
          </div>
        </div>
      </header>

      <div className="flex">
        {/* Desktop Sidebar */}
        <aside className="hidden lg:block w-68 shrink-0 sticky top-[61px] h-[calc(100vh-61px)] border-r border-latte/40 bg-surface text-sand overflow-y-auto">
          <div className="p-3.5 pb-2 sticky top-0 z-10 bg-surface/95 backdrop-blur-sm">
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-mocha/60" />
              <input
                type="text"
                value={navQuery}
                onChange={(e) => setNavQuery(e.target.value)}
                placeholder="Jump to any page…"
                aria-label="Filter admin pages"
                className="w-full rounded-lg border border-latte/30 bg-white/5 py-2 pl-8 pr-7 text-xs text-sand placeholder:text-mocha/50 focus:border-forest-300/60 focus:outline-none"
              />
              {navQuery && (
                <button
                  type="button"
                  onClick={() => setNavQuery("")}
                  aria-label="Clear filter"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-mocha/60 hover:text-sand"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          <nav className="px-3 pb-6 space-y-3" aria-label="Admin navigation">
            {filteredGroups.length === 0 && (
              <p className="px-3 py-4 text-xs text-mocha/60">
                No pages match &ldquo;{navQuery}&rdquo;
              </p>
            )}
            {filteredGroups.map((group) => {
              const expanded = isSearching || !!openGroups[group.id];
              return (
                <div key={group.id}>
                  <button
                    type="button"
                    onClick={() => toggleGroup(group.id)}
                    className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-mocha/80 hover:text-sand transition-colors"
                    aria-expanded={expanded}
                  >
                    <span>{group.label}</span>
                    {expanded ? (
                      <ChevronDown className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5" />
                    )}
                  </button>

                  {expanded && (
                    <div className="mt-1 space-y-0.5">
                      {group.links.map((link) => {
                        const isActive = isLinkActive(pathname, link.href);
                        return (
                          <Link
                            key={link.href}
                            href={link.href}
                            className={cn(
                              "flex items-center justify-between gap-2 rounded-[8px] px-2.5 py-2 text-sm font-medium transition-colors border",
                              isActive
                                ? "bg-forest-300/15 border-forest-300/35 text-forest-300"
                                : "border-transparent text-mocha hover:bg-white/5 hover:text-white"
                            )}
                            aria-current={isActive ? "page" : undefined}
                          >
                            <span className="flex items-center gap-2.5 truncate">
                              <link.icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                              <span className="truncate">{link.label}</span>
                            </span>
                            {link.badge && (
                              <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                                <Lock className="h-2.5 w-2.5" />
                                {link.badge}
                              </span>
                            )}
                          </Link>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </nav>
        </aside>

        {/* Mobile Slide-Over All-Pages Drawer */}
        {mobileMenuOpen && (
          <div className="lg:hidden fixed inset-0 z-50 flex">
            <div
              className="fixed inset-0 bg-black/60 backdrop-blur-xs"
              onClick={() => setMobileMenuOpen(false)}
              aria-hidden="true"
            />
            <div className="relative z-10 flex w-80 max-w-[85vw] flex-col bg-surface text-sand shadow-2xl">
              <div className="flex items-center justify-between border-b border-latte/30 px-4 py-3.5">
                <span className="font-heading text-lg font-bold text-white">All Admin Pages</span>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  aria-label="Close admin menu"
                  className="rounded-lg p-2 text-sand hover:bg-white/10 min-h-[44px] min-w-[44px] flex items-center justify-center"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <div className="p-3 border-b border-latte/20">
                <div className="relative">
                  <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-mocha/60" />
                  <input
                    type="text"
                    value={navQuery}
                    onChange={(e) => setNavQuery(e.target.value)}
                    placeholder="Filter pages…"
                    className="w-full rounded-lg border border-latte/30 bg-white/5 py-2 pl-8 pr-3 text-sm text-sand placeholder:text-mocha/50 focus:border-forest-300/60 focus:outline-none"
                  />
                </div>
              </div>
              <div className="flex-1 overflow-y-auto px-3 py-3 space-y-4">
                {filteredGroups.map((group) => (
                  <div key={group.id}>
                    <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-mocha/80">
                      {group.label}
                    </p>
                    <div className="space-y-0.5">
                      {group.links.map((link) => {
                        const isActive = isLinkActive(pathname, link.href);
                        return (
                          <Link
                            key={link.href}
                            href={link.href}
                            onClick={() => setMobileMenuOpen(false)}
                            className={cn(
                              "flex items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-sm font-medium min-h-[44px]",
                              isActive
                                ? "bg-forest-300/15 text-forest-300"
                                : "text-mocha hover:bg-white/5 hover:text-white"
                            )}
                          >
                            <span className="flex items-center gap-2.5">
                              <link.icon className="h-4 w-4 shrink-0" />
                              {link.label}
                            </span>
                            {link.badge && (
                              <span className="rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                                {link.badge}
                              </span>
                            )}
                          </Link>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Mobile Bottom Bar — 4 pinned core tabs + More drawer trigger */}
        <nav
          className="lg:hidden fixed bottom-0 left-0 right-0 z-40 border-t border-latte/40 bg-surface"
          style={{ paddingBottom: "max(env(safe-area-inset-bottom), 8px)" }}
          aria-label="Admin mobile navigation"
        >
          <div className="grid grid-cols-5 items-center px-1 pt-1.5">
            {MOBILE_PINNED.map((link) => {
              const isActive = isLinkActive(pathname, link.href);
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  className={cn(
                    "flex flex-col items-center justify-center gap-0.5 rounded-lg py-1.5 min-h-[44px] transition-colors",
                    isActive ? "text-forest-300" : "text-mocha"
                  )}
                  aria-current={isActive ? "page" : undefined}
                >
                  <link.icon
                    className={cn("h-5 w-5", isActive && "text-forest-300")}
                    strokeWidth={isActive ? 2.4 : 1.6}
                  />
                  <span className="text-[10px] font-medium leading-none tracking-wide uppercase">
                    {link.label}
                  </span>
                </Link>
              );
            })}
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="flex flex-col items-center justify-center gap-0.5 rounded-lg py-1.5 min-h-[44px] text-mocha hover:text-white transition-colors"
            >
              <Menu className="h-5 w-5" strokeWidth={1.6} />
              <span className="text-[10px] font-medium leading-none tracking-wide uppercase">
                More
              </span>
            </button>
          </div>
        </nav>

        {/* Main Content */}
        <main className="flex-1 min-w-0 p-4 sm:p-6 lg:p-8 pb-24 lg:pb-8">
          {children}
        </main>
      </div>
    </div>
  );
}
