# Configuration and Security

## Environment variables

| Variable / Secret | Modes | Default | Purpose |
| --- | --- | --- | --- |
| `GITHUB_TOKEN` | All | (required) | Your GitHub personal access token. Required for every GitHub API call. |
| `GITHUB_PERSONAL_ACCESS_TOKEN` | All | (none) | Fallback variable checked when `GITHUB_TOKEN` is not set. |
| `MCP_ACCESS_TOKEN` | Workers & VPS HTTP | (required) | Bearer token required in `Authorization: Bearer <token>` on `POST /mcp`. Both HTTP runtimes refuse to serve traffic if this is missing. |
| `HOST` | VPS HTTP (`src/http.js`) | `127.0.0.1` | Bind address for the Node.js HTTP server. Keep loopback when running behind Caddy or Nginx. |
| `PORT` | VPS HTTP (`src/http.js`) | `8787` | Listening port for the Node.js HTTP server (`0` to `65535`). |
| `MAX_BODY_BYTES` | VPS HTTP (`src/http.js`) | `10485760` (10 MB) | Maximum accepted HTTP request body size before returning HTTP `413`. |
| `GITHUB_API_URL` | All | `https://api.github.com` | Base URL for GitHub API requests. Useful for GitHub Enterprise Server or local tests. Plain `http://` is accepted only for localhost (`localhost`, `127.0.0.1`, `::1`). |

---

## GitHub token permissions

A **fine-grained personal access token** is recommended so you can scope access to specific repositories and only the permissions you need.

| Permission | Access level | Needed for |
| --- | --- | --- |
| **Contents** | Read and write | Reading files, creating branches, `create_or_update_file`, `push_files`, `delete_file`, tags, and releases |
| **Pull requests** | Read and write | Reading, creating, updating, reviewing, and merging PRs |
| **Issues** | Read and write | Reading, creating, updating, commenting on issues, labels, and sub-issues |
| **Discussions** | Read and write | Reading and participating in GraphQL Discussions |
| **Actions** | Read (or Read and write) | Listing workflows, runs, jobs, and downloading job logs; grant **Read and write** to use `disable_workflow`, `enable_workflow`, `rerun_failed_jobs` and `dispatch_workflow` |
| **Variables** | Read (or Read and write) (optional) | Repository-level Actions Variables: listing/reading requires Read; creating/updating requires Read and write. Separate from Actions, Workflows, Environments and Secrets permissions. |
| **GitHub App installation repository access** | Read and write (optional) | Listing user installations/repositories and adding or removing a repository from a `selected`-repo GitHub App installation (classic PATs use the `repo` scope) |
| **Workflows** | Read and write (optional) | Creating, updating, or deleting files under `.github/workflows/` with `create_or_update_file`, `push_files`, or `delete_file`; grant alongside **Contents: Read and write** only on repositories that need workflow edits |
| **Administration** | Read and write (optional) | Repository ruleset writes, classic branch protection, PR policy changes, collaborator invitations and removal. Grant only to repositories you want to administer. Read-only inspection may require Administration: Read; ruleset reads can use Metadata. |
| **Metadata** | Read | Automatically included by GitHub on fine-grained tokens |

If you want to create new repositories with `create_repository`, your token must also allow repository creation on your account (for example a classic PAT with `repo` scope, or an account-scoped fine-grained token where supported).

