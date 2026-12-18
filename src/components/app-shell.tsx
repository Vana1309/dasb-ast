"use client";
import { useState, useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { BellRing, Calculator, Database, FileCheck2, Menu, LogOut, X, LayoutDashboard } from "lucide-react";
import { PortalBrand } from "./portal-brand";
import { createClient } from "@/lib/supabase/client";
import { pendingCount } from "@/features/approvals/master-requests";
import { allowed } from "@/lib/supabase/admin-access";

const links = [
  { href: "/", label: "Ringkasan", icon: LayoutDashboard },
  { href: "/approvals", label: "Antrean Approval", icon: BellRing },
  { href: "/trips", label: "Trip, SJ & Invoice", icon: FileCheck2 },
  { href: "/master-data", label: "Master Data", icon: Database },
  { href: "/costs", label: "Rekap Biaya & Laporan", icon: Calculator },
];
export function SignOut() {
  return (
    <button
      className="portal-signout"
      onClick={async () => {
        await createClient().auth.signOut({ scope: "local" });
        window.location.replace("/login");
      }}
    >
      <LogOut size={15} /> Keluar
    </button>
  );
}
export function AppShell({
  children,
  role,
  email,
}: {
  children: React.ReactNode;
  role: "admin" | "finance";
  email: string;
}) {
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState(0);
  const path = usePathname();
  useEffect(() => {
    if (role !== "admin") return;
    let current = true;
    async function update() {
      const result = await pendingCount();
      if (current && !result.error) setCount(result.count ?? 0);
    }
    void update();
    const interval = setInterval(() => {
      if (!document.hidden) void update();
    }, 30000);
    window.addEventListener("approval-change", update);
    return () => {
      current = false;
      clearInterval(interval);
      window.removeEventListener("approval-change", update);
    };
  }, [role, path]);
  const title = role === "finance" ? "Manajemen Keuangan" : "Admin Operasional";
  return (
    <div className="portal admin min-h-screen lg:flex">
      <header className="sticky top-0 z-20 flex items-center justify-between bg-slate-900 p-4 text-white lg:hidden">
        <PortalBrand />
        {count > 0 && (
          <Link
            href="/approvals"
            className="rounded-full bg-amber-400 px-2 py-1 text-xs font-bold text-slate-900"
          >
            {count} pengajuan
          </Link>
        )}
        <button aria-label="Buka menu" onClick={() => setOpen(true)}>
          <Menu />
        </button>
      </header>
      {open && (
        <button
          aria-label="Tutup menu"
          className="fixed inset-0 z-30 bg-slate-950/50 lg:hidden"
          onClick={() => setOpen(false)}
        />
      )}
      <aside
        className={
          (open ? "translate-x-0" : "-translate-x-full") +
          " fixed left-0 top-0 z-40 flex h-dvh w-[260px] shrink-0 flex-col justify-between overflow-y-auto bg-slate-900 text-slate-200 transition-transform lg:sticky lg:translate-x-0"
        }
      >
        <div>
          <div className="flex items-center justify-between gap-3 border-b border-slate-800 p-5">
            <PortalBrand subtitle={title} />
            <button aria-label="Tutup" onClick={() => setOpen(false)} className="lg:hidden">
              <X size={18} />
            </button>
          </div>
          <nav className="space-y-1.5 p-4">
            <p className="px-3 pb-2 pt-2 text-[10px] font-semibold uppercase tracking-widest text-slate-400">
              Menu utama operasional
            </p>
            {links
              .filter((l) => allowed(role, l.href))
              .map(({ href, label, icon: Icon }) => (
                <Link
                  key={href}
                  href={href}
                  prefetch={false}
                  onClick={() => setOpen(false)}
                  aria-current={path === href ? "page" : undefined}
                  className={
                    "flex items-center gap-3 rounded-[10px] px-3 py-3 text-[13px] font-medium " +
                    (path === href ? "bg-blue-600 text-white" : "text-slate-300 hover:bg-slate-800")
                  }
                >
                  <Icon size={18} />
                  {label}
                  {href === "/approvals" && count > 0 && (
                    <span className="ml-auto rounded-full bg-amber-400 px-2 py-0.5 text-slate-950">
                      {count}
                    </span>
                  )}
                </Link>
              ))}
          </nav>
        </div>
        <div className="border-t border-slate-800 p-4">
          <div className="space-y-3 px-2 py-1">
            <p className="truncate text-xs font-semibold text-white">{email}</p>
            <SignOut />
          </div>
        </div>
      </aside>
      <main className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2 border-b bg-white px-5 py-4 sm:px-8">
          <span className="text-sm font-semibold tracking-tight text-slate-800">
            PT Asta Sinergy Indonesia
          </span>
          <span className="rounded-full border border-blue-100 bg-blue-50 px-3 py-1.5 text-[11px] font-semibold text-blue-700">
            {title}
          </span>
        </div>
        <div className="mx-auto max-w-[1450px] p-4 sm:p-6 xl:p-8">{children}</div>
      </main>
    </div>
  );
}
