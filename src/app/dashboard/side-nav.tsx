"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";

type Item = { href: string; label: string; count?: number };

export function SideNav({ queue }: { queue: number }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const status = params.get("status");

  const overview: Item[] = [{ href: "/dashboard", label: "Home" }];
  const merchants: Item[] = [{ href: "/dashboard/merchants", label: "Merchant list" }];
  const orders: Item[] = [
    { href: "/dashboard/orders", label: "Payment orders" },
    { href: "/dashboard/orders?status=awaiting_verification", label: "Verification queue", count: queue },
    { href: "/dashboard/orders?status=successful", label: "Settled payments" },
    { href: "/dashboard/orders?status=refunded", label: "Refund orders" },
  ];
  const reports: Item[] = [{ href: "/dashboard/reports", label: "Reconciliation" }];
  const system: Item[] = [
    { href: "/dashboard/channels", label: "Payment setup" },
  ];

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
      <div className="nav-group">System</div>
      {render(system)}
    </nav>
  );
}
