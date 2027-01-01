import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import worker from "../src/worker.js";
import { createMockGitHub } from "./mock-github.js";

const ACCESS_TOKEN = "test-access-secret-12345";
const mock = createMockGitHub();
let apiUrl;

function baseEnv(overrides = {}) {
  return {
    GITHUB_TOKEN: "test-token",
    GITHUB_API_URL: apiUrl,
    MCP_ACCESS_TOKEN: ACCESS_TOKEN,
    ...overrides,
  };
}

function makeRequest(path = "/mcp", { method = "POST", token = ACCESS_TOKEN, headers = {}, body } = {}) {
  const reqHeaders = new Headers(headers);
  if (token !== null && !reqHeaders.has("Authorization")) {
    reqHeaders.set("Authorization", "Bearer " + token);
  }
  const init = { method, headers: reqHeaders };
  if (body !== undefined) {
    if (typeof body === "string") {
      init.body = body;
    } else {
      init.body = JSON.stringify(body);
      if (!reqHeaders.has("Content-Type")) reqHeaders.set("Content-Type", "application/json");
    }
  }
  return new Request("https://example.workers.dev" + path, init);
}

before(async () => {
  apiUrl = await mock.listen();
  mock.addRepo("Anton4ikk", "worker-test-repo", {
    files: {
      "README.md": "# Worker test\n",
    },
  });
  mock.addRepo("someone-else", "other-repo", {
    files: {
      "a.txt": "hello\n",
    },
  });
});

after(async () => {
  await mock.close();
});

test("worker returns 404 for unknown paths", async () => {
  const res = await worker.fetch(makeRequest("/"), baseEnv());
  assert.equal(res.status, 404);
});

test("worker refuses requests when MCP_ACCESS_TOKEN is not configured", async () => {
  const res = await worker.fetch(
    makeRequest("/mcp", { body: { jsonrpc: "2.0", id: 1, method: "ping" } }),
    baseEnv({ MCP_ACCESS_TOKEN: "" })
  );
  assert.equal(res.status, 500);
  const body = await res.json();
  assert.match(body.error, /MCP_ACCESS_TOKEN/);

  const resMissing = await worker.fetch(
    makeRequest("/mcp", { body: { jsonrpc: "2.0", id: 1, method: "ping" } }),
    { GITHUB_TOKEN: "test-token", GITHUB_API_URL: apiUrl }
  );
  assert.equal(resMissing.status, 500);
});

test("worker rejects missing, malformed, and wrong Authorization headers with 401", async () => {
  const missing = await worker.fetch(
    makeRequest("/mcp", { token: null, body: { jsonrpc: "2.0", id: 1, method: "ping" } }),
    baseEnv()
  );
  assert.equal(missing.status, 401);
  assert.equal(missing.headers.get("WWW-Authenticate"), "Bearer");

  const basic = await worker.fetch(
    makeRequest("/mcp", {
      token: null,
      headers: { Authorization: "Basic dXNlcjpwYXNz" },
      body: { jsonrpc: "2.0", id: 1, method: "ping" },
    }),
    baseEnv()
  );
  assert.equal(basic.status, 401);

  const wrong = await worker.fetch(
    makeRequest("/mcp", { token: "wrong-token", body: { jsonrpc: "2.0", id: 1, method: "ping" } }),
    baseEnv()
  );
  assert.equal(wrong.status, 401);
});

test("worker returns 405 for unsupported HTTP methods on /mcp", async () => {
  const getRes = await worker.fetch(makeRequest("/mcp", { method: "GET" }), baseEnv());
  assert.equal(getRes.status, 405);
  assert.equal(getRes.headers.get("Allow"), "POST");

  const delRes = await worker.fetch(makeRequest("/mcp", { method: "DELETE" }), baseEnv());
  assert.equal(delRes.status, 405);
  assert.equal(delRes.headers.get("Allow"), "POST");
});

test("worker returns 400 with JSON-RPC parse error for invalid JSON", async () => {
  const res = await worker.fetch(
    makeRequest("/mcp", { body: "{not valid json" }),
    baseEnv()
  );
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.equal(body.jsonrpc, "2.0");
  assert.equal(body.id, null);
  assert.equal(body.error.code, -32700);
});

