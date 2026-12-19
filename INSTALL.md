# Installing GitHub Toolkit MCP

GitHub Toolkit MCP supports three deployment modes. All three run the same codebase and expose the same 78 GitHub tools.

| Mode | Best for | Guide |
| --- | --- | --- |
| **Local (stdio)** | Desktop and CLI MCP clients (Cursor, Claude Code, Claude Desktop) | [docs/local-stdio.md](docs/local-stdio.md) |
| **Cloudflare Workers** | Managed serverless HTTPS endpoint with no server maintenance | [docs/cloudflare-workers.md](docs/cloudflare-workers.md) |
| **Linux VPS (Node.js)** | Full self-hosting on your own Linux server behind Caddy or Nginx | [docs/linux-vps.md](docs/linux-vps.md) |

## Before you start

1. **Create a GitHub personal access token** (fine-grained recommended) with the permissions you plan to use. See [docs/configuration.md](docs/configuration.md#github-token-permissions) for the exact scope list.
2. **Keep tokens out of git and chat.** Pass secrets through your MCP client's environment settings, Cloudflare Worker secrets, or a `chmod 600` environment file on your VPS.
3. **Verify Node.js.** Local stdio, running tests, Wrangler deploys, and Linux VPS hosting require Node.js 18.17 or newer (Node.js 20 LTS or 22 LTS recommended on a VPS). No `npm install` is needed.

## Related documentation

* [Configuration and security](docs/configuration.md)
* [Full 78-tool reference](docs/tools.md)
* [Project overview](README.md)
