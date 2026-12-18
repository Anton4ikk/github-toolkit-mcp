# GitHub Toolkit MCP

[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)
[![Node.js >=18.17](https://img.shields.io/badge/node-%3E%3D18.17-brightgreen.svg)](#requirements)
[![Tools: 78](https://img.shields.io/badge/tools-78-informational.svg)](#tools-78-total)
[![Dependencies: 0](https://img.shields.io/badge/dependencies-0-success.svg)](#dependencies)

A zero-dependency [Model Context Protocol (MCP)](https://modelcontextprotocol.io) server that gives AI assistants full read and write access to GitHub using your own personal access token. Run it **locally over stdio** or deploy it **in the cloud on Cloudflare Workers** over HTTPS.

---

## What is this?

MCP (Model Context Protocol) is an open standard that lets AI assistants like Claude Code, Cursor, and other MCP-compatible clients call external tools.

Built-in and hosted GitHub integrations often stop at read-only access or block everyday repository operations behind extra prompts and limits. **GitHub Toolkit MCP** lets you connect your own GitHub fine-grained personal access token and work directly with repositories, branches, multi-file commits, pull requests, code reviews, issues, labels, sub-issues, GitHub Actions, discussions, and search.

One codebase, 78 tools, zero runtime dependencies, and two ways to connect:

| Mode | Transport | Best for | Where tokens live |
| --- | --- | --- | --- |
| **Local** (`src/index.js`) | stdio | Desktop and CLI clients that can launch local commands | `GITHUB_TOKEN` in local environment |
| **Cloud** (`src/worker.js`) | Streamable HTTP (`POST /mcp`) on Cloudflare Workers | Remote or mobile MCP clients that only connect to an HTTPS URL | `GITHUB_TOKEN` and `MCP_ACCESS_TOKEN` as Worker secrets |

---

## Safety defaults

* **Reads anywhere your token can see.** Any public or private repository your token has access to can be read and searched.
* **Writes stay in your own account.** All write tools check the authenticated GitHub login and refuse to modify repositories owned by anyone else.
* **Explicit merge confirmation.** `merge_pull_request` requires `confirm: true`.
* **No destructive footguns.** There are no tools to delete repositories or force push.
* **Locked-down cloud endpoint.** The Cloudflare Worker requires `Authorization: Bearer <MCP_ACCESS_TOKEN>` on every request and refuses all traffic if `MCP_ACCESS_TOKEN` is not set.

---

## Quick start

Full step-by-step instructions for both modes are in [INSTALL.md](INSTALL.md).

### Option 1: Run locally (stdio)

```bash
export GITHUB_TOKEN=your_github_token
node src/index.js
```

Point your local MCP client to `node /path/to/github-toolkit-mcp/src/index.js` (or `run-stdio.sh`) with `GITHUB_TOKEN` set in its environment.

### Option 2: Deploy to Cloudflare Workers (HTTP)

```bash
npx wrangler login
npx wrangler deploy
npx wrangler secret put GITHUB_TOKEN
npx wrangler secret put MCP_ACCESS_TOKEN
```

Then connect your remote MCP client to:

* **Endpoint:** `https://<your-worker>.workers.dev/mcp`
* **Header:** `Authorization: Bearer <your MCP_ACCESS_TOKEN>`

Once connected in either mode, call `get_me` to confirm it returns your GitHub login.

---

## Tools (78 total)

| Category | Count | What you can do |
| --- | ---: | --- |
| **Repositories and Git** | 20 | Inspect repos, branches, commits, diffs, trees, tags, releases, collaborators; create repos and branches; commit single or multiple files |
| **Pull requests and reviews** | 18 | List and inspect PRs, diffs, files, commits, comments, and reviews; create, update, mark draft, update branch, review, and merge PRs |
| **Issues, labels, and sub-issues** | 16 | Create, update, and comment on issues; manage repository labels; list, add, remove, and reorder sub-issues |
| **Actions and statuses** | 9 | Check commit statuses and check runs; list workflows, runs, and jobs; fetch job logs with optional tail byte limit |
| **Discussions** | 8 | List categories, discussions, and comments; add, edit, delete comments; mark a comment as the answer |
| **Search** | 7 | Search code, commits, issues, pull requests, repositories, users, and organizations |

<details>
<summary>Full list of all 78 tool names</summary>

* **Repositories and Git (20):** `get_me`, `list_my_repositories`, `get_repository`, `create_repository`, `list_branches`, `get_branch`, `create_branch`, `list_commits`, `get_commit`, `compare_commits`, `get_file_contents`, `create_or_update_file`, `push_files`, `get_git_tree`, `list_tags`, `get_tag`, `list_releases`, `get_latest_release`, `get_release_by_tag`, `list_repository_collaborators`
* **Pull requests and reviews (18):** `list_pull_requests`, `get_pull_request`, `get_pull_request_diff`, `list_pull_request_files`, `list_pull_request_commits`, `list_pull_request_comments`, `list_pull_request_review_comments`, `list_pull_request_reviews`, `create_pull_request`, `update_pull_request`, `set_pull_request_draft`, `update_pull_request_branch`, `merge_pull_request`, `create_pull_request_review`, `reply_to_pull_request_review_comment`, `add_comment_to_pending_review`, `submit_pending_pull_request_review`, `delete_pending_pull_request_review`
* **Issues, labels, and sub-issues (16):** `list_issues`, `get_issue`, `create_issue`, `update_issue`, `list_issue_comments`, `get_issue_comment`, `add_issue_comment`, `list_labels`, `get_label`, `create_label`, `update_label`, `delete_label`, `list_sub_issues`, `add_sub_issue`, `remove_sub_issue`, `reprioritize_sub_issue`
* **Actions and statuses (9):** `get_commit_combined_status`, `list_check_runs_for_ref`, `list_workflows`, `get_workflow`, `list_workflow_runs`, `get_workflow_run`, `list_workflow_run_jobs`, `get_job`, `get_job_logs`
* **Discussions (8):** `list_discussion_categories`, `list_discussions`, `get_discussion`, `get_discussion_comments`, `add_discussion_comment`, `update_discussion_comment`, `delete_discussion_comment`, `mark_discussion_comment_as_answer`
* **Search (7):** `search_code`, `search_commits`, `search_issues`, `search_pull_requests`, `search_repositories`, `search_users`, `search_orgs`

</details>

---

## Requirements

* **Node.js 18.17 or newer** (for running locally, running tests, or deploying with Wrangler)
* **A GitHub personal access token** (fine-grained recommended) with the permissions you want to use:
  * **Contents** (read and write) for files, branches, and commits
  * **Pull requests** (read and write) for creating, updating, reviewing, and merging PRs
  * **Issues** (read and write) for issues, comments, labels, and sub-issues
  * **Discussions** (read and write) for repository discussions
  * **Actions** (read) for workflows, runs, jobs, and logs

No extra permissions are required unless you want to create new repositories with `create_repository`.

---

## Configuration

| Variable / Secret | Mode | Purpose |
| --- | --- | --- |
| `GITHUB_TOKEN` | Local & Cloud | Your GitHub personal access token. Required for any tool call. |
| `GITHUB_PERSONAL_ACCESS_TOKEN` | Local & Cloud | Fallback variable used if `GITHUB_TOKEN` is not set. |
| `MCP_ACCESS_TOKEN` | Cloud only | Bearer token required in `Authorization: Bearer <token>` to call `POST /mcp`. Requests are refused if not set. |
| `GITHUB_API_URL` | Local & Cloud | API base URL. Defaults to `https://api.github.com`. Useful for GitHub Enterprise Server or local tests. Plain `http` is accepted only for localhost. |

---

## Tests

```bash
npm test
```

The test suite exercises both the local stdio server and the Cloudflare Worker HTTP handler against a local mock of the GitHub API. It does not contact live GitHub.

---

## Issues

Bug reports and feature requests can be opened in the [issue tracker](https://github.com/Anton4ikk/github-toolkit-mcp/issues).

## Credits

* [GitHub MCP Server](https://github.com/github/github-mcp-server), GitHub's official MCP server, whose tool naming inspired many of the tool names here.
* [Model Context Protocol specification](https://modelcontextprotocol.io/specification/2025-11-25), in particular the [stdio and Streamable HTTP transports](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) and [tools](https://modelcontextprotocol.io/specification/2025-11-25/server/tools).
* [GitHub REST API](https://docs.github.com/en/rest) and [GitHub GraphQL API](https://docs.github.com/en/graphql).

## Dependencies

None. The server (both stdio and Cloudflare Worker entry points) and the test suite use only built-in Node.js and Web Standard APIs.

## License

[GNU Affero General Public License v3.0](LICENSE), copyright (c) 2026 Anton Bazhenov.
