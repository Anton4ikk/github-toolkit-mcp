# GitHub Toolkit MCP

[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)
[![Node.js >=18.17](https://img.shields.io/badge/node-%3E%3D18.17-brightgreen.svg)](docs/configuration.md)
[![Tools: 108](https://img.shields.io/badge/tools-108-informational.svg)](docs/tools.md)
[![Dependencies: 0](https://img.shields.io/badge/dependencies-0-success.svg)](#why-github-toolkit-mcp)

**One GitHub MCP server. 108 tools. Zero dependencies. Run it locally, on Cloudflare Workers, or on your own Linux VPS.**

GitHub Toolkit MCP is a self-hosted [Model Context Protocol (MCP)](https://modelcontextprotocol.io) server that connects AI assistants to your GitHub account using your own personal access token. Instead of settling for read-only plugins or hosted wrappers with opaque limits, you run a small, auditable JavaScript codebase you control and get full day-to-day GitHub workflows: multi-file commits, branches, pull requests, code reviews, issues, sub-issues, Actions logs, discussions, and search.

---

## Why GitHub Toolkit MCP

* **Zero npm dependencies.** Everything runs on built-in Node.js and Web Standard APIs. No `node_modules` tree, no supply-chain bloat, no `npm install` step. You can read the entire source in a single sitting.
* **108 tools across the full GitHub workflow.** Read and write repositories, push multi-file commits in one atomic Git Data API commit, manage PRs and pending reviews, organize issues and sub-issues, inspect Actions logs and manage repository Actions variables, work with GraphQL Discussions, manage repository rules and access, and search across GitHub.
* **Three ways to run the same codebase.** Launch it locally over `stdio`, deploy it to Cloudflare Workers over Streamable HTTP, or host it on any Linux VPS behind Caddy or Nginx.
* **Safe by design.** Reads work anywhere your token has access, while write tools are restricted to repositories owned by the authenticated GitHub account. File deletion, merges, repository administration, App access changes, Actions variable writes, and manual workflow dispatches require `confirm: true`; changes to existing protection, PR policy, and Actions variables also require a current snapshot. File deletion is restricted to non-default branches and checked against the exact blob and branch HEAD. There are no tools to delete repositories or force push.
* **Fail-closed remote endpoints.** Both the Cloudflare Worker and the Node.js HTTP server require `Authorization: Bearer <MCP_ACCESS_TOKEN>` checked with constant-time SHA-256 comparison, and refuse all traffic if `MCP_ACCESS_TOKEN` is not configured.

---

## Choose how to run it

All three deployment modes expose the exact same 108 tools and protocol behavior.

| Mode | Entry point | Transport | Best for | Setup guide |
| --- | --- | --- | --- | --- |
| **Local (stdio)** | `src/index.js` | stdio | Cursor, Claude Code, Claude Desktop, and local CLI agents | [Local stdio guide](docs/local-stdio.md) |
| **Cloudflare Workers** | `src/worker.js` | Streamable HTTP (`POST /mcp`) | Zero-maintenance remote HTTPS endpoint for mobile or cloud clients | [Cloudflare Workers guide](docs/cloudflare-workers.md) |
| **Linux VPS (Node.js)** | `src/http.js` | Streamable HTTP (`POST /mcp`) | Full self-hosting on your own server with systemd and Caddy or Nginx | [Linux VPS guide](docs/linux-vps.md) |

---

## Quick start

### Local (stdio)

```bash
git clone https://github.com/Anton4ikk/github-toolkit-mcp.git
cd github-toolkit-mcp
export GITHUB_TOKEN=your_github_token
node src/index.js
```

Point your local MCP client to `node /path/to/github-toolkit-mcp/src/index.js` with `GITHUB_TOKEN` in its environment. See [docs/local-stdio.md](docs/local-stdio.md) for client configs.

### Cloudflare Workers

```bash
npx wrangler login
npx wrangler deploy
npx wrangler secret put GITHUB_TOKEN
npx wrangler secret put MCP_ACCESS_TOKEN
```

Connect your remote MCP client to `https://<your-worker>.workers.dev/mcp` with header `Authorization: Bearer <MCP_ACCESS_TOKEN>`. See [docs/cloudflare-workers.md](docs/cloudflare-workers.md) for the full walkthrough.

### Linux VPS (Node.js)

```bash
git clone https://github.com/Anton4ikk/github-toolkit-mcp.git
cd github-toolkit-mcp
GITHUB_TOKEN=your_github_token \
MCP_ACCESS_TOKEN=$(openssl rand -hex 32) \
npm run start:http
```

The HTTP server binds to `127.0.0.1:8787` by default so you can put it cleanly behind Caddy or Nginx with HTTPS. See [docs/linux-vps.md](docs/linux-vps.md) for the production `systemd` service, reverse proxy configs, and hardening steps.

Once connected in any mode, call `get_me` to confirm it returns your GitHub login.

---

## What your assistant can do (108 tools)

| Category | Tools | Highlights |
| --- | ---: | --- |
| **Repositories and Git** | 21 | Inspect repos, branches, commits, diffs, trees, tags, releases; create repos and branches; commit single files or atomic multi-file pushes; safely delete one file on a PR branch |
| **Pull requests and reviews** | 18 | Read PRs, diffs, files, commits, comments, reviews; create, update, toggle draft, sync branches, submit/discard pending reviews, and merge |
| **Issues, labels, and sub-issues** | 16 | Create, update, and comment on issues; full label management; list, attach, detach, and reorder sub-issues |
| **Actions and statuses** | 18 | Inspect commit statuses, check runs, workflows, compact CI failure summaries, full job logs, re-run failed jobs, enable/disable workflows, and safely manage non-secret repository Actions variables |
| **Repository administration** | 15 | Inspect and configure rulesets and classic branch protection and PR creation/merge policies, check collaborator access, and manage invitations |
| **GitHub Apps and installations** | 4 | List installed GitHub Apps and their accessible repositories, and add or remove individual repositories on selected-repo installations |
| **Discussions** | 8 | Browse GraphQL categories, discussions, and comments; post, edit, delete, and mark accepted answers |
| **Search** | 7 | Search code, commits, issues, pull requests, repositories, users, and organizations |

Browse the complete list with read/write annotations and safety rules in [docs/tools.md](docs/tools.md). Editing `.github/workflows/` requires the token's [separate workflow-write permission](docs/configuration.md#github-token-permissions).

---

## Documentation

* [Installation overview](INSTALL.md): Side-by-side summary of all three setup paths
* [Local stdio setup](docs/local-stdio.md): Running locally with Cursor, Claude Desktop, and Claude Code
* [Cloudflare Workers setup](docs/cloudflare-workers.md): Serverless deployment with Wrangler and Worker secrets
* [Linux VPS setup](docs/linux-vps.md): Self-hosting with Node.js, `systemd`, Caddy, and Nginx
* [Configuration and security](docs/configuration.md): Environment variables, GitHub token scopes, and the auth model
* [Protect a repository](docs/repository-administration.md): Set up review and CI rules, collaborator access, and GitHub App access
* [Tool reference](docs/tools.md): All 108 tools by category and built-in safety defaults

---

## Testing

```bash
npm test
```

The test suite runs against a local mock GitHub API and covers the stdio server, the Cloudflare Worker handler, and the Node.js HTTP server without touching live GitHub.

---

## Part of a self-hosted MCP suite

* **GitHub Toolkit MCP** (you are here): Full GitHub workflows for your assistant, 108 tools, zero dependencies.
* [Shared Memory MCP](https://github.com/Anton4ikk/shared-memory-storage): A shared notebook and file store, so agents can hand off work to each other.
* [iCloud Mail MCP](https://github.com/Anton4ikk/icloud-mail-mcp): Read, search, and send iCloud Mail from your assistant with an app-specific password.

All three run on your own infrastructure, speak the same MCP transports, and protect remote endpoints with Bearer tokens.

---

## Credits

* [GitHub MCP Server](https://github.com/github/github-mcp-server), whose tool naming inspired many of the tool names here.
* [Model Context Protocol specification](https://modelcontextprotocol.io/specification/2025-11-25) for stdio and Streamable HTTP transports.
* [GitHub REST API](https://docs.github.com/en/rest) and [GitHub GraphQL API](https://docs.github.com/en/graphql).

## Issues and license

Open bug reports and feature requests in the [issue tracker](https://github.com/Anton4ikk/github-toolkit-mcp/issues).

Licensed under the [GNU Affero General Public License v3.0](LICENSE), copyright (c) 2026 Anton Bazhenov.
