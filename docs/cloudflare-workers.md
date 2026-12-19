# Cloudflare Workers Setup

Deploy GitHub Toolkit MCP to Cloudflare Workers for a remote HTTPS Streamable HTTP endpoint (`POST /mcp`) with zero server maintenance. Your GitHub token stays encrypted as a Worker secret, and every request must present a separate Bearer token (`MCP_ACCESS_TOKEN`).

## Prerequisites

* A Cloudflare account (the Workers free tier is enough for personal use: 100,000 requests/day)
* Node.js 18.17 or newer (for running Wrangler)
* A GitHub personal access token (`GITHUB_TOKEN`). See [Configuration and security](configuration.md#github-token-permissions).

## 1. Clone and log in to Cloudflare

```bash
git clone https://github.com/Anton4ikk/github-toolkit-mcp.git
cd github-toolkit-mcp
npx wrangler login
```

## 2. Deploy the Worker

The repository includes `wrangler.toml` pointing to `src/worker.js`:

```bash
npx wrangler deploy
```

Wrangler prints your live Worker URL, for example:

```text
https://github-toolkit-mcp.<your-subdomain>.workers.dev
```

## 3. Generate and store secrets

Create a strong random Bearer token for your MCP clients:

```bash
openssl rand -hex 32
```

Store both secrets on the Worker:

```bash
npx wrangler secret put GITHUB_TOKEN
npx wrangler secret put MCP_ACCESS_TOKEN
```

* `GITHUB_TOKEN`: your GitHub personal access token.
* `MCP_ACCESS_TOKEN`: the random value you just generated. If this secret is missing, the Worker refuses all requests with HTTP 500 instead of exposing an open endpoint.

Never put either secret in `wrangler.toml` or commit them to git.

## 4. Verify the endpoint

Test unauthenticated rejection (should return HTTP `401`):

```bash
curl -i -X POST https://github-toolkit-mcp.<your-subdomain>.workers.dev/mcp \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"ping"}'
```

Test an authenticated `get_me` call (should return HTTP `200` and your GitHub login):

```bash
curl -sS -X POST https://github-toolkit-mcp.<your-subdomain>.workers.dev/mcp \
  -H "Authorization: Bearer <your MCP_ACCESS_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_me","arguments":{}}}'
```

## 5. Connect your MCP client

Add a remote Streamable HTTP MCP server in your client:

* **URL:** `https://github-toolkit-mcp.<your-subdomain>.workers.dev/mcp`
* **Header:** `Authorization: Bearer <your MCP_ACCESS_TOKEN>`

Example JSON config for clients that support remote HTTP servers (such as Cursor):

```json
{
  "mcpServers": {
    "github-toolkit-mcp": {
      "url": "https://github-toolkit-mcp.<your-subdomain>.workers.dev/mcp",
      "headers": {
        "Authorization": "Bearer <your MCP_ACCESS_TOKEN>"
      }
    }
  }
}
```

## Rotating secrets

Because `MCP_ACCESS_TOKEN` and `GITHUB_TOKEN` are separate, you can rotate your client Bearer token without revoking your GitHub token:

```bash
npx wrangler secret put MCP_ACCESS_TOKEN
```

To replace the upstream GitHub PAT, use `npx wrangler secret put GITHUB_TOKEN` instead and enter it at the private prompt. This does not change `MCP_ACCESS_TOKEN`. For commits under `.github/workflows/`, check the [GitHub token permissions](configuration.md#github-token-permissions) before replacing the secret.

## Security notes

* Anyone holding `MCP_ACCESS_TOKEN` can invoke the server with the permissions of `GITHUB_TOKEN` (writes remain limited to repositories owned by the GitHub token account).
* This deployment model is built for single-user personal use. If multiple users need to share one hosted deployment with their own GitHub accounts, add per-user OAuth in front of the server.

## Related docs

* Prefer running on your own server? See [Linux VPS setup](linux-vps.md).
* Full variable reference and security model: [Configuration and security](configuration.md).
* Complete tool list: [Tool reference](tools.md).
