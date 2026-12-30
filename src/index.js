#!/usr/bin/env node
import { webcrypto } from "node:crypto";
import { createInterface } from "node:readline";
import { createClient } from "./client.js";
import { createMcpHandler, makeError } from "./mcp.js";

// Node 18 does not always expose Web Crypto globally.
if (!globalThis.crypto) globalThis.crypto = webcrypto;

let client;
try {
  client = createClient(process.env);
} catch (err) {
  process.stderr.write(err.message + "\n");
  process.exit(1);
}

const handler = createMcpHandler(client, {
  onError(name, err) {
    process.stderr.write("Unexpected error in " + name + ": " + (err && err.stack ? err.stack : err) + "\n");
  },
});

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + "\n");
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
let queue = Promise.resolve();

rl.on("line", (line) => {
  if (!line.trim()) return;
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    send(makeError(null, -32700, "Parse error"));
    return;
  }
  queue = queue
    .then(async () => {
      const response = await handler.handlePayload(msg);
      if (response !== null) send(response);
    })
    .catch((err) => {
      process.stderr.write("Handler error: " + (err && err.stack ? err.stack : err) + "\n");
    });
});