test("worker handles initialize and protocol version negotiation", async () => {
  const res = await worker.fetch(
    makeRequest("/mcp", {
      body: {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1.0" } },
      },
    }),
    baseEnv()
  );
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Content-Type"), "application/json");
  const body = await res.json();
  assert.equal(body.result.protocolVersion, "2025-06-18");
  assert.equal(body.result.serverInfo.name, "github-toolkit-mcp");
  assert.ok(body.result.capabilities.tools);

  const fallback = await worker.fetch(
    makeRequest("/mcp", {
      body: {
        jsonrpc: "2.0",
        id: 2,
        method: "initialize",
        params: { protocolVersion: "1999-01-01" },
      },
    }),
    baseEnv()
  );
  const fbBody = await fallback.json();
  assert.equal(fbBody.result.protocolVersion, "2025-11-25");
});

test("worker returns 202 with empty body for notifications", async () => {
  const res = await worker.fetch(
    makeRequest("/mcp", {
      body: { jsonrpc: "2.0", method: "notifications/initialized" },
    }),
    baseEnv()
  );
  assert.equal(res.status, 202);
  assert.equal(await res.text(), "");
});

test("worker returns all 107 tools from tools/list", async () => {
  const res = await worker.fetch(
    makeRequest("/mcp", {
      body: { jsonrpc: "2.0", id: 3, method: "tools/list" },
    }),
    baseEnv()
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.result.tools.length, 107);
});

test("worker executes tool calls against mock GitHub API and enforces write restrictions", async () => {
  const meRes = await worker.fetch(
    makeRequest("/mcp", {
      body: { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "get_me", arguments: {} } },
    }),
    baseEnv()
  );
  assert.equal(meRes.status, 200);
  const meBody = await meRes.json();
  const me = JSON.parse(meBody.result.content[0].text);
  assert.equal(me.login, "Anton4ikk");

  const readRes = await worker.fetch(
    makeRequest("/mcp", {
      body: {
        jsonrpc: "2.0",
        id: 5,
        method: "tools/call",
        params: { name: "get_file_contents", arguments: { repo: "worker-test-repo", path: "README.md" } },
      },
    }),
    baseEnv()
  );
  const readBody = await readRes.json();
  const file = JSON.parse(readBody.result.content[0].text);
  assert.equal(file.encoding, "utf-8");
  assert.equal(file.content, "# Worker test\n");

  const writeRes = await worker.fetch(
    makeRequest("/mcp", {
      body: {
        jsonrpc: "2.0",
        id: 6,
        method: "tools/call",
        params: {
          name: "create_or_update_file",
          arguments: {
            owner: "someone-else",
            repo: "other-repo",
            path: "blocked.txt",
            content: "nope",
            message: "should fail",
            branch: "main",
          },
        },
      },
    }),
    baseEnv()
  );
  const writeBody = await writeRes.json();
  assert.equal(writeBody.result.isError, true);
  assert.match(writeBody.result.content[0].text, /only writes to repositories owned by Anton4ikk/);
});

test("worker supports GITHUB_PERSONAL_ACCESS_TOKEN fallback and batch requests", async () => {
  const res = await worker.fetch(
    makeRequest("/mcp", {
      body: [
        { jsonrpc: "2.0", method: "notifications/initialized" },
        { jsonrpc: "2.0", id: 10, method: "ping" },
        { jsonrpc: "2.0", id: 11, method: "tools/call", params: { name: "get_me", arguments: {} } },
      ],
    }),
    {
      GITHUB_PERSONAL_ACCESS_TOKEN: "test-token",
      GITHUB_API_URL: apiUrl,
      MCP_ACCESS_TOKEN: ACCESS_TOKEN,
    }
  );
  assert.equal(res.status, 200);
  const batch = await res.json();
  assert.equal(batch.length, 2);
  assert.equal(batch[0].id, 10);
  assert.deepEqual(batch[0].result, {});
  assert.equal(batch[1].id, 11);
  assert.equal(JSON.parse(batch[1].result.content[0].text).login, "Anton4ikk");

  const onlyNotifs = await worker.fetch(
    makeRequest("/mcp", {
      body: [{ jsonrpc: "2.0", method: "notifications/initialized" }],
    }),
    baseEnv()
  );
  assert.equal(onlyNotifs.status, 202);
  assert.equal(await onlyNotifs.text(), "");
});

