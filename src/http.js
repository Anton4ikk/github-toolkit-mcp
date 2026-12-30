#!/usr/bin/env node
import { webcrypto } from "node:crypto";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { createClient } from "./client.js";
import worker from "./worker.js";

// Node 18 does not always expose Web Crypto globally.
if (!globalThis.crypto) globalThis.crypto = webcrypto;

const DEFAULT_HOST = "127.0.0.1";
const DEFAULT_PORT = 8787;
const DEFAULT_MAX_BODY_BYTES = 10 * 1024 * 1024;

class PayloadTooLargeError extends Error {}

function parsePort(value) {
  if (value === undefined || value === null || value === "") return DEFAULT_PORT;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error("PORT must be an integer between 0 and 65535");
  }
  return port;
}

function parseMaxBodyBytes(value) {
  if (value === undefined || value === null || value === "") return DEFAULT_MAX_BODY_BYTES;
  const bytes = Number(value);
  if (!Number.isInteger(bytes) || bytes <= 0) {
    throw new Error("MAX_BODY_BYTES must be a positive integer");
  }
  return bytes;
}

function readBody(req, maxBytes) {
  return new Promise((resolveBody, rejectBody) => {
    const chunks = [];
    let total = 0;
    let settled = false;

    req.on("data", (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        settled = true;
        rejectBody(new PayloadTooLargeError("Request body exceeds maximum allowed size"));
        req.resume();
        return;
      }
      chunks.push(chunk);
    });

    req.on("end", () => {
      if (settled) return;
      settled = true;
      resolveBody(Buffer.concat(chunks));
    });

    req.on("error", (err) => {
      if (settled) return;
      settled = true;
      rejectBody(err);
    });
  });
}

export function createHttpServer(env = process.env, options = {}) {
  const maxBodyBytes = options.maxBodyBytes ?? parseMaxBodyBytes(env.MAX_BODY_BYTES);

  return createServer(async (req, res) => {
    try {
      const hostHeader = req.headers.host || DEFAULT_HOST;
      let url;
      try {
        url = new URL(req.url || "/", "http://" + hostHeader);
      } catch {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Invalid request URL" }));
        return;
      }

      const method = req.method || "GET";
      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers)) {
        if (value === undefined) continue;
        if (Array.isArray(value)) {
          for (const item of value) headers.append(key, item);
        } else {
          headers.set(key, value);
        }
      }

      const init = { method, headers };
      if (method !== "GET" && method !== "HEAD") {
        const body = await readBody(req, maxBodyBytes);
        if (body.length > 0) {
          init.body = body;
        }
      }

      const webRequest = new Request(url, init);
      const webResponse = await worker.fetch(webRequest, env);

      const responseHeaders = {};
      webResponse.headers.forEach((value, key) => {
        responseHeaders[key] = value;
      });
      res.writeHead(webResponse.status, responseHeaders);

      if (webResponse.status === 202 || webResponse.status === 204 || method === "HEAD") {
        res.end();
        return;
      }

      const buf = Buffer.from(await webResponse.arrayBuffer());
      res.end(buf);
    } catch (err) {
      if (err instanceof PayloadTooLargeError) {
        if (!res.headersSent) {
          res.writeHead(413, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: err.message }));
        }
        return;
      }
      process.stderr.write("HTTP server error: " + (err && err.stack ? err.stack : err) + "\n");
      if (!res.headersSent) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Internal server error" }));
      } else {
        res.end();
      }
    }
  });
}

export function startHttpServer(env = process.env) {
  const expectedToken = typeof env.MCP_ACCESS_TOKEN === "string" ? env.MCP_ACCESS_TOKEN.trim() : "";
  if (!expectedToken) {
    throw new Error("MCP_ACCESS_TOKEN is required to run the HTTP server.");
  }
  createClient(env);

  const host = typeof env.HOST === "string" && env.HOST.trim() ? env.HOST.trim() : DEFAULT_HOST;
  const port = parsePort(env.PORT);
  const server = createHttpServer(env);

  server.listen(port, host, () => {
    const addr = server.address();
    const listenHost = typeof addr === "object" && addr ? addr.address : host;
    const listenPort = typeof addr === "object" && addr ? addr.port : port;
    const displayHost = listenHost.includes(":") ? "[" + listenHost + "]" : listenHost;
    process.stderr.write(`github-toolkit-mcp HTTP server listening on http://${displayHost}:${listenPort}/mcp\n`);
  });

  function shutdown(signal) {
    process.stderr.write(`Received ${signal}, shutting down HTTP server...\n`);
    const forceTimer = setTimeout(() => process.exit(0), 5000);
    forceTimer.unref();
    server.close(() => {
      clearTimeout(forceTimer);
      process.exit(0);
    });
  }

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));

  return server;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    startHttpServer(process.env);
  } catch (err) {
    process.stderr.write((err && err.message ? err.message : String(err)) + "\n");
    process.exit(1);
  }
}
