# Paywise

Personal budget app with bank sync (Plaid) and encrypted sync between devices.

## 1. Build the page (once, on your computer)
    python3 scripts/setup.py /path/to/your/original/index.html
Commit the resulting public/index.html. Keep this repository private.

## 2. Server (Ubuntu or Debian, Node 20.6+, a domain pointing to it)
    sudo git clone YOUR_REPO_URL /opt/paywise && cd /opt/paywise
    sudo npm ci --omit=dev
    node server.js hash "a long unique password"
    sudo cp .env.example .env && sudo nano .env     # paste keys and the two generated lines
    sudo useradd --system paywise
    sudo chown -R paywise:paywise /opt/paywise && sudo chmod 600 .env
    sudo cp deploy/paywise.service /etc/systemd/system/
    sudo systemctl enable --now paywise

Plaid keys: dashboard.plaid.com (Sandbox login: user_good / pass_good). Real banks need Production access.

## 3. HTTPS
Install Caddy, put your domain in deploy/Caddyfile, copy it to /etc/caddy/Caddyfile and reload Caddy.
Open only ports 80, 443 and SSH.

## 4. First use
1. On the device that has your data, export all accounts from your old site.
2. Sign in to the new site on that device, import the file, then Connect bank.
3. On your phone, open the site, then Add to Home Screen.
Bank transactions only appear in non-sample accounts.

## Updating
    cd /opt/paywise && sudo -u paywise git pull && sudo systemctl restart paywise

## Backups
Back up data.enc and state.enc. Keep a copy of DATA_KEY elsewhere.
