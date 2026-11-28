import Link from "next/link";
import { getStore } from "@/lib/store";
import { SideNav } from "./side-nav";

export const dynamic = "force-dynamic";

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const store = getStore();
  const queue = store.orders.filter((o) => o.status === "awaiting_verification").length;

  return (
    <div className="shell">
      <aside className="sidebar">
        <Link href="/dashboard" className="brand" style={{ color: "inherit" }}>
          <span className="brand-mark">J</span>
          <span>
            Jeepay
            <small>Lite · Myanmar</small>
          </span>
        </Link>

        <SideNav queue={queue} />

        <div className="sidebar-foot">
          <strong style={{ color: "var(--ink)" }}>Sandbox workspace</strong>
          <br />
          Payments are simulated. No wallet credentials are stored or automated.
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <span className="crumb">
            Operations <span style={{ color: "#c3cbdb" }}>/</span> <strong>Asia/Yangon</strong>
          </span>
          <div className="spacer" />
          <span className="pill">
            <span className="led" />
            Simulation mode
          </span>
          <span className="pill">KBZPay · Wave · AYA</span>
          <span className="avatar">KT</span>
        </header>
        <div className="content">{children}</div>
      </div>
    </div>
  );
}
