import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { createMockGitHub } from "./mock-github.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const serverPath = path.join(here, "..", "src", "index.js");

const mock = createMockGitHub();
let apiUrl;
let child;
let nextId = 1;
const pending = new Map();
let buffer = "";
const stdoutLines = [];
let stderr = "";

function startServer(env) {
  const proc = spawn(process.execPath, [serverPath], { env: { PATH: process.env.PATH, ...env }, stdio: ["pipe", "pipe", "pipe"] });
  proc.stderr.on("data", (d) => (stderr += d.toString()));
  return proc;
}

function request(method, params) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    setTimeout(() => reject(new Error("timeout waiting for " + method)), 10000).unref();
  });
}

async function call(name, args = {}) {
  const res = await request("tools/call", { name, arguments: args });
  assert.ok(res.result, "expected result, got " + JSON.stringify(res));
  const text = res.result.content[0].text;
  let value = text;
  try {
    value = JSON.parse(text);
  } catch {}
  return { isError: res.result.isError === true, value, text };
}

before(async () => {
  apiUrl = await mock.listen();
  mock.addRepo("Anton4ikk", "antonbazhenov", {
    files: { "README.md": "# site\n", "getsert/app.js": "old app\n", "getsert/index.html": "<html></html>\n", "getsert/styles.css": "body{}\n", "other.txt": "keep me\n" },
  });
  mock.addRepo("Anton4ikk", "empty-repo", {});
  mock.addRepo("someone-else", "theirs", { files: { "a.txt": "a\n" } });

  child = startServer({ GITHUB_TOKEN: "test-token", GITHUB_API_URL: apiUrl });
  child.stdout.on("data", (d) => {
    buffer += d.toString();
    let i;
    while ((i = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, i);
      buffer = buffer.slice(i + 1);
      if (!line.trim()) continue;
      stdoutLines.push(line);
      const msg = JSON.parse(line);
      const p = pending.get(msg.id);
      if (p) {
        pending.delete(msg.id);
        p.resolve(msg);
      }
    }
  });
});

after(async () => {
  child.stdin.end();
  await mock.close();
});

test("initialize handshake returns server info and tools capability", async () => {
  const res = await request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } });
  assert.equal(res.result.protocolVersion, "2025-06-18");
  assert.equal(res.result.serverInfo.name, "github-toolkit-mcp");
  assert.ok(res.result.capabilities.tools);
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
});

test("unknown protocol version gets the latest supported version", async () => {
  const res = await request("initialize", { protocolVersion: "1999-01-01", capabilities: {}, clientInfo: { name: "test", version: "0" } });
  assert.equal(res.result.protocolVersion, "2025-11-25");
});

test("ping", async () => {
  const res = await request("ping");
  assert.deepEqual(res.result, {});
});

test("tools/list exposes the full toolkit without repository deletion or force push", async () => {
  const res = await request("tools/list");
  const names = res.result.tools.map((t) => t.name);
  assert.equal(names.length, 108);
  for (const expected of [
    "get_me",
    "get_ci_failure_summary",
    "create_branch",
    "create_or_update_file",
    "delete_file",
    "create_repository",
    "get_file_contents",
    "get_repository",
    "list_branches",
    "list_my_repositories",
    "push_files",
    "create_pull_request",
    "update_pull_request",
    "list_pull_requests",
    "get_pull_request",
    "merge_pull_request",
    "create_issue",
    "update_issue",
    "add_issue_comment",
    "search_repositories",
    "search_pull_requests",
    "list_check_suites_for_ref",
    "disable_workflow",
    "enable_workflow",
    "rerun_failed_jobs",
    "dispatch_workflow",
    "list_repository_variables",
    "get_repository_variable",
    "create_repository_variable",
    "update_repository_variable",
    "list_user_installations",
    "list_installation_repositories",
    "add_repository_to_installation",
    "remove_repository_from_installation",
  ]) {
    assert.ok(names.includes(expected), "missing tool " + expected);
  }
  for (const t of res.result.tools) {
    assert.equal(t.inputSchema.type, "object");
    assert.doesNotMatch(t.name, /delete_repository|force_push/);
  }
});

test("unknown method and unknown tool return JSON-RPC errors", async () => {
  const a = await request("resources/list");
  assert.equal(a.error.code, -32601);
  const b = await request("tools/call", { name: "delete_repository", arguments: {} });
  assert.equal(b.error.code, -32602);
});

test("get_me", async () => {
  const r = await call("get_me");
  assert.equal(r.value.login, "Anton4ikk");
});

test("get_file_contents returns content and sha", async () => {
  const r = await call("get_file_contents", { repo: "antonbazhenov", path: "getsert/app.js", ref: "main" });
  assert.equal(r.value.content, "old app\n");
  assert.match(r.value.sha, /^[0-9a-f]{40}$/);
  const d = await call("get_file_contents", { repo: "antonbazhenov", path: "getsert" });
  assert.equal(d.value.type, "dir");
  assert.equal(d.value.entries.length, 3);
});

test("create_branch from default branch, and refuses duplicates", async () => {
  const r = await call("create_branch", { repo: "antonbazhenov", branch: "fix/getsert-trainer" });
  assert.equal(r.isError, false, r.text);
  assert.equal(r.value.from_branch, "main");
  const dup = await call("create_branch", { repo: "antonbazhenov", branch: "fix/getsert-trainer" });
  assert.equal(dup.isError, true);
  const branches = await call("list_branches", { repo: "antonbazhenov" });
  assert.deepEqual(branches.value.map((b) => b.name).sort(), ["fix/getsert-trainer", "main"]);
});

test("push_files commits several files in one commit and keeps the others", async () => {
  const before = mock.repo("Anton4ikk", "antonbazhenov").refs.get("fix/getsert-trainer");
  const r = await call("push_files", {
    repo: "antonbazhenov",
    branch: "fix/getsert-trainer",
    message: "GetSert: remove QA Tools and Resume links, confirm answers with a button, English only",
    files: [
      { path: "getsert/app.js", content: "new app\n" },
      { path: "getsert/index.html", content: "<html>new</html>\n" },
      { path: "getsert/styles.css", content: "body{color:red}\n" },
      { path: "docs/new.md", content: "added\n" },
    ],
  });
  assert.equal(r.isError, false, r.text);
  assert.equal(r.value.parent_sha, before);
  const files = mock.filesOn("Anton4ikk", "antonbazhenov", "fix/getsert-trainer");
  assert.equal(files["getsert/app.js"], "new app\n");
  assert.equal(files["docs/new.md"], "added\n");
  assert.equal(files["other.txt"], "keep me\n");
  assert.equal(files["README.md"], "# site\n");
  const commit = mock.repo("Anton4ikk", "antonbazhenov").commits.get(r.value.commit_sha);
  assert.deepEqual(commit.parents, [before]);
  assert.deepEqual(mock.filesOn("Anton4ikk", "antonbazhenov", "main")["getsert/app.js"], "old app\n");
  const patches = mock.state.requests.filter((q) => q.method === "PATCH");
  assert.ok(patches.length > 0);
  for (const q of patches) assert.equal(q.body.force, false);
});

