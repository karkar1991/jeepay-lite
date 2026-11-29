"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import type { UserRole } from "@/lib/types";

type Item = { href: string; label: string; count?: number };

export function SideNav({
  queue,
  role,
  merchantId,
}: {
  queue: number;
  role: UserRole;
  merchantId?: string;
}) {
  const pathname = usePathname();
  const params = useSearchParams();
  const status = params.get("status");
  const ops = role === "ops";

  const overview: Item[] = [{ href: "/dashboard", label: "Home" }];
  const merchants: Item[] = [
    ops
      ? { href: "/dashboard/merchants", label: "Merchant list" }
      : { href: `/dashboard/merchants/${merchantId ?? ""}`, label: "API & callbacks" },
  ];
  const orders: Item[] = [
    { href: "/dashboard/orders", label: "Payment orders" },
    ...(ops
      ? [{ href: "/dashboard/orders?status=awaiting_verification", label: "Verification queue", count: queue }]
      : []),
    { href: "/dashboard/orders?status=successful", label: "Settled payments" },
    { href: "/dashboard/orders?status=refunded", label: "Refund orders" },
  ];
  const reports: Item[] = [
    { href: "/dashboard/reconciliation", label: "Statement matching" },
    { href: "/dashboard/reports", label: "Reconciliation" },
  ];
  const system: Item[] = ops
    ? [
        { href: "/dashboard/channels", label: "Payment setup" },
        { href: "/dashboard/audit", label: "Audit log" },
      ]
    : [];

  const isActive = (item: Item) => {
    const [path, query] = item.href.split("?");
    if (pathname !== path) return false;
    const wanted = new URLSearchParams(query ?? "").get("status");
    if (item.href === "/dashboard/orders") return !status;
    return wanted === status;
  };

  const render = (items: Item[]) =>
    items.map((item) => (
      <Link key={item.href} href={item.href} className={`nav-item${isActive(item) ? " active" : ""}`}>
        <span className="dot" />
        {item.label}
        {item.count ? <span className="count">{item.count}</span> : null}
      </Link>
    ));

  return (
    <nav>
      {render(overview)}
      <div className="nav-group">Merchants</div>
      {render(merchants)}
      <div className="nav-group">Orders</div>
      {render(orders)}
      <div className="nav-group">Reports</div>
      {render(reports)}
      {system.length ? (
        <>
          <div className="nav-group">System</div>
          {render(system)}
        </>
      ) : null}
    </nav>
  );
}