test("remote Worker administers rulesets across separate authenticated requests", async () => {
  const repo = "worker-test-repo";
  const call = async (name, args, token = ACCESS_TOKEN) => {
    const response = await worker.fetch(makeRequest("/mcp", {
      token, body: { jsonrpc: "2.0", id: 20, method: "tools/call", params: { name, arguments: args } },
    }), baseEnv());
    if (response.status !== 200) return { status: response.status };
    const { result } = await response.json();
    return { error: result.isError === true, value: result.isError ? result.content[0].text : JSON.parse(result.content[0].text) };
  };
  const configuration = {
    name: "Disabled test", target: "branch", enforcement: "disabled", bypass_actors: [],
    conditions: { ref_name: { include: ["refs/heads/main"], exclude: [] } }, rules: [{ type: "deletion" }],
  };
  const args = { repo, configuration, confirm: true };
  const before = mock.state.requests.length;
  assert.equal((await call("create_repository_ruleset", args, "wrong-token")).status, 401);
  assert.equal(mock.state.requests.length, before);
  const created = await call("create_repository_ruleset", args);
  assert.equal(created.error, false, created.value);
  const ruleset_id = created.value.id;
  const read = await call("get_repository_ruleset", { repo, ruleset_id });
  const activated = await call("update_repository_ruleset", { repo, ruleset_id,
    configuration: { enforcement: "active" }, expected_snapshot: read.value.snapshot, confirm: true });
  assert.equal(activated.error, false, activated.value);
  assert.equal(activated.value.enforcement, "active");
  const stale = await call("delete_ruleset", { repo, ruleset_id, expected_snapshot: read.value.snapshot, confirm: true });
  assert.equal(stale.error, true);
  assert.match(stale.value, /snapshot/);
});

test("remote Worker deletes a reviewed file by exact HEAD and blob without reading secrets", async () => {
  const name = "worker-delete";
  const branch = "fix/cleanup";
  const path = "generated.conf";
  const repo = mock.addRepo("Anton4ikk", name, {
    files: { [path]: "private placeholder", "README.md": "keep" },
    branches: ["main", branch],
  });
  const expected_head_sha = repo.refs.get(branch);
  const sha = repo.trees.get(repo.commits.get(expected_head_sha).tree).get(path).sha;
  const args = { repo: name, branch, path, sha, expected_head_sha, message: "Remove generated file", confirm: true };
  const n = mock.state.requests.length;
  const r = await worker.fetch(makeRequest("/mcp", {
    body: { jsonrpc: "2.0", id: 21, method: "tools/call", params: { name: "delete_file", arguments: args } },
  }), baseEnv());
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.equal(body.result.isError, undefined, JSON.stringify(body));
  assert.equal(mock.filesOn("Anton4ikk", name, branch)[path], undefined);
  assert.equal(mock.filesOn("Anton4ikk", name, "main")[path], "private placeholder");
  assert.doesNotMatch(JSON.stringify(body), /private placeholder/);
  assert.ok(mock.state.requests.slice(n).every(q => !q.path.includes("/contents/") && !q.path.includes("/git/blobs/")));
});

test("remote Worker manages Actions variables across separate authenticated calls", async () => {
  const repo = "worker-test-repo", name = "REGION";
  const call = async (tool, args, token = ACCESS_TOKEN) => {
    const response = await worker.fetch(makeRequest("/mcp", {
      token, body: { jsonrpc: "2.0", id: 25, method: "tools/call", params: { name: tool, arguments: args } },
    }), baseEnv());
    if (response.status !== 200) return { status: response.status };
    const { result } = await response.json();
    return { error: result.isError === true, value: result.isError ? result.content[0].text : JSON.parse(result.content[0].text) };
  };
  const args = { repo, name, value: "eu", confirm: true };
  const before = mock.state.requests.length;
  assert.equal((await call("create_repository_variable", args, "wrong-token")).status, 401);
  assert.equal(mock.state.requests.length, before);
  const created = await call("create_repository_variable", args);
  assert.equal(created.error, false, created.value);
  const read = await call("get_repository_variable", { repo, name });
  assert.equal(read.value.snapshot, created.value.snapshot);
  assert.equal(Object.hasOwn(read.value, "value"), false);
  const updated = await call("update_repository_variable", { repo, name, value: "us", expected_snapshot: read.value.snapshot, confirm: true });
  assert.equal(updated.error, false, updated.value);
  assert.equal((await call("get_repository_variable", { repo, name, include_value: true })).value.value, "us");
});
