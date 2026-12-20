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

test("worker returns all 85 tools from tools/list", async () => {
  const res = await worker.fetch(
    makeRequest("/mcp", {
      body: { jsonrpc: "2.0", id: 3, method: "tools/list" },
    }),
    baseEnv()
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.result.tools.length, 85);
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