test("push_files refuses a missing branch and duplicate paths", async () => {
  const a = await call("push_files", { repo: "antonbazhenov", branch: "nope", message: "x", files: [{ path: "a", content: "b" }] });
  assert.equal(a.isError, true);
  assert.match(a.text, /does not exist/);
  const b = await call("push_files", { repo: "antonbazhenov", branch: "main", message: "x", files: [{ path: "a", content: "b" }, { path: "a", content: "c" }] });
  assert.equal(b.isError, true);
});

test("create_or_update_file creates a new file", async () => {
  const r = await call("create_or_update_file", { repo: "antonbazhenov", branch: "fix/getsert-trainer", path: "notes/todo.txt", content: "one\n", message: "Add notes" });
  assert.equal(r.isError, false, r.text);
  assert.equal(mock.filesOn("Anton4ikk", "antonbazhenov", "fix/getsert-trainer")["notes/todo.txt"], "one\n");
});

test("create_or_update_file requires the sha to replace a file, then updates it", async () => {
  const noSha = await call("create_or_update_file", { repo: "antonbazhenov", branch: "fix/getsert-trainer", path: "notes/todo.txt", content: "two\n", message: "Update notes" });
  assert.equal(noSha.isError, true);
  assert.match(noSha.text, /already exists/);
  const cur = await call("get_file_contents", { repo: "antonbazhenov", path: "notes/todo.txt", ref: "fix/getsert-trainer" });
  const ok = await call("create_or_update_file", { repo: "antonbazhenov", branch: "fix/getsert-trainer", path: "notes/todo.txt", content: "two\n", message: "Update notes", sha: cur.value.sha });
  assert.equal(ok.isError, false, ok.text);
  assert.equal(mock.filesOn("Anton4ikk", "antonbazhenov", "fix/getsert-trainer")["notes/todo.txt"], "two\n");
});

test("delete_file commits exactly one removal, never reads the blob, and preserves main and sibling files", async () => {
  const repo = "delete-test";
  const branch = "fix/remove-generated";
  const target = "nginx/generated.conf";
  const state = mock.addRepo("Anton4ikk", repo, {
    files: { [target]: "private placeholder", "nginx/template.conf": "template", "README.md": "keep" },
    branches: ["main", branch],
  });
  const expected_head_sha = state.refs.get(branch);
  const sha = state.trees.get(state.commits.get(expected_head_sha).tree).get(target).sha;
  const before = mock.state.requests.length;
  const r = await call("delete_file", {
    repo, branch, path: target, sha, expected_head_sha,
    message: "Stop tracking rendered config\n\nPreserve the live config", confirm: true,
  });
  assert.equal(r.isError, false, r.text);
  assert.equal(r.value.parent_sha, expected_head_sha);
  assert.equal(r.value.deleted_blob_sha, sha);
  assert.deepEqual(mock.filesOn("Anton4ikk", repo, branch), { "nginx/template.conf": "template", "README.md": "keep" });
  assert.equal(mock.filesOn("Anton4ikk", repo, "main")[target], "private placeholder");
  assert.deepEqual(state.commits.get(r.value.commit_sha).parents, [expected_head_sha]);
  const requests = mock.state.requests.slice(before);
  assert.ok(requests.every(q => !q.path.includes("/contents/") && !q.path.includes("/git/blobs/")));
  const writes = requests.filter(q => q.method !== "GET");
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].body.variables.input.fileChanges, { deletions: [{ path: target }] });
  assert.deepEqual(writes[0].body.variables.input.branch, { repositoryNameWithOwner: "Anton4ikk/" + repo, branchName: branch });
  assert.doesNotMatch(r.text, /private placeholder/);
});

test("delete_file requires explicit confirmation, owned repository, non-default branch and fresh exact identifiers", async () => {
  const repo = "delete-refusals";
  const branch = "fix/one";
  const state = mock.addRepo("Anton4ikk", repo, {
    files: { "dir/a.txt": "a", "dir/b.txt": "b", "link": "dir/a.txt", "module": "s" },
    branches: ["main", branch],
  });
  const expected_head_sha = state.refs.get(branch);
  const tree = state.trees.get(state.commits.get(expected_head_sha).tree);
  const sha = tree.get("dir/a.txt").sha;
  tree.get("link").mode = "120000";
  tree.get("module").type = "commit";
  tree.get("module").mode = "160000";
  const args = { repo, branch, path: "dir/a.txt", sha, expected_head_sha, message: "Remove file", confirm: true };
  for (const [overrides, pattern] of [
    [{ confirm: false }, /confirm: true/],
    [{ confirm: "true" }, /confirm: true/],
    [{ owner: "someone-else" }, /only writes to repositories owned/],
    [{ branch: "main" }, /default branch/],
    [{ branch: "missing" }, /Branch does not exist/],
    [{ branch: "refs/heads/main" }, /unqualified/],
    [{ sha: "x" }, /sha must be/],
    [{ expected_head_sha: "1".repeat(40) }, /HEAD changed/],
    [{ sha: "1".repeat(40) }, /blob SHA changed/],
    [{ path: "../outside" }, /relative|segments/],
    [{ path: "dir" }, /regular file/],
    [{ path: "missing.txt" }, /regular file/],
    [{ path: "link", sha: tree.get("link").sha }, /regular file/],
    [{ path: "module", sha: tree.get("module").sha }, /regular file/],
  ]) {
    const n = mock.state.requests.length;
    const r = await call("delete_file", { ...args, ...overrides });
    assert.equal(r.isError, true, r.text);
    assert.match(r.text, pattern);
    assert.ok(mock.state.requests.slice(n).every(q => q.method === "GET"));
    assert.equal(state.refs.get(branch), expected_head_sha);
  }
  mock.state.truncateTrees = true;
  try {
    const r = await call("delete_file", args);
    assert.equal(r.isError, true);
    assert.match(r.text, /Tree is incomplete/);
  } finally { mock.state.truncateTrees = false; }
  assert.equal(state.refs.get(branch), expected_head_sha);
});

test("delete_file atomically refuses a concurrently advanced branch without deleting the file", async () => {
  const repo = "delete-race";
  const branch = "fix/race";
  const state = mock.addRepo("Anton4ikk", repo, { files: { "a.txt": "preserve" }, branches: ["main", branch] });
  const expected_head_sha = state.refs.get(branch);
  const sha = state.trees.get(state.commits.get(expected_head_sha).tree).get("a.txt").sha;
  mock.state.advanceBeforeDelete = true;
  const r = await call("delete_file", { repo, branch, path: "a.txt", sha, expected_head_sha, message: "Remove", confirm: true });
  assert.equal(r.isError, true);
  assert.match(r.text, /Expected head oid does not match/);
  assert.notEqual(state.refs.get(branch), expected_head_sha);
  assert.equal(mock.filesOn("Anton4ikk", repo, branch)["a.txt"], "preserve");
});

