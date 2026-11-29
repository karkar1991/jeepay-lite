import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionUser, ROLE_LABEL } from "@/lib/auth";
import { isDemo } from "@/lib/env";
import { ensureJobs } from "@/lib/jobs";
import { getStore } from "@/lib/store";
import { LogoutButton } from "./logout-button";
import { SideNav } from "./side-nav";

export const dynamic = "force-dynamic";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  ensureJobs();

  const user = await getSessionUser();
  if (!user) redirect("/login");

  const store = getStore();
  const scope = user.role === "ops" ? null : user.merchantId;
  const queue = store.orders.filter(
    (o) => o.status === "awaiting_verification" && (!scope || o.merchantId === scope),
  ).length;
  const initials = user.name
    .split(/\s+/)
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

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

        <SideNav queue={queue} role={user.role} merchantId={user.merchantId} />

        <div className="sidebar-foot">
          <strong style={{ color: "var(--ink)" }}>{isDemo() ? "Sandbox workspace" : "Live workspace"}</strong>
          <br />
          {isDemo()
            ? "Payments are simulated. No wallet credentials are stored or automated."
            : "Manual verification only — each transfer is confirmed against the imported statement."}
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
            {isDemo() ? "Simulation mode" : "Live mode"}
          </span>
          <span className="pill">KBZPay · Wave · AYA</span>
          <span className="avatar" title={`${user.name} · ${ROLE_LABEL[user.role]}`}>
            {initials}
          </span>
          <LogoutButton />
        </header>
        <div className="content">{children}</div>
      </div>
    </div>
  );
}
