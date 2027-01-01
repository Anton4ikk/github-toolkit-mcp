import { GitHubError, InputError } from "./client.js";
import { tools, callTool } from "./tools/index.js";

export const SERVER_INFO = {
  name: "github-toolkit-mcp",
  title: "GitHub Toolkit MCP",
  version: "2.4.0",
};

export const SUPPORTED_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

const INSTRUCTIONS =
  "Full GitHub MCP server with repository creation and file commit tools. Reads work on any repository the token can access. Writes are limited to repositories owned by the token account. Deleting a file, merging a pull request, repository administration changes, GitHub App access changes, Actions variable writes and manual workflow dispatches require confirm: true. Updating an Actions variable requires a current snapshot; variables are non-secret configuration only. File deletion requires the current blob and branch HEAD SHAs, and is restricted to non-default branches. For ruleset or protection changes, read the current snapshot before replacing existing settings. There are no tools to delete repositories or force push.";

function makeResult(id, result) {
  return { jsonrpc: "2.0", id, result };
}

export function makeError(id, code, message, data) {
  return { jsonrpc: "2.0", id, error: { code, message, ...(data !== undefined ? { data } : {}) } };
}

function textResult(value, isError = false) {
  const text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  return { content: [{ type: "text", text }], ...(isError ? { isError: true } : {}) };
}

export function createMcpHandler(client, { onError } = {}) {
  async function handleMessage(msg) {
    if (!msg || typeof msg !== "object" || Array.isArray(msg) || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
      if (msg && typeof msg === "object" && msg.id !== undefined) {
        return makeError(msg.id, -32600, "Invalid Request");
      }
      return makeError(null, -32600, "Invalid Request");
    }

    const isNotification = msg.id === undefined || msg.id === null;
    const { method, params } = msg;

    if (isNotification) return null;

    switch (method) {
      case "initialize": {
        const requested = params && params.protocolVersion;
        const protocolVersion = SUPPORTED_VERSIONS.includes(requested) ? requested : SUPPORTED_VERSIONS[0];
        return makeResult(msg.id, {
          protocolVersion,
          capabilities: { tools: { listChanged: false } },
          serverInfo: SERVER_INFO,
          instructions: INSTRUCTIONS,
        });
      }
      case "ping":
        return makeResult(msg.id, {});
      case "tools/list":
        return makeResult(msg.id, {
          tools: tools.map(({ name, description, inputSchema, annotations }) => ({
            name,
            description,
            inputSchema,
            annotations,
          })),
        });
      case "tools/call": {
        const name = params && params.name;
        if (typeof name !== "string" || !tools.some((t) => t.name === name)) {
          return makeError(msg.id, -32602, "Unknown tool: " + String(name));
        }
        try {
          const result = await callTool(client, name, params.arguments);
          return makeResult(msg.id, textResult(result));
        } catch (err) {
          if (err instanceof InputError || err instanceof GitHubError) {
            return makeResult(msg.id, textResult(err.message, true));
          }
          if (onError) onError(name, err);
          return makeResult(
            msg.id,
            textResult("Unexpected error: " + (err && err.message ? err.message : String(err)), true)
          );
        }
      }
      default:
        return makeError(msg.id, -32601, "Method not found: " + method);
    }
  }

  async function handlePayload(payload) {
    if (Array.isArray(payload)) {
      if (payload.length === 0) {
        return makeError(null, -32600, "Invalid Request");
      }
      const responses = [];
      for (const item of payload) {
        const res = await handleMessage(item);
        if (res !== null) responses.push(res);
      }
      return responses.length > 0 ? responses : null;
    }
    return handleMessage(payload);
  }

  return { handleMessage, handlePayload };
}