test("delete_file reports workflow permission refusal without deleting anything", async () => {
  const repo = "delete-workflow";
  const branch = "fix/workflow";
  const path = ".github/workflows/ci.yml";
  const state = mock.addRepo("Anton4ikk", repo, { files: { [path]: "name: keep" }, branches: ["main", branch] });
  const expected_head_sha = state.refs.get(branch);
  const sha = state.trees.get(state.commits.get(expected_head_sha).tree).get(path).sha;
  mock.state.denyWorkflowWrites = true;
  try {
    const r = await call("delete_file", { repo, branch, path, sha, expected_head_sha, message: "Remove", confirm: true });
    assert.equal(r.isError, true);
    assert.match(r.text, /Contents and Workflows/);
    assert.equal(state.refs.get(branch), expected_head_sha);
    assert.equal(mock.filesOn("Anton4ikk", repo, branch)[path], "name: keep");
  } finally { mock.state.denyWorkflowWrites = false; }
});

test("workflow permission denials explain how to grant the missing scope for both commit tools", async () => {
  const branch = "fix/getsert-trainer";
  const repo = "antonbazhenov";
  const path = ".github/workflows/ci.yml";
  const content = "name: CI\n";
  const message = "Add CI";
  mock.state.denyWorkflowWrites = true;
  try {
    const single = await call("create_or_update_file", { repo, branch, path, content, message });
    const batch = await call("push_files", { repo, branch, message, files: [{ path, content }] });
    for (const result of [single, batch]) {
      assert.equal(result.isError, true);
      assert.match(result.text, /failed with 403: Resource not accessible by personal access token/);
      assert.match(result.text, /fine-grained PAT needs Contents and Workflows/);
      assert.match(result.text, /classic PAT needs the workflow scope/);
      assert.doesNotMatch(result.text, /test-token/);
    }
    assert.equal(mock.filesOn("Anton4ikk", repo, branch)[path], undefined);
  } finally {
    mock.state.denyWorkflowWrites = false;
  }
});

test("binary content via base64 round trip", async () => {
  const bytes = Buffer.from([0, 1, 2, 255, 254, 0, 10]);
  const w = await call("create_or_update_file", { repo: "antonbazhenov", branch: "main", path: "img.bin", content: bytes.toString("base64"), encoding: "base64", message: "Add binary" });
  assert.equal(w.isError, false, w.text);
  const r = await call("get_file_contents", { repo: "antonbazhenov", path: "img.bin", ref: "main" });
  assert.equal(r.value.encoding, "base64");
  assert.deepEqual(Buffer.from(r.value.content, "base64"), bytes);
});

test("create_repository public with description and README", async () => {
  const r = await call("create_repository", { name: "github-toolkit-mcp", visibility: "public", description: "MCP server for GitHub commits", auto_init: true });
  assert.equal(r.isError, false, r.text);
  assert.equal(r.value.full_name, "Anton4ikk/github-toolkit-mcp");
  assert.equal(r.value.private, false);
  assert.equal(mock.filesOn("Anton4ikk", "github-toolkit-mcp", "main")["README.md"], "# github-toolkit-mcp\n");
});

test("create_repository defaults to private", async () => {
  const r = await call("create_repository", { name: "quiet-repo" });
  assert.equal(r.isError, false, r.text);
  assert.equal(r.value.private, true);
  const bad = await call("create_repository", { name: "x", visibility: "internal" });
  assert.equal(bad.isError, true);
});

test("push_files can make the first commit in an empty repository", async () => {
  const r = await call("push_files", { repo: "empty-repo", branch: "main", message: "First commit", files: [{ path: "README.md", content: "# empty\n" }, { path: "LICENSE", content: "MIT\n" }] });
  assert.equal(r.isError, false, r.text);
  assert.ok(r.value.parent_sha);
  assert.deepEqual(mock.filesOn("Anton4ikk", "empty-repo", "main"), { "README.md": "# empty\n", LICENSE: "MIT\n" });
});

test("writes to repositories of other owners are refused", async () => {
  const before = mock.state.requests.length;
  const a = await call("push_files", { owner: "someone-else", repo: "theirs", branch: "main", message: "x", files: [{ path: "a.txt", content: "b" }] });
  assert.equal(a.isError, true);
  assert.match(a.text, /only writes to repositories owned by Anton4ikk/);
  const b = await call("create_or_update_file", { owner: "someone-else", repo: "theirs", branch: "main", path: "b.txt", content: "b", message: "x" });
  assert.equal(b.isError, true);
  const c = await call("create_branch", { owner: "someone-else", repo: "theirs", branch: "x" });
  assert.equal(c.isError, true);
  const writes = mock.state.requests.slice(before).filter((q) => q.method !== "GET");
  assert.equal(writes.length, 0);
  assert.equal(mock.filesOn("someone-else", "theirs", "main")["a.txt"], "a\n");
});

test("path traversal and invalid branch names are rejected", async () => {
  const a = await call("create_or_update_file", { repo: "antonbazhenov", branch: "main", path: "../x", content: "b", message: "x" });
  assert.equal(a.isError, true);
  const b = await call("create_branch", { repo: "antonbazhenov", branch: "bad branch" });
  assert.equal(b.isError, true);
  const c = await call("push_files", { repo: "antonbazhenov", branch: "main", message: "x", files: [{ path: ".git/config", content: "b" }] });
  assert.equal(c.isError, true);
});

test("GitHub errors are reported as tool errors", async () => {
  const r = await call("get_repository", { repo: "does-not-exist" });
  assert.equal(r.isError, true);
  assert.match(r.text, /404/);
});

test("missing token gives a clear error and the token never appears in output", async () => {
  const proc = startServer({ GITHUB_API_URL: apiUrl });
  const out = await new Promise((resolve) => {
    let buf = "";
    proc.stdout.on("data", (d) => {
      buf += d.toString();
      if (buf.includes("\n")) resolve(buf);
    });
    proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_me", arguments: {} } }) + "\n");
  });
  proc.stdin.end();
  const msg = JSON.parse(out.trim());
  assert.equal(msg.result.isError, true);
  assert.match(msg.result.content[0].text, /GITHUB_TOKEN/);
});

test("bad token is reported without echoing it", async () => {
  const proc = startServer({ GITHUB_TOKEN: "wrong-secret-value", GITHUB_API_URL: apiUrl });
  const out = await new Promise((resolve) => {
    let buf = "";
    proc.stdout.on("data", (d) => {
      buf += d.toString();
      if (buf.includes("\n")) resolve(buf);
    });
    proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_me", arguments: {} } }) + "\n");
  });
  proc.stdin.end();
  assert.match(out, /401/);
  assert.doesNotMatch(out, /wrong-secret-value/);
});

test("plain http to a non-local API URL is refused at startup", async () => {
  const proc = startServer({ GITHUB_TOKEN: "test-token", GITHUB_API_URL: "http://example.com" });
  const code = await new Promise((r) => proc.on("exit", r));
  assert.equal(code, 1);
});


