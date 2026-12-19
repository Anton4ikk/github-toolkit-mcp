# Local Setup (stdio)

Run GitHub Toolkit MCP as a local child process over `stdio`. This is the simplest option for desktop editors and CLI agents that launch MCP servers directly on your machine.

## Prerequisites

* Node.js 18.17 or newer (`node --version`)
* A GitHub personal access token (`GITHUB_TOKEN`). See [Configuration and security](configuration.md#github-token-permissions) for recommended permissions.

## 1. Clone the repository

```bash
git clone https://github.com/Anton4ikk/github-toolkit-mcp.git
cd github-toolkit-mcp
```

No `npm install` is required because the project has zero runtime dependencies.

Optional sanity check:

```bash
npm test
```

## 2. Configure your MCP client

Replace `/path/to/github-toolkit-mcp` with the absolute path where you cloned the repo, and set `GITHUB_TOKEN` to your GitHub token (or inject it from your secret store).

### Cursor

Add an entry to `~/.cursor/mcp.json` (or `.cursor/mcp.json` inside a project):

```json
{
  "mcpServers": {
    "github-toolkit-mcp": {
      "command": "node",
      "args": ["/path/to/github-toolkit-mcp/src/index.js"],
      "env": {
        "GITHUB_TOKEN": "github_pat_your_token_here"
      }
    }
  }
}
```

### Claude Desktop

Add the same server block to `claude_desktop_config.json`:

* macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
* Linux: `~/.config/Claude/claude_desktop_config.json`
* Windows: `%APPDATA%\Claude\claude_desktop_config.json`

```json
{
  "mcpServers": {
    "github-toolkit-mcp": {
      "command": "node",
      "args": ["/path/to/github-toolkit-mcp/src/index.js"],
      "env": {
        "GITHUB_TOKEN": "github_pat_your_token_here"
      }
    }
  }
}
```

### Claude Code

Register the server with the CLI:

```bash
claude mcp add github-toolkit-mcp \
  -e GITHUB_TOKEN=github_pat_your_token_here \
  -- node /path/to/github-toolkit-mcp/src/index.js
```

### Single-command wrapper (`run-stdio.sh`)

If your client only accepts a single executable path and already exports `GITHUB_TOKEN` in its environment, point it to `/path/to/github-toolkit-mcp/run-stdio.sh`.

## 3. Verify the connection

Restart or reload your MCP client, then ask your assistant to call `get_me`. It should return your GitHub account login and profile details.

## Next steps

* Need a remote HTTPS endpoint instead? See [Cloudflare Workers setup](cloudflare-workers.md) or [Linux VPS setup](linux-vps.md).
* Review all environment variables and token scopes in [Configuration and security](configuration.md).
* Browse every available tool in [Tool reference](tools.md).
