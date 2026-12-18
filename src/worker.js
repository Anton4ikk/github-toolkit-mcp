import { createClient, utf8ToBytes } from "./client.js";
import { createMcpHandler, makeError } from "./mcp.js";

function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...extraHeaders,
    },
  });
}

async function tokensEqual(a, b) {
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest("SHA-256", utf8ToBytes(a)),
    crypto.subtle.digest("SHA-256", utf8ToBytes(b)),
  ]);
  const ba = new Uint8Array(ha);
  const bb = new Uint8Array(hb);
  let diff = 0;
  for (let i = 0; i < ba.length; i++) {
    diff |= ba[i] ^ bb[i];
  }
  return diff === 0;
}

function extractBearerToken(header) {
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (!match) return null;
  const token = match[1].trim();
  return token.length > 0 ? token : null;
}

export default {
  async fetch(request, env = {}) {
    const url = new URL(request.url);
    if (url.pathname !== "/mcp") {
      return jsonResponse({ error: "Not found" }, 404);
    }

    const expectedToken = typeof env.MCP_ACCESS_TOKEN === "string" ? env.MCP_ACCESS_TOKEN.trim() : "";
    if (!expectedToken) {
      return jsonResponse({ error: "Server misconfigured: MCP_ACCESS_TOKEN is not set" }, 500);
    }

    const providedToken = extractBearerToken(request.headers.get("Authorization"));
    if (!providedToken || !(await tokensEqual(providedToken, expectedToken))) {
      return jsonResponse(
        { error: "Unauthorized" },
        401,
        { "WWW-Authenticate": "Bearer" }
      );
    }

    if (request.method !== "POST") {
      return jsonResponse(
        { error: "Method not allowed. Use POST /mcp for JSON-RPC requests." },
        405,
        { Allow: "POST" }
      );
    }

    let payload;
    try {
      const text = await request.text();
      payload = JSON.parse(text);
    } catch {
      return jsonResponse(makeError(null, -32700, "Parse error"), 400);
    }

    let client;
    try {
      client = createClient(env);
    } catch (err) {
      return jsonResponse({ error: err && err.message ? err.message : "Invalid server configuration" }, 500);
    }

    const handler = createMcpHandler(client, {
      onError(name, err) {
        console.error("Unexpected error in " + name + ":", err);
      },
    });

    const response = await handler.handlePayload(payload);
    if (response === null) {
      return new Response(null, { status: 202 });
    }
    return jsonResponse(response, 200);
  },
};