test("pull requests: create, refuse duplicate open PR, close with update_pull_request, and reopen a new one", async () => {
  const created = await call("create_pull_request", {
    repo: "antonbazhenov",
    title: "GetSert: trainer fixes",
    head: "fix/getsert-trainer",
    base: "main",
    body: "Fixes for GetSert.",
  });
  assert.equal(created.isError, false, created.text);
  assert.equal(created.value.number, 1);
  assert.equal(created.value.state, "open");

  const dup = await call("create_pull_request", {
    repo: "antonbazhenov",
    title: "Duplicate PR",
    head: "fix/getsert-trainer",
    base: "main",
  });
  assert.equal(dup.isError, true);
  assert.match(dup.text, /422/);

  const listed = await call("list_pull_requests", { repo: "antonbazhenov", state: "open" });
  assert.equal(listed.isError, false, listed.text);
  assert.equal(listed.value.length, 1);

  const fetched = await call("get_pull_request", { repo: "antonbazhenov", pull_number: 1 });
  assert.equal(fetched.isError, false, fetched.text);
  assert.equal(fetched.value.title, "GetSert: trainer fixes");

  const closed = await call("update_pull_request", {
    repo: "antonbazhenov",
    pull_number: 1,
    state: "closed",
  });
  assert.equal(closed.isError, false, closed.text);
  assert.equal(closed.value.state, "closed");

  const reopenedNew = await call("create_pull_request", {
    repo: "antonbazhenov",
    title: "GetSert: trainer fixes",
    head: "fix/getsert-trainer",
    base: "main",
    body: "Fixes for GetSert.",
  });
  assert.equal(reopenedNew.isError, false, reopenedNew.text);
  assert.equal(reopenedNew.value.number, 2);
  assert.equal(reopenedNew.value.state, "open");
});

test("merge_pull_request requires confirm: true", async () => {
  const blocked = await call("merge_pull_request", { repo: "antonbazhenov", pull_number: 2 });
  assert.equal(blocked.isError, true);
  assert.match(blocked.text, /confirm/);

  const merged = await call("merge_pull_request", { repo: "antonbazhenov", pull_number: 2, confirm: true });
  assert.equal(merged.isError, false, merged.text);
  assert.equal(merged.value.merged, true);
});

test("issues and comments: create, update, comment, and list", async () => {
  const iss = await call("create_issue", { repo: "antonbazhenov", title: "Track bug", body: "Details" });
  assert.equal(iss.isError, false, iss.text);
  const num = iss.value.number;

  const comment = await call("add_issue_comment", { repo: "antonbazhenov", issue_number: num, body: "Working on it" });
  assert.equal(comment.isError, false, comment.text);

  const comments = await call("list_issue_comments", { repo: "antonbazhenov", issue_number: num });
  assert.equal(comments.isError, false, comments.text);
  assert.equal(comments.value.length, 1);

  const closed = await call("update_issue", { repo: "antonbazhenov", issue_number: num, state: "closed" });
  assert.equal(closed.isError, false, closed.text);
  assert.equal(closed.value.state, "closed");
});

test("search_repositories and search_pull_requests return mock results", async () => {
  const repos = await call("search_repositories", { query: "antonbazhenov" });
  assert.equal(repos.isError, false, repos.text);
  assert.ok(repos.value.total_count >= 1);

  const prs = await call("search_pull_requests", { query: "repo:Anton4ikk/antonbazhenov" });
  assert.equal(prs.isError, false, prs.text);
  assert.ok(prs.value.total_count >= 1);
});

test("PR writes to repositories of other owners are refused", async () => {
  const r = await call("create_pull_request", {
    owner: "someone-else",
    repo: "theirs",
    title: "Nope",
    head: "feature",
    base: "main",
  });
  assert.equal(r.isError, true);
  assert.match(r.text, /only writes to repositories owned by Anton4ikk/);
});

test("stdout carried only JSON-RPC messages and the token was never printed", async () => {
  for (const line of stdoutLines) {
    const msg = JSON.parse(line);
    assert.equal(msg.jsonrpc, "2.0");
  }
  assert.doesNotMatch(stdoutLines.join("\n") + stderr, /test-token/);
});

test("create_or_update_file makes the first commit in an empty repository", async () => {
  mock.addRepo("Anton4ikk", "empty-cuf", {});
  const before = mock.state.requests.length;
  const r = await call("create_or_update_file", { repo: "empty-cuf", branch: "main", path: "README.md", content: "# hi\n", message: "Initial commit" });
  assert.equal(r.isError, false, r.text);
  assert.ok(r.value.commit_sha);
  const reqs = mock.state.requests.slice(before);
  assert.ok(reqs.some((q) => q.method === "GET" && q.path.endsWith("/git/ref/heads/main")));
  assert.ok(reqs.some((q) => q.method === "PUT" && q.path.endsWith("/contents/README.md")));
  assert.deepEqual(mock.filesOn("Anton4ikk", "empty-cuf", "main"), { "README.md": "# hi\n" });
});

test("push_files with one file in an empty repository uses only the Contents API", async () => {
  mock.addRepo("Anton4ikk", "empty-one", {});
  const before = mock.state.requests.length;
  const r = await call("push_files", { repo: "empty-one", branch: "main", message: "First", files: [{ path: "README.md", content: "# one\n" }] });
  assert.equal(r.isError, false, r.text);
  assert.equal(r.value.parent_sha, null);
  assert.deepEqual(r.value.files, ["README.md"]);
  const reqs = mock.state.requests.slice(before);
  assert.ok(reqs.some((q) => q.method === "GET" && q.path.endsWith("/branches")));
  assert.ok(reqs.some((q) => q.method === "PUT" && q.path.endsWith("/contents/README.md")));
  assert.equal(reqs.filter((q) => q.path.includes("/git/blobs")).length, 0);
  assert.deepEqual(mock.filesOn("Anton4ikk", "empty-one", "main"), { "README.md": "# one\n" });
});

test("push_files with several files in an empty repository bootstraps then commits the rest", async () => {
  mock.addRepo("Anton4ikk", "empty-many", {});
  const before = mock.state.requests.length;
  const r = await call("push_files", { repo: "empty-many", branch: "main", message: "First", files: [{ path: "README.md", content: "# many\n" }, { path: "src/a.js", content: "a\n" }, { path: "LICENSE", content: "MIT\n" }] });
  assert.equal(r.isError, false, r.text);
  assert.ok(r.value.parent_sha);
  assert.deepEqual(r.value.files, ["README.md", "src/a.js", "LICENSE"]);
  const reqs = mock.state.requests.slice(before);
  const puts = reqs.filter((q) => q.method === "PUT" && q.path.includes("/contents/"));
  assert.equal(puts.length, 1);
  assert.ok(puts[0].path.endsWith("/contents/README.md"));
  assert.equal(reqs.filter((q) => q.method === "POST" && q.path.endsWith("/git/blobs")).length, 2);
  const patch = reqs.find((q) => q.method === "PATCH" && q.path.endsWith("/git/refs/heads/main"));
  assert.ok(patch);
  assert.equal(patch.body.force, false);
  assert.deepEqual(mock.filesOn("Anton4ikk", "empty-many", "main"), { "README.md": "# many\n", "src/a.js": "a\n", LICENSE: "MIT\n" });
});

