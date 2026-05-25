# Youth, Breathe Again — Ticketing System

Single-night event ticketing for *Youth, Breathe Again* (30 May 2026).
Frontend in vanilla HTML/CSS/JS, backend in Node.js + Express + SQLite, payments via Safaricom Daraja (M-PESA STK Push), deployed behind a Cloudflare Tunnel on a Hostinger KVM2 VPS.

## What's in the box

```
breatheagain/
├── server.js                       Express app, all routes
├── src/
│   ├── db.js                       SQLite schema + queries (better-sqlite3)
│   ├── mpesa.js                    Daraja OAuth, STK Push, callback parsing
│   ├── mailer.js                   Nodemailer + HTML e-ticket with inline QR
│   ├── ticket.js                   Tier config, ID generation, validation
│   └── admin-auth.js               Basic Auth middleware
├── public/
│   ├── index.html                  Main purchase page
│   ├── admin.html                  Admin dashboard (auth-protected)
│   ├── ticket.html                 Public ticket viewer (/t/:id)
│   ├── styles.css                  Shared styling
│   ├── logos/                      Drop real partner logos here
│   └── hero/                       Optional: drop 7 hero photos here
├── ecosystem.config.js             PM2 process manager config
├── cloudflared-config.example.yml  Cloudflare Tunnel config template
├── .env.example                    Environment variables template
├── package.json
└── README.md                       (this file)
```

## How payment actually flows

1. User fills the form, clicks **Pay Now**
2. Browser → `POST /api/initiate-payment` with name, phone, email, amount, tier
3. Server validates, generates ticket ID (`BA-GEN-XXXXXXX`), saves `pending` row, calls Daraja STK Push
4. Daraja prompts the customer's phone; server returns `CheckoutRequestID` to browser
5. Browser shows "Check your phone" modal and polls `GET /api/payment-status/:id` every 3 seconds
6. Customer enters M-PESA PIN
7. Safaricom → `POST /api/mpesa-callback` (via Cloudflare Tunnel → your server)
8. Server updates row to `paid`, stores M-PESA receipt, fires off e-ticket email
9. Browser's next poll sees `paid` → shows success modal with link to `/t/:id`

Idempotent: if Safaricom retries the callback, the second call is a no-op.

---

## Deployment to Hostinger KVM2 with Cloudflare Tunnel

### Phase 1 — Prerequisites (do in parallel)

**1. Domain on Cloudflare.** Your domain's nameservers must point to Cloudflare. If it's not there yet: log into Cloudflare → Add a site → follow the nameserver change instructions at your registrar. Wait for propagation (usually < 1 hour).

**2. Safaricom Daraja credentials.** Register at https://developer.safaricom.co.ke → create an app → copy Consumer Key, Consumer Secret. For sandbox use the test shortcode `174379` and the standard passkey. For production submit the Go-Live application (3–10 business days).

**3. SMTP credentials.** Either:
- Create a mailbox in Hostinger hPanel → Emails → use `smtp.hostinger.com:465`
- Or sign up for Resend / SendGrid for higher deliverability

### Phase 2 — Spin up the VPS (15 min)

**4.** Hostinger Dashboard → VPS → your KVM2 → **Operating System** → choose **Ubuntu 24.04 LTS** (clean, no panel). Set a strong root password. Note the VPS IPv4 address.

**5.** SSH in: `ssh root@YOUR_VPS_IP`

**6.** Create a non-root user and lock down SSH:
```bash
adduser deploy
usermod -aG sudo deploy
mkdir -p /home/deploy/.ssh
# Paste your laptop's ~/.ssh/id_ed25519.pub into the next file:
nano /home/deploy/.ssh/authorized_keys
chown -R deploy:deploy /home/deploy/.ssh
chmod 700 /home/deploy/.ssh && chmod 600 /home/deploy/.ssh/authorized_keys

# Test from a new terminal: ssh deploy@YOUR_VPS_IP — only proceed if it works.

# Then disable password + root SSH:
sed -i 's/#\?PasswordAuthentication.*/PasswordAuthentication no/' /etc/ssh/sshd_config
sed -i 's/#\?PermitRootLogin.*/PermitRootLogin no/' /etc/ssh/sshd_config
systemctl restart ssh
```

