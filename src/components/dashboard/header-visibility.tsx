"use client";

import { AdminNavbar } from "@/components/dashboard/admin-navbar";
import type { AdminNavigationLink } from "@/lib/admin-directory";
import Link from "next/link";
import { useSyncExternalStore } from "react";
import { Bot, PanelTopClose, PanelTopOpen } from "lucide-react";
import { usePathname } from "next/navigation";
import { MainNav } from "@/components/dashboard/main-nav";
import { ProfileMenu } from "@/components/dashboard/profile-menu";
import welcomeStyles from "@/app/welcome.module.css";
import { ToolSwitcher } from "@/components/dashboard/tool-switcher";

const faqNavPreference = "faq-admin-links-collapsed";
let sessionFallback = false;
function readCollapsed() {
  try {
    return sessionStorage.getItem(faqNavPreference) === "true";
  } catch {
    return sessionFallback;
  }
}
function subscribePreference(onChange: () => void) {
  window.addEventListener(faqNavPreference, onChange);
  return () => window.removeEventListener(faqNavPreference, onChange);
}
const expandedByDefault = () => false;

export function HeaderVisibility({ userName, userEmail, adminLinks = [] }: { userName: string; userEmail: string; adminLinks?: readonly AdminNavigationLink[] }) {
  const pathname = usePathname();

  const canCollapse = pathname === "/ask-sales-faq" && adminLinks.length > 0;
  const collapsed = useSyncExternalStore(subscribePreference, canCollapse ? readCollapsed : expandedByDefault, expandedByDefault);

  function toggleAdminLinks() {
    sessionFallback = !collapsed;
    try {
      sessionStorage.setItem(faqNavPreference, String(!collapsed));
    } catch {
      // Use the in-memory preference when browser storage is disabled.
    }
    window.dispatchEvent(new Event(faqNavPreference));
  }

  if (pathname === "/sign-in" || pathname.startsWith("/sign-in/")) return null;

  const isManager = pathname.startsWith("/manager/");
  const isHub = pathname === "/" || pathname === "/admin";
  const isFaq = pathname === "/ask-sales-faq" || pathname.startsWith("/ask-sales-faq/");
  const isFaqAdmin = pathname.startsWith("/ask-sales-faq/admin");
  const showTools = adminLinks.length > 0 || (!isHub && !isFaqAdmin && !isManager);

  return (
    <header className={`magic-app-header sticky top-0 z-40 border-b backdrop-blur supports-[backdrop-filter]:bg-white/85 ${isHub ? welcomeStyles.header : ""}`}>
      <div className="mx-auto flex min-h-[72px] w-full max-w-[84rem] flex-col items-stretch justify-center gap-3 px-5 py-3 sm:px-8 lg:flex-row lg:items-center lg:justify-between lg:py-0">
        <div className="flex min-w-0 items-center justify-between gap-3">
          <BrandLink compact={showTools} />
          {showTools ? <ToolSwitcher active={isManager || isFaqAdmin || isHub ? undefined : isFaq ? "faq" : "coaching"} /> : null}
          {canCollapse && (
            <button type="button" aria-expanded={!collapsed} aria-controls="faq-admin-links"
              onClick={toggleAdminLinks} title={collapsed ? "Show admin links" : "Hide admin links"}
              aria-label={collapsed ? "Show admin links" : "Hide admin links"}
              className="inline-flex size-11 shrink-0 items-center justify-center gap-2 rounded-lg text-sm font-semibold text-slate-600 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-red-600 sm:w-auto sm:px-3">
              {collapsed ? <PanelTopOpen className="size-4" /> : <PanelTopClose className="size-4" />}
              <span className="hidden sm:inline">{collapsed ? "Show admin links" : "Hide admin links"}</span>
            </button>
          )}
          <div className="lg:hidden">
            <ProfileMenu userName={userName} userEmail={userEmail} compact />
          </div>
        </div>

        {!isHub && !isFaq && !isManager ? (
          <div className="flex min-w-0 items-center justify-between gap-3 lg:justify-end">
            <MainNav />
            <div className="hidden lg:block"><ProfileMenu userName={userName} userEmail={userEmail} /></div>
          </div>
        ) : (
          <div className="hidden items-center gap-4 lg:flex">
            {isFaqAdmin || isManager ? <span className="text-xs font-bold uppercase tracking-[0.12em] text-slate-400">Admin only</span> : null}
            <ProfileMenu userName={userName} userEmail={userEmail} compact />
          </div>
        )}
      </div>
      {canCollapse ? (
        <div id="faq-admin-links" hidden={collapsed}>
          <AdminNavbar links={adminLinks} pathname={pathname} />
        </div>
      ) : <AdminNavbar key={pathname} links={adminLinks} pathname={pathname} />}
    </header>
  );
}

function BrandLink({ compact }: { compact: boolean }) {
  return (
    <Link href="/" aria-label="Magic Mike home" className="flex min-w-0 shrink-0 items-center gap-3 font-semibold">
      <span className="magic-brand-mark grid size-11 shrink-0 place-items-center rounded-2xl text-white">
        <Bot className="size-6" />
      </span>
      <span className={compact ? "hidden leading-tight xl:block" : "leading-tight"}>
        <span className="block text-[19px] font-extrabold tracking-normal text-slate-900">
          Magic Mike <span className="text-[#DC2626]">Bot</span>
        </span>
        <span className="block text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-400">
          Inside Success TV
        </span>
      </span>
    </Link>
  );
}