test("unrelated 409 errors on the branch lookup are not swallowed", async () => {
  mock.state.conflictOnRef = "Some other conflict";
  try {
    const a = await call("push_files", { repo: "antonbazhenov", branch: "main", message: "x", files: [{ path: "z.txt", content: "z" }] });
    assert.equal(a.isError, true);
    assert.match(a.text, /409/);
    const b = await call("create_or_update_file", { repo: "antonbazhenov", branch: "main", path: "z.txt", content: "z", message: "x" });
    assert.equal(b.isError, true);
    assert.match(b.text, /409/);
  } finally {
    mock.state.conflictOnRef = null;
  }
  assert.equal(mock.filesOn("Anton4ikk", "antonbazhenov", "main")["z.txt"], undefined);
});

test("list_check_suites_for_ref lists queued suites with zero check runs and supports filters", async () => {
  const repo = mock.repo("Anton4ikk", "antonbazhenov");
  const sha = "64ae401a51d5b8e49126c0a44f95c2866e9f1c8c";
  repo.checkSuites.set(sha, [
    { id: 136587907344, status: "queued", conclusion: null, app: { id: 13473, slug: "netlify" }, check_name: "netlify" },
    { id: 136587907639, status: "queued", conclusion: null, app: { id: 89000, slug: "cursor" }, check_name: "cursor" },
  ]);

  const all = await call("list_check_suites_for_ref", { repo: "antonbazhenov", ref: sha });
  assert.equal(all.isError, false, all.text);
  assert.equal(all.value.total_count, 2);
  assert.deepEqual(all.value.check_suites.map((s) => s.id), [136587907344, 136587907639]);

  const byApp = await call("list_check_suites_for_ref", { repo: "antonbazhenov", ref: sha, app_id: 13473 });
  assert.equal(byApp.isError, false, byApp.text);
  assert.equal(byApp.value.total_count, 1);
  assert.equal(byApp.value.check_suites[0].app.slug, "netlify");
});

test("disable_workflow and enable_workflow toggle workflow state, enforce owner scope, and explain 403", async () => {
  const repo = mock.repo("Anton4ikk", "antonbazhenov");
  repo.workflows.set("ci.yml", { id: 101, name: "CI", path: ".github/workflows/ci.yml", state: "active" });

  const dis = await call("disable_workflow", { repo: "antonbazhenov", workflow_id: "ci.yml" });
  assert.equal(dis.isError, false, dis.text);
  assert.equal(dis.value.disabled, true);
  assert.equal(repo.workflows.get("ci.yml").state, "disabled_manually");

  const en = await call("enable_workflow", { repo: "antonbazhenov", workflow_id: "ci.yml" });
  assert.equal(en.isError, false, en.text);
  assert.equal(en.value.enabled, true);
  assert.equal(repo.workflows.get("ci.yml").state, "active");

  const other = await call("disable_workflow", { owner: "someone-else", repo: "theirs", workflow_id: "ci.yml" });
  assert.equal(other.isError, true);
  assert.match(other.text, /only writes to repositories owned by Anton4ikk/);

  mock.state.denyWorkflowToggle = true;
  try {
    const denied = await call("disable_workflow", { repo: "antonbazhenov", workflow_id: "ci.yml" });
    assert.equal(denied.isError, true);
    assert.match(denied.text, /403/);
    assert.match(denied.text, /Actions \(Read and write\)/);
  } finally {
    mock.state.denyWorkflowToggle = false;
  }
});

test("rerun_failed_jobs re-runs a failed completed run and refuses runs with nothing to re-run", async () => {
  const repo = mock.repo("Anton4ikk", "antonbazhenov");
  const run = (id, status, conclusion) =>
    repo.runs.set(String(id), { id, name: "CI", status, conclusion, run_attempt: 1, html_url: "https://github.com/Anton4ikk/antonbazhenov/actions/runs/" + id });
  run(9001, "completed", "failure");
  run(9002, "in_progress", null);
  run(9003, "completed", "success");
  run(9004, "completed", "cancelled");

  const ok = await call("rerun_failed_jobs", { repo: "antonbazhenov", run_id: 9001 });
  assert.equal(ok.isError, false, ok.text);
  assert.deepEqual(ok.value, {
    rerun_requested: true,
    owner: "Anton4ikk",
    repo: "antonbazhenov",
    run_id: 9001,
    workflow: "CI",
    previous_attempt: 1,
    previous_conclusion: "failure",
    debug_logging: false,
    html_url: "https://github.com/Anton4ikk/antonbazhenov/actions/runs/9001",
  });
  assert.deepEqual(repo.runs.get("9001").reruns, [{}]);

  const debug = await call("rerun_failed_jobs", { repo: "antonbazhenov", run_id: 9004, enable_debug_logging: true });
  assert.equal(debug.isError, false, debug.text);
  assert.equal(debug.value.debug_logging, true);
  assert.deepEqual(repo.runs.get("9004").reruns, [{ enable_debug_logging: true }]);

  const running = await call("rerun_failed_jobs", { repo: "antonbazhenov", run_id: 9002 });
  assert.equal(running.isError, true);
  assert.match(running.text, /still in_progress/);
  const green = await call("rerun_failed_jobs", { repo: "antonbazhenov", run_id: 9003 });
  assert.equal(green.isError, true);
  assert.match(green.text, /conclusion success; there are no failed jobs/);
  assert.equal(repo.runs.get("9002").reruns, undefined);
  assert.equal(repo.runs.get("9003").reruns, undefined);

  const missing = await call("rerun_failed_jobs", { repo: "antonbazhenov", run_id: 9999 });
  assert.equal(missing.isError, true);
  assert.match(missing.text, /404/);

  const other = await call("rerun_failed_jobs", { owner: "someone-else", repo: "theirs", run_id: 9001 });
  assert.equal(other.isError, true);
  assert.match(other.text, /only writes to repositories owned by Anton4ikk/);

  mock.state.denyRerun = true;
  try {
    const denied = await call("rerun_failed_jobs", { repo: "antonbazhenov", run_id: 9001 });
    assert.equal(denied.isError, true);
    assert.match(denied.text, /403/);
    assert.match(denied.text, /re-running failed jobs.*Actions \(Read and write\)/);
  } finally {
    mock.state.denyRerun = false;
  }
});

