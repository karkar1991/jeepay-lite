# Running Jeepay Lite on a VPS

Target: one small Linux VPS (1 vCPU / 1 GB is enough for the manual-verification volume), Node.js 20+, a domain with
TLS, and a single app process. The JSON store is single-process, so **do not** run it with pm2 cluster mode or several
containers against the same `.data` directory.

## 1. Install

```bash
sudo useradd --system --create-home --shell /usr/sbin/nologin jeepay
sudo mkdir -p /opt/jeepay-lite /etc/jeepay
sudo chown -R jeepay:jeepay /opt/jeepay-lite /etc/jeepay

sudo -u jeepay git clone https://github.com/karkar1991/jeepay-lite.git /opt/jeepay-lite
cd /opt/jeepay-lite
sudo -u jeepay npm ci
sudo -u jeepay npm run build
```

## 2. Environment

```bash
sudo install -m 600 -o jeepay -g jeepay /dev/null /etc/jeepay/jeepay.env
sudo -u jeepay tee /etc/jeepay/jeepay.env >/dev/null <<'EOF'
NODE_ENV=production
DEMO_MODE=false
APP_SECRET=replace-with-openssl-rand-hex-32
PAYER_RETENTION_DAYS=180
SECRET_GRACE_HOURS=24
EOF
# a real key:
openssl rand -hex 32
```

- `DEMO_MODE=false` is what stops payer self-verification and the demo helpers; the API returns 403 for them.
- `APP_SECRET` seals webhook signing secrets. If you leave it empty the app generates `.data/app.key` (mode 0600) —
  that file then **is** your key material and must be backed up with the store.
- Sessions are `Secure` in production, so **the site must be served over HTTPS**. Over plain HTTP sign-in appears to
  succeed and then bounces back to the login page.
- The app itself reads these variables through the process environment; a `.env.local` file also works for a manual
  `npm start`, but systemd `EnvironmentFile` is clearer and keeps secrets out of the checkout.

## 3. Bootstrapping accounts (before the first real payment)

The first start seeds a demo dataset with `ops@jeepay.local` / `curment@jeepay.local`, password `demo1234`. Replace them:

```bash
sudo systemctl stop jeepay            # the store is cached in memory, so stop the app first
cd /opt/jeepay-lite
sudo -u jeepay node scripts/admin.mjs list
sudo -u jeepay node scripts/admin.mjs password ops@jeepay.local 'a-long-new-password'
sudo -u jeepay node scripts/admin.mjs create finance@example.com "Finance Lead" ops 'another-long-password'
sudo -u jeepay node scripts/admin.mjs disable curment@jeepay.local
sudo systemctl start jeepay
```

Remove the demo orders too when you want a clean ledger: stop the app, `rm -rf .data`, start it once (it reseeds),
then repeat the account changes — or keep the demo data in a separate environment.

## 4. systemd unit

```ini
# /etc/systemd/system/jeepay.service
[Unit]
Description=Jeepay Lite payment operations
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=jeepay
Group=jeepay
WorkingDirectory=/opt/jeepay-lite
EnvironmentFile=/etc/jeepay/jeepay.env
ExecStart=/usr/bin/npm start
Restart=always
RestartSec=3
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=full
ProtectHome=true
ReadWritePaths=/opt/jeepay-lite/.data

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now jeepay
sudo journalctl -u jeepay -f
```

`npm start` listens on `0.0.0.0:3002`. Keep that port closed in the firewall (`ufw deny 3002`) and let nginx reach it
over loopback.

## 5. nginx + TLS

```nginx
server {
    listen 80;
    server_name pay.example.com;
    location / { return 301 https://$host$request_uri; }
}

server {
    listen 443 ssl http2;
    server_name pay.example.com;

    ssl_certificate     /etc/letsencrypt/live/pay.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/pay.example.com/privkey.pem;

    client_max_body_size 4m;      # statement CSV imports

    location / {
        proxy_pass http://127.0.0.1:3002;
        proxy_http_version 1.1;
        proxy_set_header Host              $host;
        proxy_set_header X-Real-IP         $remote_addr;
        proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 30s;
    }
}
```

```bash
sudo certbot --nginx -d pay.example.com
sudo nginx -t && sudo systemctl reload nginx
```

The app trusts `Host` / `X-Forwarded-Host` for its same-origin check on cookie mutations; keep both headers set as
above, and do not put another proxy in front that rewrites `Host`.

## 6. Preflight before real money

```bash
cd /opt/jeepay-lite
BASE_URL=https://pay.example.com npm run preflight
```

It checks Node version, `DEMO_MODE=false`, `NODE_ENV=production`, `APP_SECRET`, a writable `.data`, HTTPS, the health
endpoint and job scheduler, the anonymous console redirect, leftover `@jeepay.local` accounts, and that the demo
password is refused. It exits non-zero while anything is still wrong.

## 7. Day-two operations

```bash
# deploy an update
sudo -u jeepay git -C /opt/jeepay-lite pull
sudo -u jeepay npm --prefix /opt/jeepay-lite ci
sudo -u jeepay npm --prefix /opt/jeepay-lite run build
sudo systemctl restart jeepay

# health for uptime monitoring (expect 200 + ok:true)
curl -fsS https://pay.example.com/api/health

# backup: store + sealing key (both live in .data); writes are atomic renames
sudo tar czf /var/backups/jeepay-$(date +%F).tgz -C /opt/jeepay-lite .data
```

- Keep `.data` on local disk (not NFS) and owned by the service user.
- The in-process scheduler (order expiry, secret promotion, PII redaction, webhook retries) only runs while the app is
  up; systemd `Restart=always` keeps it alive.
- Watch `journalctl -u jeepay` for unhandled errors, and the **Audit log** page for who changed payment setup.
- One process only. For more volume, move the store to Postgres and the jobs to a cron/queue first.
