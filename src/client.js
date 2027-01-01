const API_VERSION = "2022-11-28";
const USER_AGENT = "github-toolkit-mcp/2.4.0";

export class GitHubError extends Error {
  constructor(message, status, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export class InputError extends Error {}

function resolveApiBase(env) {
  const raw = env.GITHUB_API_URL;
  if (!raw) return "https://api.github.com";
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("GITHUB_API_URL is not a valid URL");
  }
  const local = ["localhost", "127.0.0.1", "[::1]", "::1"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) {
    throw new Error("GITHUB_API_URL must use https, or http on localhost for testing");
  }
  return raw.replace(/\/+$/, "");
}

function writesWorkflow(method, path, body) {
  if (method === "PUT" && /^\/repos\/[^/]+\/[^/]+\/contents\/\.github\/workflows\//.test(path)) {
    return true;
  }
  if (method === "POST" && path.endsWith("/git/trees") &&
      Array.isArray(body?.tree) && body.tree.some((entry) => entry.path?.startsWith(".github/workflows/"))) return true;
  return method === "POST" && path === "/graphql" &&
    Array.isArray(body?.variables?.input?.fileChanges?.deletions) &&
    body.variables.input.fileChanges.deletions.some((entry) => entry.path?.startsWith(".github/workflows/"));
}

function togglesWorkflow(method, path) {
  return method === "PUT" && /^\/repos\/[^/]+\/[^/]+\/actions\/workflows\/[^/]+\/(disable|enable)$/.test(path);
}

function dispatchEndpoint(method, path) {
  return method === "POST" && /^\/repos\/[^/]+\/[^/]+\/actions\/workflows\/[^/]+\/dispatches$/.test(path);
}

function rerunsWorkflow(method, path) {
  return method === "POST" && /^\/repos\/[^/]+\/[^/]+\/actions\/runs\/\d+\/rerun-failed-jobs$/.test(path);
}

function administrationEndpoint(method, path) {
  if (method === "PATCH" && /^\/repos\/[^/]+\/[^/]+$/.test(path)) return true;
  return /^\/repos\/[^/]+\/[^/]+\/(?:rulesets(?:\/|$)|rules\/branches\/|branches\/[^/]+\/protection(?:\/|$)|collaborators\/[^/]+(?:\/|$)|invitations(?:\/|$))/.test(path);
}

function variableEndpoint(path) {
  return /^\/repos\/[^/]+\/[^/]+\/actions\/variables(?:\/[^/]+)?$/.test(path);
}

function modifiesInstallationRepo(method, path) {
  return (method === "PUT" || method === "DELETE") && /^\/user\/installations\/\d+\/repositories\/\d+$/.test(path);
}

export function createClient(env = globalThis.process?.env || {}) {
  const base = resolveApiBase(env);
  let cachedLogin = null;

  function token() {
    const value = env.GITHUB_TOKEN || env.GITHUB_PERSONAL_ACCESS_TOKEN;
    if (!value) {
      throw new GitHubError("No GitHub token found. Set GITHUB_TOKEN in the environment of the MCP server.");
    }
    return value;
  }

  async function request(method, path, { body, query, allow404 = false, accept, raw = false, apiVersion = API_VERSION } = {}) {
    const url = new URL(base + path);
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
      }
    }
    let res;
    try {
      res = await fetch(url, {
        method,
        headers: {
          Accept: accept || "application/vnd.github+json",
          Authorization: "Bearer " + token(),
          "X-GitHub-Api-Version": apiVersion,
          "User-Agent": USER_AGENT,
          ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch (err) {
      throw new GitHubError(
        "Could not reach the GitHub API: " + (err && err.cause && err.cause.code ? err.cause.code : err.message)
      );
    }
    if (res.status === 404 && allow404) return null;
    const text = await res.text();
    if (!res.ok) {
      let data = null;
      if (text) {
        try {
          data = JSON.parse(text);
        } catch {
          data = text;
        }
      }
      const msg = data && typeof data === "object" && data.message ? data.message : res.statusText;
      const extra =
        data && typeof data === "object" && Array.isArray(data.errors)
          ? " (" +
            data.errors
              .map((e) => (typeof e === "string" ? e : e.message || [e.resource, e.field, e.code].filter(Boolean).join(" ")))
              .join("; ") +
            ")"
          : "";
      let hint = "";
      if (res.status === 401) hint = " The token is invalid, expired or revoked.";
      if (res.status === 403 && res.headers.get("x-ratelimit-remaining") === "0") hint = " The API rate limit is exhausted.";
      else if (res.status === 403 && variableEndpoint(path)) {
        const access = method === "GET" ? "Read (or Read and write)" : "Read and write";
        hint = " For repository Actions variables, check GITHUB_TOKEN: a fine-grained PAT needs Variables (" + access + "); a classic PAT needs repo scope.";
      } else if (res.status === 403 && writesWorkflow(method, path, body)) {
        hint = " For writes to .github/workflows/, check GITHUB_TOKEN: a fine-grained PAT needs Contents and Workflows (both Read and write); a classic PAT needs the workflow scope in addition to repository access.";
      } else if (res.status === 403 && togglesWorkflow(method, path)) {
        hint = " For enabling or disabling Actions workflows, check GITHUB_TOKEN: a fine-grained PAT needs Actions (Read and write); a classic PAT needs the repo scope.";
      } else if (res.status === 403 && dispatchEndpoint(method, path)) {
        hint = " For manually dispatching workflows, check GITHUB_TOKEN: a fine-grained PAT needs Actions (Read and write); a classic PAT needs the repo scope.";
      } else if (res.status === 403 && rerunsWorkflow(method, path)) {
        hint = " For re-running failed jobs, check GITHUB_TOKEN: a fine-grained PAT needs Actions (Read and write); a classic PAT needs the repo scope.";
      } else if (res.status === 403 && modifiesInstallationRepo(method, path)) {
        hint = " For changing GitHub App installation repository access, check GITHUB_TOKEN: a fine-grained PAT needs 'GitHub App installation repository access' (Read and write); a classic PAT needs the repo scope.";
      } else if ([403, 404, 422].includes(res.status) && administrationEndpoint(method, path)) {
        const access = method === "GET" ? "Read (or Read and write)" : "Read and write";
        hint = " Check repository ownership, the endpoint-specific GitHub token permissions (Administration: " + access + " for protection and access management), and plan eligibility (private repository branch rules and protection require Pro or Team). No plan or permission changes are made automatically.";
      } else if (res.status === 403) hint = " The token may lack the required permission for this repository.";
      // Variable API errors can echo input values. Even though variables
      // are not secrets, do not expose them from mutation/error responses.
      if (variableEndpoint(path) || dispatchEndpoint(method, path)) {
        throw new GitHubError("GitHub API " + method + " " + path + " failed with " + res.status + "." + hint, res.status);
      }
      throw new GitHubError("GitHub API " + method + " " + path + " failed with " + res.status + ": " + msg + extra + "." + hint, res.status, data);
    }
    if (raw) return text;
    if (res.status === 204 || !text) return null;
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }

  async function graphql(query, variables = {}) {
    const res = await request("POST", "/graphql", { body: { query, variables } });
    if (res && Array.isArray(res.errors) && res.errors.length > 0) {
      const msg = res.errors.map((e) => e.message).join("; ");
      const denied = res.errors.some((e) => e.type === "FORBIDDEN" || /resource not accessible|permission|forbidden/i.test(e.message || ""));
      const hint = denied && writesWorkflow("POST", "/graphql", { variables })
        ? " For deleting .github/workflows/ files, check Contents and Workflows (both Read and write) on a fine-grained PAT, or workflow scope on a classic PAT."
        : "";
      throw new GitHubError("GitHub GraphQL error: " + msg + hint, 200, res.errors);
    }
    return res && res.data;
  }

  async function login() {
    if (!cachedLogin) {
      const me = await request("GET", "/user");
      cachedLogin = me.login;
    }
    return cachedLogin;
  }

  return { request, graphql, login, base };
}

const NAME_RE = /^[A-Za-z0-9._-]{1,100}$/;

export function checkRepoName(name) {
  if (typeof name !== "string" || !NAME_RE.test(name) || name === "." || name === "..") {
    throw new InputError("repo must be a repository name using letters, digits, '.', '_' or '-'");
  }
  return name;
}

export function checkOwner(owner) {
  if (typeof owner !== "string" || !NAME_RE.test(owner) || owner === "." || owner === "..") {
    throw new InputError("owner is not a valid account name");
  }
  return owner;
}

export function checkBranch(branch) {
  if (typeof branch !== "string" || branch.length === 0 || branch.length > 250) {
    throw new InputError("branch must be a non-empty branch name");
  }
  const bad =
    /[\s~^:?*\[\\\x00-\x1f\x7f]/.test(branch) ||
    branch.includes("..") ||
    branch.includes("@{") ||
    branch.startsWith("/") ||
    branch.endsWith("/") ||
    branch.startsWith(".") ||
    branch.endsWith(".") ||
    branch.endsWith(".lock") ||
    branch.includes("//") ||
    branch.split("/").some((part) => part.startsWith(".") || part.endsWith(".lock"));
  if (bad) throw new InputError("branch '" + branch + "' is not a valid branch name");
  return branch;
}

export function checkPath(path) {
  if (typeof path !== "string" || path.length === 0) throw new InputError("path must be a non-empty file path");
  if (path.startsWith("/") || path.includes("\\") || /[\x00-\x1f]/.test(path)) {
    throw new InputError("path '" + path + "' must be relative and use forward slashes");
  }
  const parts = path.split("/");
  if (parts.some((p) => p === "" || p === "." || p === "..")) {
    throw new InputError("path '" + path + "' must not contain empty, '.' or '..' segments");
  }
  if (parts[0].toLowerCase() === ".git") throw new InputError("writing inside .git is not allowed");
  return parts.map(encodeURIComponent).join("/");
}

export function encodeSegments(ref) {
  return String(ref).split("/").map(encodeURIComponent).join("/");
}

export function checkNonEmpty(value, name) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new InputError(name + " must be a non-empty string");
  }
  return value;
}

export function checkInt(value, name) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    throw new InputError(name + " must be a positive integer");
  }
  return value;
}

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder("utf-8", { fatal: false, ignoreBOM: true });
const utf8StrictDecoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

