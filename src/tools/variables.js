import {
  InputError, READ, DESTRUCTIVE, OWNER_PROP, REPO_PROP, PAGE_PROPS,
  checkInt, resolveRepo, utf8ToBytes, bytesToUtf8,
} from "../client.js";

const NAME = { type: "string", description: "Repository Actions variable name (letters, digits, underscores; case-insensitive)" };
const VALUE = { type: "string", description: "Non-secret configuration value, at most 48 KiB in UTF-8" };
const CONFIRM = { type: "boolean", description: "Must be true after the owner has approved this exact name and value" };
const EXPECTED = { type: "string", description: "Current snapshot from get_repository_variable" };

function checkedName(value) {
  // GitHub names are case-insensitive; a conservative length bound also
  // prevents oversize request paths. Do not silently trim or sanitize names.
  if (typeof value !== "string" || !/^[A-Za-z_][A-Za-z0-9_]{0,99}$/.test(value) ||
      /^GITHUB_/i.test(value)) {
    throw new InputError("Variable name must be 1–100 ASCII letters, digits or underscores, must not start with a digit or GITHUB_");
  }
  return value.toUpperCase();
}

function checkedValue(value) {
  if (typeof value !== "string" || value.includes("\0") || utf8ToBytes(value).length > 48 * 1024 ||
      bytesToUtf8(utf8ToBytes(value), { fatal: true }) !== value) {
    throw new InputError("Variable value must be valid Unicode text, without NUL, at most 48 KiB in UTF-8. Never use variables for secrets.");
  }
  return value;
}

function metadata(row, name) {
  if (!row || typeof row.name !== "string" || (name !== undefined && row.name.toUpperCase() !== name) ||
      typeof row.created_at !== "string" || typeof row.updated_at !== "string" || typeof row.value !== "string") {
    throw new InputError("GitHub returned an unexpected Actions variable response; refusing to proceed");
  }
  return { name: row.name.toUpperCase(), created_at: row.created_at, updated_at: row.updated_at };
}

