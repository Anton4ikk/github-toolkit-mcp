import {
  InputError, READ, DESTRUCTIVE, OWNER_PROP, REPO_PROP, PAGE_PROPS,
  checkBranch, checkInt, checkNonEmpty, checkOwner, resolveRepo, utf8ToBytes,
} from "../client.js";

const ID = { type: "integer", minimum: 1 };
const BRANCH = { type: "string", description: "Exact branch name, not a pattern" };
const CONFIRM = { type: "boolean", description: "Must be true after the owner has approved this exact change" };
const SNAPSHOT = { type: "string", description: "Snapshot returned by the corresponding get tool; read again if stale" };
const username = { type: "string", description: "GitHub login" };
const rule = {
  type: "object", properties: {
    type: { type: "string" },
    parameters: { type: "object", additionalProperties: true },
  }, required: ["type"], additionalProperties: false,
};
const actor = {
  type: "object", properties: {
    actor_id: { type: ["integer", "null"] },
    actor_type: { type: "string", enum: ["Integration", "RepositoryRole", "DeployKey", "User"] },
    bypass_mode: { type: "string", enum: ["always", "pull_request", "exempt"] },
  }, required: ["actor_type", "actor_id", "bypass_mode"], additionalProperties: false,
};
const stringList = { type: "array", items: { type: "string" }, maxItems: 100 };
const conditions = {
  type: "object", properties: {
    ref_name: { type: "object", properties: { include: stringList, exclude: stringList },
      required: ["include", "exclude"], additionalProperties: false },
  }, required: ["ref_name"], additionalProperties: false,
};
const RULE_FIELDS = {
  name: { type: "string" },
  target: { type: "string", enum: ["branch", "tag"] },
  enforcement: { type: "string", enum: ["active", "disabled"] },
  bypass_actors: { type: "array", items: actor, maxItems: 100 },
  conditions,
  rules: { type: "array", items: rule, maxItems: 100 },
};
const CREATE_FIELDS = Object.keys(RULE_FIELDS);
const configSchema = (required = []) => ({
  type: "object", properties: RULE_FIELDS, required, additionalProperties: false,
});
const PROTECTION_FIELDS = {
  required_status_checks: { type: ["object", "null"], additionalProperties: true },
  enforce_admins: { type: "boolean" },
  required_pull_request_reviews: { type: ["object", "null"], additionalProperties: true },
  restrictions: { type: "null", description: "Must be null for a personal repository" },
  required_linear_history: { type: "boolean" },
  allow_force_pushes: { type: "boolean" },
  allow_deletions: { type: "boolean" },
  block_creations: { type: "boolean" },
  required_conversation_resolution: { type: "boolean" },
  lock_branch: { type: "boolean" },
  allow_fork_syncing: { type: "boolean" },
};

const PR_POLICY_FIELDS = {
  has_pull_requests: { type: "boolean" },
  pull_request_creation_policy: { type: "string", enum: ["all", "collaborators_only"] },
  allow_auto_merge: { type: "boolean" },
  allow_squash_merge: { type: "boolean" },
  allow_merge_commit: { type: "boolean" },
  allow_rebase_merge: { type: "boolean" },
  delete_branch_on_merge: { type: "boolean" },
};

function prPolicy(repo) {
  const values = {};
  for (const key of Object.keys(PR_POLICY_FIELDS)) {
    if (Object.hasOwn(repo, key)) values[key] = repo[key];
  }
  return values;
}

function confirm(args) {
  if (args.confirm !== true) throw new InputError("Refusing administration change: pass confirm: true after reviewing the exact change.");
}

function object(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new InputError(label + " must be an object");
  return value;
}

function allowedKeys(value, properties, label) {
  object(value, label);
  for (const key of Object.keys(value)) {
    if (!Object.hasOwn(properties, key)) throw new InputError("Unknown " + label + " field: " + key);
  }
  if (JSON.stringify(value).length > 65536) throw new InputError(label + " exceeds 64 KiB of JSON characters");
}

function validateList(value, label, check) {
  if (!Array.isArray(value) || value.length > 100) throw new InputError(label + " must be an array of at most 100 entries");
  for (const item of value) check(item);
}