**7.** Firewall — with Cloudflare Tunnel, **block all inbound** except SSH:
```bash
ufw allow OpenSSH
ufw --force enable
apt update && apt install -y fail2ban
systemctl enable --now fail2ban
```
No HTTP/HTTPS ports needed — cloudflared tunnels outbound to Cloudflare.

### Phase 3 — Install the stack (10 min)

Log in as `deploy` from here on.

```bash
# Node.js 20 LTS
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs build-essential

# PM2 process manager
sudo npm i -g pm2

# Cloudflared
curl -L --output cloudflared.deb https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64.deb
sudo dpkg -i cloudflared.deb && rm cloudflared.deb

# Verify
node -v && pm2 -v && cloudflared -v
```

### Phase 4 — Deploy the app (15 min)

**8.** Upload this project to `/var/www/breatheagain`. From your laptop:
```bash
# In the breatheagain/ folder on your laptop:
rsync -avz --exclude node_modules --exclude .env --exclude '*.db' \
  ./ deploy@YOUR_VPS_IP:/var/www/breatheagain/
```
(Or use `git clone` if you've pushed to a repo.)

**9.** On the VPS:
```bash
cd /var/www/breatheagain
npm install --omit=dev
mkdir -p logs
cp .env.example .env
nano .env   # fill in all the real values — Daraja keys, SMTP, admin password
chmod 600 .env
```

**10.** Quick smoke test:
```bash
node server.js
# Should print the banner with "M-PESA: sandbox (configured)" and "Mailer: configured"
# Hit it from another terminal: curl http://localhost:3000/api/health
# Ctrl+C to stop
```

**11.** Start under PM2:
```bash
pm2 start ecosystem.config.js
pm2 save
pm2 startup    # follow the printed sudo command to enable boot persistence
pm2 logs       # watch logs (Ctrl+C exits)
```

### Phase 5 — Cloudflare Tunnel (15 min)

**12.** Authenticate cloudflared with your Cloudflare account:
```bash
cloudflared tunnel login
# Opens a URL — paste it in your browser, pick the domain, authorise.
# Stores cert at ~/.cloudflared/cert.pem
```

**13.** Create the tunnel:
```bash
cloudflared tunnel create breatheagain
# Prints: "Created tunnel breatheagain with id <UUID>"
# Stores credentials at ~/.cloudflared/<UUID>.json
```

**14.** Create the config file:
```bash
nano ~/.cloudflared/config.yml
```
Paste in (replacing `<UUID>` and your domain):
```yaml
tunnel: <UUID>
credentials-file: /home/deploy/.cloudflared/<UUID>.json
protocol: http2
loglevel: info
ingress:
  - hostname: breatheagain.co.ke
    service: http://localhost:3000
  - hostname: www.breatheagain.co.ke
    service: http://localhost:3000
  - service: http_status:404
```

**15.** Point your hostname at the tunnel (creates the DNS records automatically):
```bash
cloudflared tunnel route dns breatheagain breatheagain.co.ke
cloudflared tunnel route dns breatheagain www.breatheagain.co.ke
```

**16.** Test the tunnel manually:
```bash
cloudflared tunnel run breatheagain
# Browse to https://breatheagain.co.ke — your page should load over HTTPS.
# Ctrl+C to stop.
```

**17.** Run cloudflared as a system service so it survives reboots:
```bash
sudo cloudflared --config /home/deploy/.cloudflared/config.yml service install
sudo systemctl enable --now cloudflared
sudo systemctl status cloudflared    # should be active (running)
```

### Phase 6 — Update the Daraja callback URL

**18.** In your `.env` make sure `MPESA_CALLBACK_URL` is set to the public URL:
```
MPESA_CALLBACK_URL=https://breatheagain.co.ke/api/mpesa-callback
PUBLIC_URL=https://breatheagain.co.ke
```
Restart Node:
```bash
pm2 restart breatheagain
```

**19.** Verify in a browser: `https://breatheagain.co.ke/api/health` should return JSON with `"mpesaConfigured":true`.

### Phase 7 — Sandbox test

**20.** Go to `https://breatheagain.co.ke`, pick General Entry, enter your real Safaricom number, your name, your email. Click Pay. You should:
- Get the "Check your phone" modal
- Get an STK push on your phone (in sandbox, only the registered test numbers receive prompts — `0708374149` etc. — use them initially)
- Enter your PIN
- See the success modal
- Get an email with the ticket
- See the row in `/admin.html` (login with the ADMIN_USER / ADMIN_PASS from `.env`)

If anything fails: `pm2 logs breatheagain` and `sudo journalctl -u cloudflared -f`.

### Phase 8 — Go live with Safaricom

**21.** Once Safaricom approves your Go-Live application:
- Update `.env`: `MPESA_ENV=production`, swap in the production Consumer Key, Consumer Secret, Shortcode, Passkey
- `pm2 restart breatheagain`
- Do one small real transaction (KES 1) end-to-end to confirm

### Phase 9 — Logo and photo assets

**22.** Drop the five partner logos (PNG with transparent background, ~400×200px works well) into `/var/www/breatheagain/public/logos/` named:
- `et.png`, `yhub.png`, `nawiri.png`, `finding-me-more.png`, `scala.png`

The HTML already references them with an `onerror` fallback to text — once the files are present, real logos appear automatically.

**23.** Optional: drop the 7 hero photos into `/var/www/breatheagain/public/hero/` and uncomment the relevant lines in `styles.css`.

### Phase 10 — Backups

**24.** Daily SQLite snapshot:
```bash
mkdir -p /home/deploy/backups
crontab -e
# Add:
0 2 * * * sqlite3 /var/www/breatheagain/tickets.db ".backup /home/deploy/backups/tickets-$(date +\%F).db"
0 3 * * 0 find /home/deploy/backups -mtime +30 -delete
```
Also enable weekly VPS snapshots in hPanel → VPS → Snapshots.

---

## Day-of-event ops

- **Door check-in:** open `https://breatheagain.co.ke/admin.html` on a phone/tablet. When a guest shows their ticket, search by name or paste the ticket ID. Hit **Check In**.
- **QR scanning:** any QR scanner app reads the ticket ID. Type/paste it into the admin search.
- **Live tracker:** the dashboard auto-refreshes every 30s — watch sales and check-ins in real time.
- **Refunds:** Safaricom B2C reversals are manual via the Daraja portal; the system doesn't automate this.

---

## Troubleshooting

**"STK push timed out" but customer paid.** The callback didn't reach you. Check `sudo systemctl status cloudflared` and that `https://breatheagain.co.ke/api/health` is reachable from the public internet. The row will sit at `pending`; once you fix the tunnel, you can manually mark it paid from the admin dashboard (or run a STK Query — not built in, but easy to add).

**Email not sending.** `pm2 logs` will show the nodemailer error. Hostinger SMTP rate limits apply — for high volume use Resend or SendGrid.

**"Admin not configured".** Set a strong `ADMIN_PASS` in `.env` (not the placeholder), then `pm2 restart breatheagain`.

**Daraja callback rejected.** Safaricom requires HTTPS and a publicly reachable URL — Cloudflare Tunnel gives you both. They also occasionally block non-Kenyan-hosted IPs, but the tunnel routes traffic through Cloudflare's edge so this is fine.

---

## License

Code is yours to modify and deploy for the event. Logos and brand assets remain property of their respective owners.