async function currentSnapshot(path, row) {
  const fields = metadata(row);
  const digest = await crypto.subtle.digest("SHA-256", utf8ToBytes(JSON.stringify([
    path.toLowerCase(), fields.name, fields.created_at, fields.updated_at, row.value,
  ])));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

function tool(name, description, props, required, write, run) {
  return {
    name, description,
    inputSchema: {
      type: "object", properties: { owner: OWNER_PROP, repo: REPO_PROP, ...props },
      required: ["repo", ...required], additionalProperties: false,
    },
    annotations: write ? DESTRUCTIVE : READ,
    async run(client, args) {
      // The MCP handler does not itself enforce the JSON schema.
      for (const key of Object.keys(args)) {
        if (key !== "owner" && key !== "repo" && !Object.hasOwn(props, key)) {
          throw new InputError("Unexpected Actions variable argument");
        }
      }
      if (write && args.confirm !== true) {
        throw new InputError("Refusing variable change: pass confirm: true after reviewing the exact non-secret name and value");
      }
      const varName = Object.hasOwn(props, "name") ? checkedName(args.name) : undefined;
      const value = write ? checkedValue(args.value) : undefined;
      const repository = await resolveRepo(client, args, { write });
      if (write) {
        const actual = await client.request("GET", repository.root);
        const expected = repository.owner + "/" + repository.repo;
        if (actual?.full_name?.toLowerCase() !== expected.toLowerCase() ||
            actual?.owner?.login?.toLowerCase() !== repository.me.toLowerCase() ||
            actual?.owner?.type !== "User") {
          throw new InputError("Refusing variable change: personal repository ownership could not be verified");
        }
      }
      const collection = repository.root + "/actions/variables";
      const path = varName === undefined ? undefined : collection + "/" + encodeURIComponent(varName);
      return run(client, args, collection, path, varName, value);
    },
  };
}

async function get(client, path, name, allow404 = false) {
  const row = await client.request("GET", path, { allow404 });
  if (row === null && allow404) return null;
  metadata(row, name);
  return row;
}

async function verifiedWrite(client, path, name, expectedValue, operation) {
  let row;
  try {
    row = await get(client, path, name);
  } catch {
    // POST/PATCH has already returned success; do not retry an uncertain read.
    throw new InputError("GitHub accepted the variable write, but readback failed. Read the current variable before retrying.");
  }
  if (row.value !== expectedValue) {
    throw new InputError("GitHub accepted the variable write, but the readback value differs. Read the current variable before retrying.");
  }
  return { operation, ...metadata(row, name), snapshot: await currentSnapshot(path, row) };
}

export const variableTools = [
  tool("list_repository_variables",
    "List repository-level GitHub Actions variables (names and timestamps only, never values). Not Secrets or environment variables.",
    PAGE_PROPS, [], false, async (client, args, collection) => {
      const per_page = args.per_page === undefined ? 30 : checkInt(args.per_page, "per_page");
      if (per_page > 100) throw new InputError("per_page must be at most 100");
      const page = args.page === undefined ? 1 : checkInt(args.page, "page");
      const result = await client.request("GET", collection, { query: { per_page, page } });
      if (!Number.isSafeInteger(result?.total_count) || result.total_count < 0 || !Array.isArray(result.variables)) {
        throw new InputError("GitHub returned an unexpected Actions variable list");
      }
      return { total_count: result.total_count, variables: result.variables.map(row => metadata(row)) };
    }),
  tool("get_repository_variable",
    "Read one repository-level Actions variable's metadata and snapshot. Set include_value: true to explicitly read its non-secret value.",
    { name: NAME, include_value: { type: "boolean", description: "Explicitly return the non-secret value; defaults to false" } },
    ["name"], false, async (client, args, _collection, path, name) => {
      if (args.include_value !== undefined && typeof args.include_value !== "boolean") {
        throw new InputError("include_value must be a boolean");
      }
      const row = await get(client, path, name);
      return { ...metadata(row, name), snapshot: await currentSnapshot(path, row),
        ...(args.include_value === true ? { value: row.value } : {}) };
    }),
  tool("create_repository_variable",
    "Create one non-secret repository Actions variable in a verified owned personal repository. Requires confirm: true; refuses an existing name and never overwrites it.",
    { name: NAME, value: VALUE, confirm: CONFIRM }, ["name", "value", "confirm"], true,
    async (client, _args, collection, path, name, value) => {
      if (await get(client, path, name, true) !== null) {
        throw new InputError("Variable already exists. Read it and use update_repository_variable instead.");
      }
      await client.request("POST", collection, { body: { name, value } });
      return verifiedWrite(client, path, name, value, "created");
    }),
  tool("update_repository_variable",
    "Replace one existing non-secret repository Actions variable value (no rename). Requires confirm: true and a fresh snapshot; refuses observed changes or missing names. GitHub does not provide an atomic compare-and-set.",
    { name: NAME, value: VALUE, expected_snapshot: EXPECTED, confirm: CONFIRM },
    ["name", "value", "expected_snapshot", "confirm"], true,
    async (client, args, _collection, path, name, value) => {
      if (typeof args.expected_snapshot !== "string" || !/^[0-9a-f]{64}$/.test(args.expected_snapshot)) {
        throw new InputError("A fresh expected_snapshot from get_repository_variable is required");
      }
      const row = await get(client, path, name);
      const snapshot = await currentSnapshot(path, row);
      if (args.expected_snapshot !== snapshot) {
        throw new InputError("Variable changed or snapshot missing. Read the current variable again and review before retrying.");
      }
      if (row.value === value) return { operation: "unchanged", ...metadata(row, name), snapshot };
      await client.request("PATCH", path, { body: { value } });
      return verifiedWrite(client, path, name, value, "updated");
    }),
];