function validateConfig(config, create) {
  allowedKeys(config, RULE_FIELDS, "configuration");
  if (create) {
    for (const key of CREATE_FIELDS) {
      if (!Object.hasOwn(config, key)) throw new InputError("configuration." + key + " is required when creating a ruleset");
    }
  } else if (Object.keys(config).length === 0) throw new InputError("configuration must include at least one change");
  if (Object.hasOwn(config, "name")) checkNonEmpty(config.name, "name");
  if (Object.hasOwn(config, "target") && !["branch", "tag"].includes(config.target)) throw new InputError("target must be branch or tag");
  if (Object.hasOwn(config, "enforcement") && !["active", "disabled"].includes(config.enforcement)) {
    throw new InputError("enforcement must be active or disabled; evaluate mode is not supported on personal Pro");
  }
  if (Object.hasOwn(config, "conditions")) {
    allowedKeys(config.conditions, conditions.properties, "conditions");
    const refs = config.conditions.ref_name;
    allowedKeys(refs, conditions.properties.ref_name.properties, "conditions.ref_name");
    for (const key of ["include", "exclude"]) {
      validateList(refs[key], key, (v) => checkNonEmpty(v, key));
    }
    if (!refs.include.length) throw new InputError("At least one explicit ref include pattern is required");
  }
  if (Object.hasOwn(config, "bypass_actors")) {
    validateList(config.bypass_actors, "bypass_actors", (v) => {
      allowedKeys(v, actor.properties, "bypass actor");
      if (!["Integration", "RepositoryRole", "User", "DeployKey"].includes(v.actor_type)) {
        throw new InputError("Only personal-repository bypass actor types are supported");
      }
      if (!["always", "pull_request", "exempt"].includes(v.bypass_mode)) throw new InputError("An explicit bypass_mode is required");
      if (v.bypass_mode === "exempt") {
        if (create) throw new InputError("Create the ruleset without exemptions first, then update it after verifying the separate PR and CI gate");
        if (v.actor_type !== "RepositoryRole" || v.actor_id !== 5) throw new InputError("Exempt is limited to repository administrators");
      }
      if (v.actor_type === "DeployKey") {
        if (v.actor_id !== null || v.bypass_mode !== "always") throw new InputError("DeployKey needs actor_id: null and bypass_mode: always");
      } else checkInt(v.actor_id, "actor_id");
    });
  }
  if (Object.hasOwn(config, "rules")) {
    validateList(config.rules, "rules", (v) => {
      allowedKeys(v, rule.properties, "rule");
      checkNonEmpty(v.type, "rule.type");
      if (Object.hasOwn(v, "parameters")) object(v.parameters, "rule.parameters");
    });
    if (!config.rules.length) throw new InputError("Use enforcement: disabled instead of replacing all rules with an empty list");
  }
  return config;
}

function canonical(value) {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object") {
    return "{" + Object.keys(value).sort().map((key) => JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}";
  }
  return JSON.stringify(value);
}

