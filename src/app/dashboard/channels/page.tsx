import { redirect } from "next/navigation";
import { channelDailyUsage } from "@/lib/actions";
import { getSessionUser } from "@/lib/auth";
import { getStore } from "@/lib/store";
import { mmk } from "@/lib/format";
import { ChannelControls } from "./channel-controls";

export const dynamic = "force-dynamic";

export default async function ChannelsPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (user.role !== "ops") redirect("/dashboard");

  const store = getStore();

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Payment setup</h1>
          <p>Receiver accounts the platform collects into, and the fee charged to merchants per method</p>
        </div>
      </div>

      <div className="notice info">
        <strong>Manual verification mode.</strong>
        <span>
          Each method points at a receiver account you control. Payers transfer with their own wallet app and confirm
          the sender number plus the last 5 digits of the transaction. Nothing is scraped, and no wallet login is stored
          on the server.
        </span>
      </div>

      <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))" }}>
        {store.channels.map((channel) => (
          <div className="card" key={channel.id}>
            <div className="card-head">
              <h2>{channel.label}</h2>
              <span className="badge provider" style={{ marginLeft: 8 }}>
                {channel.provider}
              </span>
              <span
                className={`badge ${channel.enabled ? "successful" : "expired"}`}
                style={{ marginLeft: "auto" }}
              >
                {channel.enabled ? "Enabled" : "Disabled"}
              </span>
              {channelDailyUsage(channel.provider) >= channel.dailyCap ? (
                <span className="badge failed" style={{ marginLeft: 8 }}>
                  Cap reached
                </span>
              ) : null}
            </div>
            <div className="card-body" style={{ display: "grid", gap: 14 }}>
              <dl className="kv" style={{ gridTemplateColumns: "120px 1fr" }}>
                <dt>Account name</dt>
                <dd>{channel.accountName}</dd>
                <dt>Account no.</dt>
                <dd className="mono">{channel.accountNo}</dd>
                <dt>Mode</dt>
                <dd>{channel.mode}</dd>
                <dt>Settlement</dt>
                <dd>{channel.settlement}</dd>
                <dt>Order limits</dt>
                <dd>
                  {mmk(channel.minAmount)} – {mmk(channel.maxAmount)}
                </dd>
                <dt>Daily cap</dt>
                <dd>
                  {mmk(channel.dailyCap)}
                  <div className="muted small">
                    {mmk(channelDailyUsage(channel.provider))} used today ·{" "}
                    {mmk(Math.max(0, channel.dailyCap - channelDailyUsage(channel.provider)))} left
                  </div>
                </dd>
              </dl>
              <ChannelControls
                id={channel.id}
                provider={channel.provider}
                enabled={channel.enabled}
                feePercent={channel.feePercent}
                dailyCap={channel.dailyCap}
              />
            </div>
          </div>
        ))}
      </div>

      <div className="card">
        <div className="card-head">
          <h2>Verification rules applied to every method</h2>
        </div>
        <div className="card-body">
          <dl className="kv">
            <dt>Payer details</dt>
            <dd>Sender wallet number (must start with 09, 9–11 digits) and the last 5 digits of the transaction ID</dd>
            <dt>Match policy</dt>
            <dd>Both must match the recorded transfer exactly; 3 failed attempts close the order</dd>
            <dt>Ops fallback</dt>
            <dd>Any open order can be approved or rejected by hand from its order detail page</dd>
            <dt>Order expiry</dt>
            <dd>New checkouts expire after 30 minutes if the payer records nothing</dd>
            <dt>Fees</dt>
            <dd>Platform fee = order amount × method fee %, stored on the order for reconciliation</dd>
            <dt>Daily cap</dt>
            <dd>
              Checked when a checkout is created against every order opened today for that method (open or paid). Failed,
              expired and refunded checkouts free their slot. A checkout that would cross the cap is refused with HTTP 409.
            </dd>
          </dl>
        </div>
      </div>
    </>
  );
}