test("GitHub App installation tools list, add, remove with confirm: true, and handle 422 and 403", async () => {
  const extraRepo = mock.addRepo("Anton4ikk", "tictac_4x4_react", { files: { "README.md": "# demo" } });
  const siteRepo = mock.state.repos.get("Anton4ikk/antonbazhenov");
  const rid1 = extraRepo.id, rid2 = siteRepo.id;
  mock.state.installations.set(501, {
    id: 501,
    app_slug: "netlify",
    account: { login: "Anton4ikk", type: "User" },
    repository_selection: "selected",
    repositories: new Map([
      [rid1, { id: rid1, full_name: "Anton4ikk/tictac_4x4_react" }],
      [rid2, { id: rid2, full_name: "Anton4ikk/antonbazhenov" }],
    ]),
  });
  mock.state.installations.set(502, {
    id: 502,
    app_slug: "cursor",
    account: { login: "Anton4ikk", type: "User" },
    repository_selection: "all",
    repositories: new Map([
      [rid1, { id: rid1, full_name: "Anton4ikk/tictac_4x4_react" }],
    ]),
  });

  const list = await call("list_user_installations", {});
  assert.equal(list.isError, false, list.text);
  assert.equal(list.value.total_count, 2);

  const repos = await call("list_installation_repositories", { installation_id: 501 });
  assert.equal(repos.isError, false, repos.text);
  assert.equal(repos.value.total_count, 2);

  const noConfirm = await call("remove_repository_from_installation", {
    installation_id: 501,
    repository_id: rid1,
    confirm: false,
  });
  assert.equal(noConfirm.isError, true);
  assert.match(noConfirm.text, /confirm: true/);

  const removed = await call("remove_repository_from_installation", {
    installation_id: 501,
    repository_id: rid1,
    confirm: true,
  });
  assert.equal(removed.isError, false, removed.text);
  assert.equal(removed.value.removed, true);
  assert.equal(mock.state.installations.get(501).repositories.size, 1);

  const lastRepo = await call("remove_repository_from_installation", {
    installation_id: 501,
    repository_id: rid2,
    confirm: true,
  });
  assert.equal(lastRepo.isError, true);
  assert.match(lastRepo.text, /422/);

  const allSelection = await call("remove_repository_from_installation", {
    installation_id: 502,
    repository_id: rid1,
    confirm: true,
  });
  assert.equal(allSelection.isError, true);
  assert.match(allSelection.text, /422/);

  const added = await call("add_repository_to_installation", {
    installation_id: 501,
    repository_id: rid1,
    confirm: true,
  });
  assert.equal(added.isError, false, added.text);
  assert.equal(added.value.added, true);
  assert.equal(mock.state.installations.get(501).repositories.has(rid1), true);

  mock.state.denyInstallationRepoWrite = true;
  try {
    const denied = await call("remove_repository_from_installation", {
      installation_id: 501,
      repository_id: rid1,
      confirm: true,
    });
    assert.equal(denied.isError, true);
    assert.match(denied.text, /403/);
    assert.match(denied.text, /GitHub App installation repository access/);
  } finally {
    mock.state.denyInstallationRepoWrite = false;
  }
});

test("ruleset administration is opt-in, owner-scoped, snapshot-bound and preserves unrelated fields", async () => {
  const repo = "antonbazhenov";
  const config = {
    name: "Review and checks", target: "branch", enforcement: "active", bypass_actors: [],
    conditions: { ref_name: { include: ["refs/heads/main"], exclude: [] } },
    rules: [
      { type: "non_fast_forward" }, { type: "deletion" },
      { type: "pull_request", parameters: {
        dismiss_stale_reviews_on_push: true, require_code_owner_review: true,
        require_last_push_approval: false, required_approving_review_count: 1,
        required_review_thread_resolution: true,
      } },
      { type: "required_status_checks", parameters: {
        required_status_checks: [{ context: "Tests" }], strict_required_status_checks_policy: true,
      } },
    ],
  };
  const writes = () => mock.state.requests.filter((r) => ["POST", "PUT", "DELETE"].includes(r.method)).length;
  const before = writes();
  for (const args of [
    { repo, configuration: config },
    { repo, configuration: config, confirm: "true" },
    { owner: "someone-else", repo: "theirs", configuration: config, confirm: true },
    { repo, configuration: { ...config, bypass_actors: [{ actor_type: "Integration", actor_id: 1 }] }, confirm: true },
    { repo, configuration: { ...config, target: "push" }, confirm: true },
    { repo, configuration: { ...config, conditions: { ref_name: { include: [], exclude: [] } } }, confirm: true },
  ]) assert.equal((await call("create_repository_ruleset", args)).isError, true);
  assert.equal(writes(), before);

  const created = await call("create_repository_ruleset", { repo, configuration: config, confirm: true });
  assert.equal(created.isError, false, created.text);
  const ruleset_id = created.value.id;
  const args = { repo, ruleset_id };
  const list = await call("list_repository_rulesets", { repo });
  assert.equal(list.value.length, 1);
  const read = await call("get_repository_ruleset", args);
  assert.match(read.value.snapshot, /^[0-9a-f]{64}$/);
  assert.deepEqual(read.value.configuration.rules, config.rules);
  const effective = await call("get_branch_rules", { repo, branch: "main" });
  assert.deepEqual(effective.value, config.rules);

  const update = await call("update_repository_ruleset", {
    ...args, configuration: { name: "New name" }, expected_snapshot: read.value.snapshot, confirm: true,
  });
  assert.equal(update.isError, false, update.text);
  assert.deepEqual(update.value.rules, config.rules);
  const old = writes();
  for (const tool of ["update_repository_ruleset", "delete_ruleset"]) {
    const stale = await call(tool, { ...args, configuration: { enforcement: "disabled" }, expected_snapshot: read.value.snapshot, confirm: true });
    assert.equal(stale.isError, true);
    assert.match(stale.text, /snapshot/);
  }
  assert.equal(writes(), old);

  const current = await call("get_repository_ruleset", args);
  const state = mock.state.repos.get("Anton4ikk/" + repo);
  state.rulesets.get(ruleset_id).source_type = "Organization";
  const inherited = await call("get_repository_ruleset", args);
  assert.equal((await call("delete_ruleset", { ...args, expected_snapshot: inherited.value.snapshot, confirm: true })).isError, true);
  state.rulesets.get(ruleset_id).source_type = "Repository";
  assert.equal((await call("delete_ruleset", { ...args, expected_snapshot: current.value.snapshot, confirm: false })).isError, true);
  const deleted = await call("delete_ruleset", { ...args, expected_snapshot: current.value.snapshot, confirm: true });
  assert.equal(deleted.isError, false, deleted.text);
  assert.equal((await call("list_repository_rulesets", { repo })).value.length, 0);
});

test("classic protection reads distinguish missing protection from inaccessible branch; full replacement needs matching snapshot", async () => {
  const repo = "antonbazhenov", branch = "main";
  const ref = { repo, branch };
  const previous = await call("get_branch_protection", ref);
  assert.equal(previous.isError, false, previous.text);
  assert.equal(previous.value.configuration, null);
  const invalid = await call("get_branch_protection", { repo, branch: "no-such-branch" });
  assert.equal(invalid.isError, true);
  const configuration = {
    required_status_checks: { strict: true, contexts: ["Tests"] }, enforce_admins: true,
    required_pull_request_reviews: { required_approving_review_count: 1, require_code_owner_reviews: true },
    restrictions: null, required_linear_history: false, allow_force_pushes: false,
    allow_deletions: false, block_creations: false, required_conversation_resolution: true,
    lock_branch: false, allow_fork_syncing: false,
  };
  const partial = await call("replace_branch_protection", { ...ref, configuration: { enforce_admins: true }, expected_snapshot: previous.value.snapshot, confirm: true });
  assert.equal(partial.isError, true);
  const result = await call("replace_branch_protection", { ...ref, configuration, expected_snapshot: previous.value.snapshot, confirm: true });
  assert.equal(result.isError, false, result.text);
  const read = await call("get_branch_protection", ref);
  assert.deepEqual(read.value.configuration, configuration);
  assert.notEqual(read.value.snapshot, previous.value.snapshot);
  assert.equal((await call("replace_branch_protection", { ...ref, configuration, expected_snapshot: previous.value.snapshot, confirm: true })).isError, true);
  mock.state.denyAdministration = true;
  try {
    const denied = await call("replace_branch_protection", { ...ref, configuration, expected_snapshot: read.value.snapshot, confirm: true });
    assert.equal(denied.isError, true);
    assert.match(denied.text, /403.*Administration/);
  } finally { mock.state.denyAdministration = false; }
});