**Check runs and check suites.** Fine-grained personal access tokens do not offer a **Checks** permission, so there is no such permission to grant. `list_check_runs_for_ref` and `list_check_suites_for_ref` read check runs and check suites. Classic personal access tokens need the `repo` scope to read them in a private repository. [GitHub's list of fine-grained token permissions](https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens).

**Workflow file writes.** Actions access is distinct from Workflows access. A tool can be available in MCP even if GitHub rejects the underlying write. A `403 Resource not accessible by personal access token` while editing `.github/workflows/` can indicate missing Workflows permission, even when ordinary file commits succeed. For classic PATs, add the `workflow` scope in addition to the repository scope (`repo` for private repository access). [GitHub's permission requirements](https://docs.github.com/en/rest/repos/contents#create-or-update-file-contents).

**Actions variables.** In GitHub, edit the fine-grained PAT under **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Repository permissions → Variables**, and grant **Read and write** for the selected repositories you intend to change. Metadata: Read is automatic; adding Actions, Administration, Secrets, Workflows or Environments permission is not necessary for repository variables. Classic PATs require the `repo` scope. See the [GitHub REST API permissions for repository variables](https://docs.github.com/en/rest/actions/variables#create-a-repository-variable). Only non-sensitive configuration belongs here: variables are readable by workflows and are not masked like Secrets. The Toolkit does not modify token permissions or environment/organization variables.

Apply any replacement PAT to the server's `GITHUB_TOKEN` through its secret store or private environment configuration, not to the client's `MCP_ACCESS_TOKEN`. Never paste either token into a chat. See [Worker secret rotation](cloudflare-workers.md#rotating-secrets) for Cloudflare deployments.

Read-only usage: if you only want read access, grant **Read-only** permissions on the GitHub token. All write calls will fail cleanly at GitHub's API boundary.

---

For Pro/Team eligibility and a safe setup sequence, see [repository administration](repository-administration.md). No paid plan or token permissions are changed automatically.

## Authentication and security model

### Remote HTTP endpoints (`src/worker.js` and `src/http.js`)

* **Fail closed:** If `MCP_ACCESS_TOKEN` is missing or blank, the Cloudflare Worker returns HTTP `500` on every request and `src/http.js` exits immediately at startup.
* **Constant-time Bearer verification:** Incoming `Authorization: Bearer <token>` headers are hashed with SHA-256 and compared in constant time before any JSON-RPC body is parsed or dispatched.
* **Strict routing and methods:** Only `POST /mcp` is accepted. Other paths return `404`; other HTTP methods on `/mcp` return `405` with `Allow: POST`.
* **Separate credentials:** `MCP_ACCESS_TOKEN` authenticates your MCP client to your server, while `GITHUB_TOKEN` authenticates your server to GitHub. Rotating `MCP_ACCESS_TOKEN` does not require revoking `GITHUB_TOKEN`.

### Tool-level safety guardrails

* **Owner-scoped writes:** Every write tool checks the authenticated user login from GitHub (`get_me`) and refuses to modify repositories owned by any other user or organization.
* **Explicit confirmation:** merges, all repository administration writes, all Actions variable writes, manual workflow dispatches, and both addition and removal of App repository access reject requests unless `confirm: true` is passed. Administrators must review the exact change. Ruleset and legacy protection updates/deletion and Actions variable updates use a current snapshot; this detects changes observed before the write, but is not an atomic GitHub compare-and-set.
* **Scope:** administration writes verify the actual personal repository owner. App access changes verify both installation account and repository ID. The server cannot distinguish a human from an assistant using the same owner PAT.
* **No destructive repository tools:** There are no tools to delete repositories, delete branches, or force push.
* **Input validation:** File paths reject traversal segments (`..`) and invalid branch refs before calling GitHub.
* **No secret echoing:** Error messages and logs never print `GITHUB_TOKEN` or `MCP_ACCESS_TOKEN`.

### Single-user scope

Both remote HTTP setups are designed for single-user personal use (one `GITHUB_TOKEN` per server instance). If multiple people need to share one hosted server with their own GitHub accounts, put per-user OAuth in front of the server instead of sharing a single token.

## Related docs

* [Local stdio setup](local-stdio.md)
* [Cloudflare Workers setup](cloudflare-workers.md)
* [Linux VPS setup](linux-vps.md)
* [Tool reference](tools.md)

**Manual workflow dispatch.** Grant repository **Actions: Read and write** and keep **Contents: Read** for the selected repository (used to verify the target ref). Classic PATs require `repo`. No additional Workflows or Secrets permissions are necessary to trigger an existing workflow. See [GitHub REST API](https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event).
