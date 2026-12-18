#!/usr/bin/env node
import { createInterface } from "node:readline";
import { createClient, GitHubError, InputError } from "./client.js";
import { tools, callTool } from "./tools/index.js";

const SERVER_INFO = { name: "github-toolkit-mcp", title: "GitHub Toolkit MCP", version: "2.0.0" };
const SUPPORTED_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

let client;
try {
  client = createClient(process.env);
} catch (err) {
  process.stderr.write(err.message + "\n");
  process.exit(1);
}

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + "\n");
}

function reply(id, result) {
  send({ jsonrpc: "2.0", id, result });
}

function fail(id, code, message, data) {
  send({ jsonrpc: "2.0", id, error: { code, message, ...(data !== undefined ? { data } : {}) } });
}

function textResult(value, isError = false) {
  const text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  return { content: [{ type: "text", text }], ...(isError ? { isError: true } : {}) };
}

async function handle(msg) {
  if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
    if (msg && msg.id !== undefined) fail(msg.id, -32600, "Invalid Request");
    return;
  }
  const isNotification = msg.id === undefined || msg.id === null;
  const { method, params } = msg;

  if (isNotification) return;

  switch (method) {
    case "initialize": {
      const requested = params && params.protocolVersion;
      const protocolVersion = SUPPORTED_VERSIONS.includes(requested) ? requested : SUPPORTED_VERSIONS[0];
      reply(msg.id, {
        protocolVersion,
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions:
          "Full GitHub MCP server with repository creation and file commit tools. Reads work on any repository the token can access. Writes are limited to repositories owned by the token account. Merging a pull request requires confirm: true. There are no tools to delete repositories or force push.",
      });
      return;
    }
    case "ping":
      reply(msg.id, {});
      return;
    case "tools/list":
      reply(msg.id, {
        tools: tools.map(({ name, description, inputSchema, annotations }) => ({ name, description, inputSchema, annotations })),
      });
      return;
    case "tools/call": {
      const name = params && params.name;
      if (typeof name !== "string" || !tools.some((t) => t.name === name)) {
        fail(msg.id, -32602, "Unknown tool: " + String(name));
        return;
      }
      try {
        const result = await callTool(client, name, params.arguments);
        reply(msg.id, textResult(result));
      } catch (err) {
        if (err instanceof InputError || err instanceof GitHubError) {
          reply(msg.id, textResult(err.message, true));
        } else {
          process.stderr.write("Unexpected error in " + name + ": " + (err && err.stack ? err.stack : err) + "\n");
          reply(msg.id, textResult("Unexpected error: " + (err && err.message ? err.message : String(err)), true));
        }
      }
      return;
    }
    default:
      fail(msg.id, -32601, "Method not found: " + method);
  }
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
let queue = Promise.resolve();

rl.on("line", (line) => {
  if (!line.trim()) return;
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    fail(null, -32700, "Parse error");
    return;
  }
  queue = queue.then(() => handle(msg)).catch((err) => {
    process.stderr.write("Handler error: " + (err && err.stack ? err.stack : err) + "\n");
  });
});
