import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createHttpServer } from "../src/http.js";
import { createMockGitHub } from "./mock-github.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const HTTP_SCRIPT = join(__dirname, "..", "src", "http.js");
const ACCESS_TOKEN = "test-http-access-secret-67890";

const mock = createMockGitHub();
let apiUrl;
let server;
let baseUrl;

before(async () => {
  apiUrl = await mock.listen();
  mock.addRepo("Anton4ikk", "http-test-repo", {
    files: {
      "README.md": "# HTTP test\n",
    },
  });
  mock.addRepo("someone-else", "other-repo", {
    files: {
      "a.txt": "hello\n",
    },
  });

  server = createHttpServer({
    GITHUB_TOKEN: "test-token",
    GITHUB_API_URL: apiUrl,
    MCP_ACCESS_TOKEN: ACCESS_TOKEN,
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await mock.close();
});

test("http server returns 404 for unknown paths", async () => {
  const res = await fetch(baseUrl + "/", {
    method: "POST",
    headers: { Authorization: "Bearer " + ACCESS_TOKEN },
  });
  assert.equal(res.status, 404);
});

test("http server rejects missing and wrong Bearer tokens with 401", async () => {
  const missing = await fetch(baseUrl + "/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
  });
  assert.equal(missing.status, 401);
  assert.equal(missing.headers.get("www-authenticate"), "Bearer");

  const wrong = await fetch(baseUrl + "/mcp", {
    method: "POST",
    headers: {
      Authorization: "Bearer wrong-token",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
  });
  assert.equal(wrong.status, 401);
});

test("http server returns 405 for GET on /mcp with valid auth", async () => {
  const res = await fetch(baseUrl + "/mcp", {
    method: "GET",
    headers: { Authorization: "Bearer " + ACCESS_TOKEN },
  });
  assert.equal(res.status, 405);
  assert.equal(res.headers.get("allow"), "POST");
});

test("http server handles initialize, notifications, tools/list, and tool calls", async () => {
  const initRes = await fetch(baseUrl + "/mcp", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + ACCESS_TOKEN,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1.0" } },
    }),
  });
  assert.equal(initRes.status, 200);
  const initBody = await initRes.json();
  assert.equal(initBody.result.serverInfo.name, "github-toolkit-mcp");

  const notifRes = await fetch(baseUrl + "/mcp", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + ACCESS_TOKEN,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
  });
  assert.equal(notifRes.status, 202);
  assert.equal(await notifRes.text(), "");

  const listRes = await fetch(baseUrl + "/mcp", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + ACCESS_TOKEN,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
  });
  assert.equal(listRes.status, 200);
  const listBody = await listRes.json();
  assert.equal(listBody.result.tools.length, 107);

  const meRes = await fetch(baseUrl + "/mcp", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + ACCESS_TOKEN,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "get_me", arguments: {} },
    }),
  });
  assert.equal(meRes.status, 200);
  const meBody = await meRes.json();
  assert.equal(JSON.parse(meBody.result.content[0].text).login, "Anton4ikk");
});

test("http server enforces request body size limit with 413", async () => {
  const smallServer = createHttpServer(
    {
      GITHUB_TOKEN: "test-token",
      GITHUB_API_URL: apiUrl,
      MCP_ACCESS_TOKEN: ACCESS_TOKEN,
    },
    { maxBodyBytes: 64 }
  );
  await new Promise((resolve) => smallServer.listen(0, "127.0.0.1", resolve));
  const { port } = smallServer.address();

  try {
    const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + ACCESS_TOKEN,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping", padding: "x".repeat(200) }),
    });
    assert.equal(res.status, 413);
  } finally {
    await new Promise((resolve) => smallServer.close(resolve));
  }
});

test("http CLI refuses to start when MCP_ACCESS_TOKEN is missing", async () => {
  const child = spawn(process.execPath, [HTTP_SCRIPT], {
    env: {
      PATH: process.env.PATH,
      GITHUB_TOKEN: "test-token",
      GITHUB_API_URL: apiUrl,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  let stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr += chunk.toString();
  });

  const code = await new Promise((resolve) => child.on("close", resolve));
  assert.equal(code, 1);
  assert.match(stderr, /MCP_ACCESS_TOKEN/);
});

test("http CLI starts, serves requests, and exits cleanly on SIGTERM", async () => {
  const child = spawn(process.execPath, [HTTP_SCRIPT], {
    env: {
      PATH: process.env.PATH,
      HOST: "127.0.0.1",
      PORT: "0",
      GITHUB_TOKEN: "test-token",
      GITHUB_API_URL: apiUrl,
      MCP_ACCESS_TOKEN: ACCESS_TOKEN,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  const listenUrl = await new Promise((resolve, reject) => {
    let stderr = "";
    const timer = setTimeout(() => reject(new Error("Timed out waiting for HTTP server startup: " + stderr)), 5000);
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
      const match = /http:\/\/127\.0\.0\.1:(\d+)\/mcp/.exec(stderr);
      if (match) {
        clearTimeout(timer);
        resolve(match[0]);
      }
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error("Server exited early with code " + code + ": " + stderr));
    });
  });

  const res = await fetch(listenUrl, {
    method: "POST",
    headers: {
      Authorization: "Bearer " + ACCESS_TOKEN,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 9, method: "ping" }),
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body.result, {});

  child.kill("SIGTERM");
  const exitCode = await new Promise((resolve) => child.on("close", resolve));
  assert.equal(exitCode, 0);
});

test("remote HTTP delete_file rejects default branch and commits a reviewed deletion on a feature branch", async () => {
  const name = "http-delete";
  const branch = "fix/cleanup";
  const path = "generated.conf";
  const repo = mock.addRepo("Anton4ikk", name, { files: { [path]: "test" }, branches: ["main", branch] });
  const expected_head_sha = repo.refs.get(branch);
  const sha = repo.trees.get(repo.commits.get(expected_head_sha).tree).get(path).sha;
  const args = { repo: name, branch, path, sha, expected_head_sha, message: "Remove generated file", confirm: true };
  const call = async (target) => {
    const res = await fetch(baseUrl + "/mcp", {
      method: "POST",
      headers: { Authorization: "Bearer " + ACCESS_TOKEN, "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 44, method: "tools/call", params: { name: "delete_file", arguments: { ...args, branch: target } } }),
    });
    assert.equal(res.status, 200);
    return res.json();
  };
  assert.equal((await call("main")).result.isError, true);
  assert.equal((await call(branch)).result.isError, undefined);
  assert.equal(mock.filesOn("Anton4ikk", name, branch)[path], undefined);
  assert.equal(mock.filesOn("Anton4ikk", name, "main")[path], "test");
});