test("collaborator invitations, access checks and removals require explicit confirmation", async () => {
  const repo = "antonbazhenov";
  const state = mock.state.repos.get("Anton4ikk/" + repo);
  const user = "test-collaborator";
  assert.equal((await call("get_repository_collaborator_permission", { repo, username: "Anton4ikk" })).value.permission, "admin");
  assert.equal((await call("invite_repository_collaborator", { repo, username: user })).isError, true);
  assert.equal((await call("invite_repository_collaborator", { repo, username: "Anton4ikk", confirm: true })).isError, true);
  const invite = await call("invite_repository_collaborator", { repo, username: user, confirm: true });
  assert.equal(invite.isError, false, invite.text);
  const id = invite.value.invitation.id;
  assert.equal((await call("list_repository_invitations", { repo })).value[0].id, id);
  assert.equal((await call("cancel_repository_invitation", { repo, invitation_id: id })).isError, true);
  assert.equal((await call("cancel_repository_invitation", { repo, invitation_id: id, confirm: true })).value.cancelled, true);
  state.collaborators.set(user, "write");
  assert.equal((await call("get_repository_collaborator_permission", { repo, username: user })).value.permission, "write");
  assert.equal((await call("remove_repository_collaborator", { repo, username: user, confirm: false })).isError, true);
  assert.equal((await call("remove_repository_collaborator", { repo, username: "anton4ikk", confirm: true })).isError, true);
  assert.equal((await call("remove_repository_collaborator", { repo, username: user, confirm: true })).value.removed, true);
  assert.equal((await call("get_repository_collaborator_permission", { repo, username: user })).value.permission, "none");
});

test("installation changes reject unconfirmed grants, unknown repository IDs and foreign installations", async () => {
  const repo_id = mock.state.repos.get("Anton4ikk/antonbazhenov").id;
  mock.state.installations.set(503, { id: 503, account: { login: "someone-else", type: "Organization" }, repository_selection: "selected", repositories: new Map() });
  const writes = () => mock.state.requests.filter((r) => r.method === "PUT" || r.method === "DELETE").length;
  const before = writes();
  for (const args of [
    { installation_id: 501, repository_id: repo_id },
    { installation_id: 501, repository_id: mock.state.repos.get("someone-else/theirs").id, confirm: true },
    { installation_id: 503, repository_id: repo_id, confirm: true },
  ]) assert.equal((await call("add_repository_to_installation", args)).isError, true);
  assert.equal(writes(), before);
});

test("PR creation policy is explicit, snapshot-guarded and cannot change unrelated repository settings", async () => {
  const repo = "antonbazhenov";
  const previous = await call("get_repository_pull_request_policy", { repo });
  assert.equal(previous.value.configuration.pull_request_creation_policy, "all");
  const args = { repo, expected_snapshot: previous.value.snapshot, confirm: true };
  for (const configuration of [
    { private: false }, { pull_request_creation_policy: "anyone" }, { allow_auto_merge: "false" }, {},
  ]) assert.equal((await call("update_repository_pull_request_policy", { ...args, configuration })).isError, true);
  const configuration = { pull_request_creation_policy: "collaborators_only", allow_auto_merge: false };
  assert.equal((await call("update_repository_pull_request_policy", { ...args, configuration, confirm: false })).isError, true);
  const result = await call("update_repository_pull_request_policy", { ...args, configuration });
  assert.equal(result.isError, false, result.text);
  assert.equal(result.value.configuration.pull_request_creation_policy, "collaborators_only");
  assert.equal(result.value.configuration.allow_squash_merge, true);
  const stale = await call("update_repository_pull_request_policy", { ...args, configuration: { allow_auto_merge: true } });
  assert.equal(stale.isError, true);
  assert.match(stale.text, /snapshot/);
});

test("admin exemption is limited to isolated merge/review rules with a matching non-bypassable PR and pinned CI gate", async () => {
  const repo = "antonbazhenov", ref_name = { include: ["~DEFAULT_BRANCH"], exclude: [] };
  const make = async (name, rules, bypass_actors = []) => {
    const result = await call("create_repository_ruleset", { repo, confirm: true, configuration: {
      name, target: "branch", enforcement: "active", conditions: { ref_name }, rules, bypass_actors,
    } });
    assert.equal(result.isError, false, result.text);
    return result.value.id;
  };
  const exempt = [{ actor_type: "RepositoryRole", actor_id: 5, bypass_mode: "exempt" }];
  const authority = await make("Merge authority", [{ type: "update" }], [
    { actor_type: "RepositoryRole", actor_id: 5, bypass_mode: "always" },
  ]);
  const update = async (id, configuration) => {
    const current = await call("get_repository_ruleset", { repo, ruleset_id: id });
    return call("update_repository_ruleset", { repo, ruleset_id: id, configuration, expected_snapshot: current.value.snapshot, confirm: true });
  };
  const rejected = await update(authority, { bypass_actors: exempt });
  assert.equal(rejected.isError, true);
  assert.match(rejected.text, /no separate active PR/);
  const gate = await make("Quality gate", [
    { type: "deletion" }, { type: "non_fast_forward" },
    { type: "pull_request", parameters: { required_approving_review_count: 0 } },
    { type: "required_status_checks", parameters: { required_status_checks: [{ context: "lint", integration_id: 15368 }] } },
  ]);
  assert.equal((await update(gate, { bypass_actors: exempt })).isError, true);
  assert.equal((await update(authority, { bypass_actors: [{ ...exempt[0], actor_id: 4 }] })).isError, true);
  const accepted = await update(authority, { bypass_actors: exempt });
  assert.equal(accepted.isError, false, accepted.text);
  assert.equal(accepted.value.bypass_actors[0].bypass_mode, "exempt");
  assert.equal((await update(authority, { conditions: { ref_name: { include: ["~ALL"], exclude: [] } } })).isError, true);
  const review = await make("Code owner review", [{ type: "pull_request", parameters: { require_code_owner_review: true } }]);
  assert.equal((await update(review, { bypass_actors: exempt })).isError, false);
  assert.equal((await update(review, { rules: [{ type: "pull_request", parameters: { require_code_owner_review: false } }] })).isError, true);
});