async function snapshot(path, value) {
  const digest = await crypto.subtle.digest("SHA-256", utf8ToBytes(canonical([path, value])));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function withSnapshot(path, value) {
  return { snapshot: await snapshot(path, value), configuration: value };
}

async function requireSnapshot(expected, path, value) {
  if (typeof expected !== "string" || expected !== await snapshot(path, value)) {
    throw new InputError("Configuration changed or snapshot missing. Read the current configuration again and review before retrying.");
  }
}

function schema(props = {}, required = []) {
  return { type: "object", properties: { owner: OWNER_PROP, repo: REPO_PROP, ...props },
    required: ["repo", ...required], additionalProperties: false };
}

function tool(name, description, props, required, write, run) {
  return { name, description, inputSchema: schema(props, required), annotations: write ? DESTRUCTIVE : READ,
    async run(client, args) {
      if (write) confirm(args);
      const repository = await resolveRepo(client, args, { write });
      let actual;
      if (write) {
        actual = await client.request("GET", repository.root);
        const expected = repository.owner + "/" + repository.repo;
        if (actual.full_name?.toLowerCase() !== expected.toLowerCase() ||
            actual.owner?.login?.toLowerCase() !== repository.me.toLowerCase() ||
            actual.owner?.type !== "User") {
          throw new InputError("Refusing administration change: personal repository ownership could not be verified");
        }
      }
      return run(client, repository, args, actual);
    },
  };
}

function rulesetPath(root, args) {
  return root + "/rulesets/" + checkInt(args.ruleset_id, "ruleset_id");
}

function verifyLocalRuleset(repository, value) {
  if (value.source_type !== "Repository" || typeof value.source !== "string" ||
      value.source.toLowerCase() !== (repository.owner + "/" + repository.repo).toLowerCase()) {
    throw new InputError("Refusing to modify an inherited or unverified ruleset");
  }
  if (!Array.isArray(value.bypass_actors)) {
    throw new InputError("Full ruleset bypass information is unavailable; verify Administration permission before writing");
  }
}

// Exempt differs from Always: GitHub skips rule evaluation and emits no bypass
// audit event. Permit it only on an isolated owner gate, with a separate active
// non-bypassable rule covering the very same refs. This is a preflight, not
// a lock against concurrent or later policy changes.
async function verifyExemption(client, repository, next) {
  const actors = next.bypass_actors;
  if (!Array.isArray(actors) || !actors.some((entry) => entry.bypass_mode === "exempt")) return;
  if (actors.length !== 1 || actors[0].actor_type !== "RepositoryRole" || actors[0].actor_id !== 5 ||
      next.target !== "branch" || next.rules?.length !== 1) {
    throw new InputError("Exempt is limited to a single repository admin on an isolated branch ruleset");
  }
  const rule = next.rules[0];
  const review = rule.type === "pull_request" && rule.parameters?.require_code_owner_review === true;
  if (rule.type !== "update" && !review) throw new InputError("Exempt is limited to isolated update authority or code-owner review, never a CI or general PR gate");
  let candidates = 0;
  for (let page = 1; page <= 5; page++) {
    const list = await client.request("GET", repository.root + "/rulesets", { query: { includes_parents: false, per_page: 100, page } });
    if (!Array.isArray(list)) break;
    for (const summary of list) {
      if (summary.id === next.id || summary.source_type !== "Repository" || summary.enforcement !== "active" || summary.target !== "branch") continue;
      if (++candidates > 20) throw new InputError("Exempt refused: too many ruleset candidates for bounded verification");
      const gate = await client.request("GET", repository.root + "/rulesets/" + checkInt(summary.id, "ruleset_id"));
      if (gate.source_type !== "Repository" || gate.source?.toLowerCase() !== (repository.owner + "/" + repository.repo).toLowerCase() ||
          gate.target !== "branch" || gate.enforcement !== "active" ||
          !Array.isArray(gate.bypass_actors) || gate.bypass_actors.length ||
          canonical(gate.conditions) !== canonical(next.conditions) || !Array.isArray(gate.rules)) continue;
      const types = new Set(gate.rules.map((entry) => entry.type));
      const checks = gate.rules.find((entry) => entry.type === "required_status_checks")?.parameters?.required_status_checks;
      if (types.has("pull_request") && types.has("non_fast_forward") && types.has("deletion") &&
          Array.isArray(checks) && checks.length && checks.every((check) => check.integration_id > 0)) return;
    }
    if (list.length < 100) break;
  }
  throw new InputError("Exempt refused: no separate active PR, pinned CI, deletion and force-push gate with identical ref conditions and no bypass actors");
}

function protectionPath(root, args) {
  return root + "/branches/" + encodeURIComponent(checkBranch(args.branch)) + "/protection";
}

async function readProtection(client, path) {
  try {
    return await client.request("GET", path);
  } catch (err) {
    // A generic 404 can hide missing permission, repository or branch. Do not treat it as unprotected.
    if (err.status === 404 && /branch not protected/i.test(err.details?.message ?? "")) return null;
    throw err;
  }
}

function collaboratorPath(repository, args, write = false) {
  const name = checkOwner(args.username);
  if (write && repository.me && name.toLowerCase() === repository.me.toLowerCase()) throw new InputError("Cannot change the repository owner's collaborator access");
  return repository.root + "/collaborators/" + name;
}

export const adminTools = [
  tool("get_repository_pull_request_policy", "Read who may create PRs, whether PRs are enabled, allowed merge methods and auto-merge settings; returns a snapshot.", {}, [], false,
    async (client, { root }) => withSnapshot(root, prPolicy(await client.request("GET", root)))),
  tool("update_repository_pull_request_policy", "Change only supplied PR creation or merge settings on an owned personal repository. No visibility, default branch or other repository settings can be changed. Requires current snapshot and confirm: true.", { configuration: { type: "object", properties: PR_POLICY_FIELDS, additionalProperties: false }, expected_snapshot: SNAPSHOT, confirm: CONFIRM }, ["configuration", "expected_snapshot", "confirm"], true,
    async (client, { root }, args, actual) => {
      const body = args.configuration;
      allowedKeys(body, PR_POLICY_FIELDS, "configuration");
      if (!Object.keys(body).length) throw new InputError("At least one explicit PR policy setting is required");
      const before = prPolicy(actual);
      for (const [key, value] of Object.entries(body)) {
        if (!Object.hasOwn(before, key)) throw new InputError("GitHub did not expose " + key + "; cannot verify current setting");
        if (key === "pull_request_creation_policy") {
          if (!["all", "collaborators_only"].includes(value)) throw new InputError("Invalid pull_request_creation_policy");
        } else if (typeof value !== "boolean") throw new InputError(key + " must be boolean");
      }
      await requireSnapshot(args.expected_snapshot, root, before);
      const updated = prPolicy(await client.request("PATCH", root, { body }));
      for (const [key, value] of Object.entries(body)) {
        if (updated[key] !== value) throw new InputError("GitHub returned an unexpected value for " + key + "; inspect the current policy before retrying");
      }
      return withSnapshot(root, updated);
    }),
  tool("list_repository_rulesets", "List repository rulesets, including inherited rulesets by default.", { include_parents: { type: "boolean" }, ...PAGE_PROPS }, [], false,
    (client, { root }, args) => client.request("GET", root + "/rulesets", { query: { includes_parents: args.include_parents !== false, per_page: args.per_page || 30, page: args.page } })),
  tool("get_repository_ruleset", "Read one ruleset and its snapshot for safe updates or deletion.", { ruleset_id: ID }, ["ruleset_id"], false,
    async (client, { root }, args) => {
      const path = rulesetPath(root, args);
      return withSnapshot(path, await client.request("GET", path));
    }),
  tool("get_branch_rules", "List active ruleset rules that apply to an exact branch (not legacy branch protection).", { branch: BRANCH, ...PAGE_PROPS }, ["branch"], false,
    (client, { root }, args) => client.request("GET", root + "/rules/branches/" + encodeURIComponent(checkBranch(args.branch)), { query: { per_page: args.per_page || 30, page: args.page } })),
  tool("create_repository_ruleset", "Create a branch/tag ruleset on an owned repository. Explicit enforcement, targets, rules and bypass list required. confirm: true.", { configuration: configSchema(CREATE_FIELDS), confirm: CONFIRM }, ["configuration", "confirm"], true,
    (client, { root }, args) => client.request("POST", root + "/rulesets", { body: validateConfig(args.configuration, true) })),
  tool("update_repository_ruleset", "Update only supplied ruleset fields. Arrays replace whole arrays. Requires a current snapshot and confirm: true; inherited rulesets are refused.", { ruleset_id: ID, configuration: configSchema(), expected_snapshot: SNAPSHOT, confirm: CONFIRM }, ["ruleset_id", "configuration", "expected_snapshot", "confirm"], true,
    async (client, repository, args) => {
      const body = validateConfig(args.configuration, false);
      const path = rulesetPath(repository.root, args);
      const before = await client.request("GET", path);
      verifyLocalRuleset(repository, before);
      await requireSnapshot(args.expected_snapshot, path, before);
      await verifyExemption(client, repository, { ...before, ...body });
      return client.request("PUT", path, { body });
    }),
  tool("delete_ruleset", "Delete exactly one repository ruleset (not a repository). Prefer disabling it first. Requires current snapshot and confirm: true.", { ruleset_id: ID, expected_snapshot: SNAPSHOT, confirm: CONFIRM }, ["ruleset_id", "expected_snapshot", "confirm"], true,
    async (client, repository, args) => {
      const path = rulesetPath(repository.root, args);
      const before = await client.request("GET", path);
      verifyLocalRuleset(repository, before);
      await requireSnapshot(args.expected_snapshot, path, before);
      await client.request("DELETE", path);
      return { deleted: true, ruleset_id: args.ruleset_id };
    }),
  tool("get_branch_protection", "Read classic branch protection and its snapshot. A confirmed unprotected branch returns configuration: null. Rulesets are separate.", { branch: BRANCH }, ["branch"], false,
    async (client, { root }, args) => {
      const path = protectionPath(root, args);
      return withSnapshot(path, await readProtection(client, path));
    }),
  tool("replace_branch_protection", "Replace classic branch protection for one existing branch on an owned personal repository. All listed settings must be explicit; separate signature rules are not managed here. Prefer rulesets for new policies. Requires current snapshot and confirm: true.", { branch: BRANCH, configuration: { type: "object", properties: PROTECTION_FIELDS, required: Object.keys(PROTECTION_FIELDS), additionalProperties: false }, expected_snapshot: SNAPSHOT, confirm: CONFIRM }, ["branch", "configuration", "expected_snapshot", "confirm"], true,
    async (client, { root }, args) => {
      const config = args.configuration;
      allowedKeys(config, PROTECTION_FIELDS, "configuration");
      for (const [key, spec] of Object.entries(PROTECTION_FIELDS)) {
        if (!Object.hasOwn(config, key)) throw new InputError("Explicit configuration." + key + " is required for full replacement");
        if (spec.type === "boolean" && typeof config[key] !== "boolean") throw new InputError(key + " must be boolean");
        if (spec.type === "null" && config[key] !== null) throw new InputError("Legacy actor restrictions are organization-only; use Rulesets instead");
        if (Array.isArray(spec.type) && config[key] !== null) object(config[key], key);
      }
      const path = protectionPath(root, args);
      await requireSnapshot(args.expected_snapshot, path, await readProtection(client, path));
      return client.request("PUT", path, { body: config });
    }),
  tool("get_repository_collaborator_permission", "Read the effective permissions of one collaborator.", { username }, ["username"], false,
    (client, repository, args) => client.request("GET", collaboratorPath(repository, args) + "/permission")),
  tool("invite_repository_collaborator", "Invite a person as a write collaborator to an owned personal repository. This grants access to private code; requires confirm: true.", { username, confirm: CONFIRM }, ["username", "confirm"], true,
    async (client, repository, args) => {
      const invitation = await client.request("PUT", collaboratorPath(repository, args, true), { body: { permission: "push" } });
      return invitation ? { invited: true, invitation } : { already_collaborator: true };
    }),
  tool("remove_repository_collaborator", "Remove one collaborator from an owned personal repository. May delete their private fork. Requires confirm: true.", { username, confirm: CONFIRM }, ["username", "confirm"], true,
    async (client, repository, args) => {
      await client.request("DELETE", collaboratorPath(repository, args, true));
      return { removed: true, username: args.username };
    }),
  tool("list_repository_invitations", "List pending repository collaborator invitations.", PAGE_PROPS, [], false,
    (client, { root }, args) => client.request("GET", root + "/invitations", { query: { per_page: args.per_page || 30, page: args.page } })),
  tool("cancel_repository_invitation", "Cancel one pending invitation on an owned repository. Requires confirm: true.", { invitation_id: ID, confirm: CONFIRM }, ["invitation_id", "confirm"], true,
    async (client, { root }, args) => {
      const id = checkInt(args.invitation_id, "invitation_id");
      await client.request("DELETE", root + "/invitations/" + id);
      return { cancelled: true, invitation_id: id };
    }),
];
