# Linux VPS Setup (Node.js + systemd + HTTPS)

Run GitHub Toolkit MCP on your own Linux VPS over Streamable HTTP (`POST /mcp`). The built-in Node.js HTTP server (`src/http.js`) reuses the exact same request handler and Bearer auth logic as the Cloudflare Worker, binds to `127.0.0.1:8787` by default, and requires zero npm dependencies.

## Prerequisites

* A Linux VPS (Ubuntu, Debian, Rocky, or similar) with `systemd`
* Node.js 20 LTS or newer (minimum supported is 18.17)
* A domain or subdomain pointed at your VPS IP address (for example `mcp.example.com`)
* A GitHub personal access token (`GITHUB_TOKEN`). See [Configuration and security](configuration.md#github-token-permissions).

## 1. Install Node.js (if not already installed)

Check your Node.js version:

```bash
node --version
```

On Ubuntu or Debian, you can install Node.js 22 LTS from NodeSource or your distro repository, then confirm `which node` (typically `/usr/bin/node`).

## 2. Create a dedicated system user and clone the repo

```bash
sudo useradd --system --no-create-home --shell /usr/sbin/nologin github-mcp
sudo git clone https://github.com/Anton4ikk/github-toolkit-mcp.git /opt/github-toolkit-mcp
sudo chown -R root:github-mcp /opt/github-toolkit-mcp
```

No `npm install` is needed. You can run the test suite to verify the runtime:

```bash
cd /opt/github-toolkit-mcp && npm test
```

## 3. Create the environment file

Generate a random `MCP_ACCESS_TOKEN`:

```bash
openssl rand -hex 32
```

Create a restricted environment file owned by `root:github-mcp` with `0640` (or `0600` if owned by `github-mcp`):

```bash
sudo mkdir -p /etc/github-toolkit-mcp
sudo nano /etc/github-toolkit-mcp/env
```

Put your configuration in `/etc/github-toolkit-mcp/env`:

```env
HOST=127.0.0.1
PORT=8787
GITHUB_TOKEN=github_pat_your_token_here
MCP_ACCESS_TOKEN=your_generated_64_char_hex_token
```

Lock down permissions so other local users cannot read your tokens:

```bash
sudo chown root:github-mcp /etc/github-toolkit-mcp /etc/github-toolkit-mcp/env
sudo chmod 750 /etc/github-toolkit-mcp
sudo chmod 640 /etc/github-toolkit-mcp/env
```

## 4. Create and start the `systemd` service

Create `/etc/systemd/system/github-toolkit-mcp.service`:

```ini
[Unit]
Description=GitHub Toolkit MCP HTTP Server
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=github-mcp
Group=github-mcp
WorkingDirectory=/opt/github-toolkit-mcp
EnvironmentFile=/etc/github-toolkit-mcp/env
ExecStart=/usr/bin/node /opt/github-toolkit-mcp/src/http.js
Restart=on-failure
RestartSec=3

# Basic process hardening
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadOnlyPaths=/opt/github-toolkit-mcp

[Install]
WantedBy=multi-user.target
```

Enable and start the service:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now github-toolkit-mcp
sudo systemctl status github-toolkit-mcp
```

Confirm it is listening only on loopback:

```bash
ss -tlnp | grep 8787
```

## 5. Put HTTPS in front of it (Caddy or Nginx)

Keep `HOST=127.0.0.1` so port `8787` is never exposed directly to the internet, and terminate TLS in a reverse proxy.

### Option A: Caddy (automatic HTTPS)

Install Caddy and add this block to `/etc/caddy/Caddyfile`:

```caddyfile
mcp.example.com {
    reverse_proxy 127.0.0.1:8787
}
```

Reload Caddy:

```bash
sudo systemctl reload caddy
```

Caddy automatically obtains and renews Let's Encrypt certificates for `mcp.example.com`.

### Option B: Nginx + Certbot

Create `/etc/nginx/sites-available/github-toolkit-mcp`:

```nginx
server {
    listen 80;
    listen [::]:80;
    server_name mcp.example.com;

    location /mcp {
        proxy_pass http://127.0.0.1:8787/mcp;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        client_max_body_size 10m;
    }

    location / {
        return 404;
    }
}
```

Enable the site, test config, and issue a TLS certificate with Certbot:

```bash
sudo ln -s /etc/nginx/sites-available/github-toolkit-mcp /etc/nginx/sites-enabled/
sudo nginx -t
sudo systemctl reload nginx
sudo certbot --nginx -d mcp.example.com
```

## 6. Firewall and security checklist

* Allow only SSH (`22`), HTTP (`80`, for ACME/redirects), and HTTPS (`443`) in your firewall (for example `sudo ufw allow 22/tcp && sudo ufw allow 80/tcp && sudo ufw allow 443/tcp && sudo ufw enable`).
* Do **not** open port `8787` publicly.
* Never expose the server over plain HTTP across the internet, because `Authorization: Bearer <MCP_ACCESS_TOKEN>` would be sent in cleartext.
* Check logs anytime with `sudo journalctl -u github-toolkit-mcp -f`. Neither `GITHUB_TOKEN` nor `MCP_ACCESS_TOKEN` is logged.

## 7. Verify the deployment

Check that unauthenticated requests are rejected with `401`:

```bash
curl -i -X POST https://mcp.example.com/mcp \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"ping"}'
```

Verify an authenticated `get_me` call returns HTTP `200` and your GitHub login:

```bash
curl -sS -X POST https://mcp.example.com/mcp \
  -H "Authorization: Bearer <your MCP_ACCESS_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_me","arguments":{}}}'
```

## 8. Connect your MCP client

* **URL:** `https://mcp.example.com/mcp`
* **Header:** `Authorization: Bearer <your MCP_ACCESS_TOKEN>`

Example client JSON config:

```json
{
  "mcpServers": {
    "github-toolkit-mcp": {
      "url": "https://mcp.example.com/mcp",
      "headers": {
        "Authorization": "Bearer <your MCP_ACCESS_TOKEN>"
      }
    }
  }
}
```

## Updating

```bash
cd /opt/github-toolkit-mcp
sudo git pull --ff-only
sudo systemctl restart github-toolkit-mcp
```

## Related docs

* Prefer serverless with no VPS to manage? See [Cloudflare Workers setup](cloudflare-workers.md).
* Running on your own laptop? See [Local stdio setup](local-stdio.md).
* All environment variables and security details: [Configuration and security](configuration.md).