test("repository Actions variables: create/read/update with explicit approval and fresh snapshot", async () => {
  const repo = "antonbazhenov", name = "test_var", sensitiveLooking = "sample config \nvalue 🐈";
  const created = await call("create_repository_variable", { repo, name, value: sensitiveLooking, confirm: true });
  assert.equal(created.isError, false, created.text);
  assert.equal(created.value.name, "TEST_VAR");
  assert.equal(created.value.operation, "created");
  assert.ok(!created.text.includes(sensitiveLooking));
  assert.equal(Object.hasOwn(created.value, "value"), false);
  assert.match(created.value.snapshot, /^[a-f0-9]{64}$/);

  const read = await call("get_repository_variable", { repo, name });
  assert.equal(read.value.snapshot, created.value.snapshot);
  assert.equal(Object.hasOwn(read.value, "value"), false);
  assert.equal((await call("get_repository_variable", { repo, name, include_value: true })).value.value, sensitiveLooking);

  const list = await call("list_repository_variables", { repo, page: 1, per_page: 1 });
  assert.equal(list.value.total_count, 1);
  assert.equal(list.value.variables[0].name, "TEST_VAR");
  assert.equal(Object.hasOwn(list.value.variables[0], "value"), false);

  const duplicate = await call("create_repository_variable", { repo, name: "TEST_VAR", value: "different", confirm: true });
  assert.equal(duplicate.isError, true);
  assert.match(duplicate.text, /already exists/);
  const updated = await call("update_repository_variable", {
    repo, name, value: "updated text", expected_snapshot: read.value.snapshot, confirm: true,
  });
  assert.equal(updated.isError, false, updated.text);
  assert.equal(updated.value.operation, "updated");
  assert.notEqual(updated.value.snapshot, read.value.snapshot);
  assert.equal(Object.hasOwn(updated.value, "value"), false);
  assert.equal((await call("get_repository_variable", { repo, name, include_value: true })).value.value, "updated text");
  const noOp = await call("update_repository_variable", {
    repo, name, value: "updated text", expected_snapshot: updated.value.snapshot, confirm: true,
  });
  assert.equal(noOp.value.operation, "unchanged");
  assert.equal(noOp.value.snapshot, updated.value.snapshot);
  const stale = await call("update_repository_variable", {
    repo, name, value: "stale", expected_snapshot: read.value.snapshot, confirm: true,
  });
  assert.equal(stale.isError, true);
  assert.match(stale.text, /snapshot missing|changed/);
  assert.equal((await call("get_repository_variable", { repo, name, include_value: true })).value.value, "updated text");
});

test("repository Actions variable writes refuse unsafe requests before mutation", async () => {
  const repo = "antonbazhenov", before = mock.state.requests.filter(r => r.method === "POST" && r.path.endsWith("/actions/variables")).length;
  for (const extra of [
    { confirm: false }, { name: "bad/name" }, { name: "GITHUB_TOKEN" }, { name: "9NAME" },
    { name: "A".repeat(101) }, { value: "🐈".repeat(12289) }, { value: "bad\0value" }, { value: "\uD800" },
    { owner: "someone-else", repo: "theirs" }, { environment: "production" },
  ]) {
    const rejected = await call("create_repository_variable", { repo, name: "SAFE_NAME", value: "valid", confirm: true, ...extra });
    assert.equal(rejected.isError, true, JSON.stringify(extra));
  }
  assert.equal(mock.state.requests.filter(r => r.method === "POST" && r.path.endsWith("/actions/variables")).length, before);
  const missing = await call("update_repository_variable", {
    repo, name: "MISSING_VAR", value: "", expected_snapshot: "0".repeat(64), confirm: true,
  });
  assert.equal(missing.isError, true);
  const noSnapshot = await call("update_repository_variable", { repo, name: "TEST_VAR", value: "", confirm: true });
  assert.equal(noSnapshot.isError, true);
});

test("repository Actions variable write permission error hides values and explains Variables scope", async () => {
  mock.state.denyVariableWrite = true;
  try {
    const value = "synthetic_nonsecret_input_echo";
    const result = await call("create_repository_variable", { repo: "antonbazhenov", name: "PERMISSION_TEST", value, confirm: true });
    assert.equal(result.isError, true);
    assert.match(result.text, /Variables \(Read and write\)/);
    assert.ok(!result.text.includes(value));
  } finally { mock.state.denyVariableWrite = false; }
});

test("repository Actions variable write readback mismatch does not report success", async () => {
  const repo = "antonbazhenov", name = "TEST_VAR";
  const current = await call("get_repository_variable", { repo, name });
  mock.state.variableReadbackMismatch = true;
  try {
    const result = await call("update_repository_variable", {
      repo, name, value: "expected text", expected_snapshot: current.value.snapshot, confirm: true,
    });
    assert.equal(result.isError, true);
    assert.match(result.text, /readback value differs/);
    assert.ok(!result.text.includes("expected text"));
    assert.ok(!result.text.includes("different value"));
  } finally { mock.state.variableReadbackMismatch = false; }
});

test("dispatch_workflow checks approval, ownership, active state, exact ref and inputs; never leaks or retries", async () => {
  const repository = mock.addRepo("Anton4ikk", "workflow-dispatch-test", { files: { "README.md": "test" } });
  const wf = { id: 123, state: "active" };
  repository.workflows.set("123", wf);
  const args = { repo: repository.name, workflow_id: 123, ref: "main", expected_head_sha: repository.refs.get("main"), confirm: true, inputs: { text: "private-demo", amount: 5, dry_run: true } };
  const writes = () => mock.state.requests.filter(r => r.method === "POST" && r.path.endsWith("/dispatches")).length;
  const before = writes();
  for (const invalid of [{ confirm: false }, { expected_head_sha: "a".repeat(40) }, { ref: "missing" }, { owner: "someone-else" }, { workflow_id: "../foo" }, { inputs: { nested: {} } }, { inputs: { text: "x".repeat(65536) } }, { unexpected: true }]) {
    const bad = await call("dispatch_workflow", { ...args, ...invalid });
    assert.equal(bad.isError, true, bad.text);
  }
  wf.state = "disabled_manually";
  assert.equal((await call("dispatch_workflow", args)).isError, true);
  wf.state = "active";
  assert.equal(writes(), before);
  try {
    const ok = await call("dispatch_workflow", args);
    assert.equal(ok.isError, false, ok.text);
    assert.equal(ok.value.run_id, 4321);
    assert.equal(ok.value.verified_head_sha, args.expected_head_sha);
    assert.equal(ok.text.includes("private-demo"), false);
    assert.deepEqual(wf.dispatches, [{ ref: "main", inputs: args.inputs, return_run_details: true }]);
    mock.state.dispatchMode = 204;
    const accepted = await call("dispatch_workflow", { ...args, inputs: undefined });
    assert.equal(accepted.isError, false, accepted.text);
    assert.equal(accepted.value.run_id, null);
    assert.equal(accepted.value.status, "accepted_without_run_id");
    assert.deepEqual(wf.dispatches[1], { ref: "main", return_run_details: true });
    for (const mode of [403, 503]) {
      mock.state.dispatchMode = mode;
      const count = writes();
      const error = await call("dispatch_workflow", args);
      assert.equal(error.isError, true);
      assert.equal(error.text.includes("private-demo"), false);
      assert.match(error.text, mode === 403 ? /Actions \(Read and write\)/ : /outcome is uncertain/);
      assert.equal(writes(), count + 1);
    }
  } finally { mock.state.dispatchMode = 200; }
});
