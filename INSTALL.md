# Installing GitHub Toolkit MCP

GitHub Toolkit MCP supports two installation methods that expose the same 78 tools:

1. **Local connector (stdio)** for desktop and CLI clients that can run a local process (for example Claude Code or Cursor).
2. **Cloud connector (HTTP on Cloudflare Workers)** for clients that only connect to a remote HTTPS MCP endpoint.

Both methods use the same GitHub personal access token (`GITHUB_TOKEN`). Create a fine-grained personal access token on GitHub with the permissions you need: Contents, Pull requests, Issues, Discussions, and Actions. Never paste your tokens into chat or commit them to a repository.

---

## Option 1: Local installation (stdio)

1. Place the repository on the machine where your assistant runs, for example `/workspace/github-toolkit-mcp`. No `npm install` is needed.

2. Check that Node.js 18.17+ is available and the tests pass:

   ```bash
   node --version
   cd /workspace/github-toolkit-mcp && npm test
   ```

3. Store your GitHub personal access token as an environment secret named `GITHUB_TOKEN` on that machine.

4. Add a custom local MCP connector with these settings:

   * Name: `github-toolkit-mcp`
   * Command: `node`
   * Arguments: `/workspace/github-toolkit-mcp/src/index.js`
   * Environment: `GITHUB_TOKEN` from your saved secret

   You can also use the included `run-stdio.sh` wrapper as the command if your client runs a single executable path with `GITHUB_TOKEN` already in the environment.

5. After it connects, call `get_me`. It should return the login of the token owner.

---

## Option 2: Cloud installation (Cloudflare Workers, Streamable HTTP)

Use this option if your MCP client connects to remote HTTPS servers instead of running local commands. Your GitHub token stays on the server as a Cloudflare Worker secret, and access to the `/mcp` endpoint is protected by a separate Bearer token (`MCP_ACCESS_TOKEN`).

### Prerequisites

* A Cloudflare account
* Node.js 18.17 or newer (for running Wrangler)

### Steps

1. Clone or download this repository locally and log in to Cloudflare with Wrangler:

   ```bash
   cd github-toolkit-mcp
   npx wrangler login
   ```

2. Deploy the Worker using the included `wrangler.toml` and `src/worker.js`:

   ```bash
   npx wrangler deploy
   ```

   Wrangler will print your Worker URL, such as `https://github-toolkit-mcp.<your-subdomain>.workers.dev`.

3. Generate a strong random access token for the MCP endpoint:

   ```bash
   openssl rand -hex 32
   ```

   Save this value somewhere safe. You will enter it both on the Worker and in your MCP client.

4. Store both secrets on the Worker:

   ```bash
   npx wrangler secret put GITHUB_TOKEN
   npx wrangler secret put MCP_ACCESS_TOKEN
   ```

   * `GITHUB_TOKEN` is the exact same GitHub personal access token used in Option 1.
   * `MCP_ACCESS_TOKEN` is the random secret you generated in step 3. If it is missing, the Worker refuses all requests instead of allowing open access.

   Do not put either token in `wrangler.toml` or any committed file.

5. Add a remote MCP connector in your client:

   * URL: `https://github-toolkit-mcp.<your-subdomain>.workers.dev/mcp`
   * Header: `Authorization: Bearer <your MCP_ACCESS_TOKEN>`

6. After it connects, call `get_me`. It should return the login of the GitHub token owner.

### Security notes for the cloud endpoint

* Anyone who has `MCP_ACCESS_TOKEN` can call the server with the permissions of the stored `GITHUB_TOKEN` (writes are still limited to repositories owned by the GitHub token account).
* Because the two tokens are separate, if `MCP_ACCESS_TOKEN` is ever exposed you can rotate it with `npx wrangler secret put MCP_ACCESS_TOKEN` without revoking your GitHub token.
* This setup is designed for personal use. If multiple people need to share one hosted server with their own GitHub accounts, use per-user OAuth instead.