export function utf8ToBytes(str) {
  return utf8Encoder.encode(str);
}

export function bytesToUtf8(bytes, { fatal = false } = {}) {
  return (fatal ? utf8StrictDecoder : utf8Decoder).decode(bytes);
}

export function bytesToBase64(bytes) {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

export function base64ToBytes(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

export function toBase64(content, encoding, label) {
  if (typeof content !== "string") throw new InputError(label + " must be a string");
  if (encoding === undefined || encoding === "utf-8" || encoding === "utf8") {
    return bytesToBase64(utf8ToBytes(content));
  }
  if (encoding === "base64") {
    const clean = content.replace(/\s+/g, "");
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean) || clean.length % 4 !== 0) {
      throw new InputError(label + " is not valid base64");
    }
    return clean;
  }
  throw new InputError("encoding must be 'utf-8' or 'base64'");
}

export async function resolveRepo(client, args, { write }) {
  const repo = checkRepoName(args.repo);
  let owner = args.owner;
  let me = null;
  if (write || owner === undefined || owner === null || owner === "") {
    me = await client.login();
  }
  owner = owner === undefined || owner === null || owner === "" ? me : checkOwner(String(owner));
  if (write && owner.toLowerCase() !== me.toLowerCase()) {
    throw new InputError(
      "Refusing to write to " + owner + "/" + repo + ": this server only writes to repositories owned by " + me + "."
    );
  }
  return { owner, repo, me, root: "/repos/" + owner + "/" + repo };
}

export const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };
export const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true };
export const DESTRUCTIVE = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true };

export const OWNER_PROP = { type: "string", description: "Repository owner. Defaults to the authenticated account." };
export const REPO_PROP = { type: "string", description: "Repository name" };
export const PAGE_PROPS = {
  per_page: { type: "integer", minimum: 1, maximum: 100, description: "Results per page" },
  page: { type: "integer", minimum: 1, description: "Page number" },
};
