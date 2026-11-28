import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { isDemo } from "@/lib/env";
import { DEMO_PASSWORD } from "@/lib/seed";
import { LoginForm } from "./login-form";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const user = await getSessionUser();
  if (user) redirect("/dashboard");

  return (
    <main
      style={{
        minHeight: "100vh",
        display: "grid",
        placeItems: "center",
        padding: "32px 16px",
        background: "linear-gradient(160deg, #f4f5ef 0%, #e8ece2 100%)",
      }}
    >
      <div style={{ width: "100%", maxWidth: 400, display: "grid", gap: 16 }}>
        <div className="checkout-brand" style={{ margin: "0 auto" }}>
          J
        </div>
        <div style={{ textAlign: "center" }}>
          <h1 style={{ fontSize: 22, margin: "0 0 4px" }}>Jeepay Lite</h1>
          <p className="small muted" style={{ margin: 0 }}>
            Sign in to the payment operations console
          </p>
        </div>

        <LoginForm />

        {isDemo() ? (
          <div className="notice info small">
            <strong>Demo accounts</strong>
            <span>
              Operations: <span className="mono">ops@jeepay.local</span> · Merchant:{" "}
              <span className="mono">curment@jeepay.local</span> · Password{" "}
              <span className="mono">{DEMO_PASSWORD}</span>. Set <span className="mono">DEMO_MODE=false</span> and change
              these accounts before using real money.
            </span>
          </div>
        ) : null}

        <p className="small muted" style={{ textAlign: "center", margin: 0 }}>
          Sessions are httpOnly cookies. Payers never sign in — the hosted checkout is public.
        </p>
      </div>
    </main>
  );
}
