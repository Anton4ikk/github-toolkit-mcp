import {
  InputError,
  READ,
  DESTRUCTIVE,
  PAGE_PROPS,
  checkInt,
} from "../client.js";

const INSTALLATION_ID = { type: "integer", minimum: 1, description: "GitHub App installation ID" };
const REPOSITORY_ID = {
  type: "integer",
  minimum: 1,
  description: "Numeric repository ID (from list_installation_repositories or get_repository)",
};

// Keep numeric-ID operations inside the same personal account as ordinary repo writes.
async function verifyInstallationChange(client, iid, rid) {
  const me = (await client.login()).toLowerCase();
  let installation;
  for (let page = 1; page <= 10; page++) {
    const result = await client.request("GET", "/user/installations", { query: { per_page: 100, page } });
    if (!Array.isArray(result.installations)) throw new InputError("Unable to verify installation ownership");
    installation = result.installations.find((item) => item.id === iid);
    if (installation || result.installations.length < 100) break;
  }
  if (!installation || installation.account?.login?.toLowerCase() !== me || installation.account?.type !== "User") {
    throw new InputError("Refusing to modify an installation not verified as owned by the authenticated personal account");
  }
  // GitHub validates selected-vs-all and last-repository removal; do not broaden access automatically.
  let repository;
  for (let page = 1; page <= 10; page++) {
    const repos = await client.request("GET", "/user/repos", { query: { affiliation: "owner", per_page: 100, page } });
    if (!Array.isArray(repos)) throw new InputError("Unable to verify repository ownership");
    repository = repos.find((item) => item.id === rid);
    if (repository || repos.length < 100) break;
  }
  if (!repository || repository.owner?.login?.toLowerCase() !== me) {
    throw new InputError("Refusing to modify access to a repository not verified as owned by the authenticated account");
  }
}

export const appTools = [
  {
    name: "list_user_installations",
    description: "List GitHub App installations accessible to the authenticated user.",
    inputSchema: {
      type: "object",
      properties: { ...PAGE_PROPS },
      additionalProperties: false,
    },
    annotations: READ,
    async run(client, args) {
      return client.request("GET", "/user/installations", {
        query: { per_page: args.per_page || 30, page: args.page },
      });
    },
  },
  {
    name: "list_installation_repositories",
    description: "List repositories accessible to a GitHub App installation.",
    inputSchema: {
      type: "object",
      properties: {
        installation_id: INSTALLATION_ID,
        ...PAGE_PROPS,
      },
      required: ["installation_id"],
      additionalProperties: false,
    },
    annotations: READ,
    async run(client, args) {
      const iid = checkInt(args.installation_id, "installation_id");
      return client.request("GET", "/user/installations/" + iid + "/repositories", {
        query: { per_page: args.per_page || 30, page: args.page },
      });
    },
  },
  {
    name: "add_repository_to_installation",
    description: "Add a single repository to a GitHub App installation whose repository_selection is 'selected'. Requires confirm: true because this grants access to code.",
    inputSchema: {
      type: "object",
      properties: {
        installation_id: INSTALLATION_ID,
        repository_id: REPOSITORY_ID,
        confirm: { type: "boolean", description: "Must be true to grant access to this repository" },
      },
      required: ["installation_id", "repository_id", "confirm"],
      additionalProperties: false,
    },
    annotations: DESTRUCTIVE,
    async run(client, args) {
      const iid = checkInt(args.installation_id, "installation_id");
      const rid = checkInt(args.repository_id, "repository_id");
      if (args.confirm !== true) throw new InputError("Refusing to grant repository access: pass confirm: true.");
      await verifyInstallationChange(client, iid, rid);
      await client.request("PUT", "/user/installations/" + iid + "/repositories/" + rid);
      return { added: true, installation_id: iid, repository_id: rid };
    },
  },
  {
    name: "remove_repository_from_installation",
    description: "Remove a single repository from a GitHub App installation whose repository_selection is 'selected'. Requires confirm: true. Fails with 422 if the app has access to all repositories or if this is its last selected repository.",
    inputSchema: {
      type: "object",
      properties: {
        installation_id: INSTALLATION_ID,
        repository_id: REPOSITORY_ID,
        confirm: { type: "boolean", description: "Must be true to remove the repository from the installation" },
      },
      required: ["installation_id", "repository_id", "confirm"],
      additionalProperties: false,
    },
    annotations: DESTRUCTIVE,
    async run(client, args) {
      if (args.confirm !== true) {
        throw new InputError(
          "Refusing to remove repository from installation: pass confirm: true to confirm this removal."
        );
      }
      const iid = checkInt(args.installation_id, "installation_id");
      const rid = checkInt(args.repository_id, "repository_id");
      await verifyInstallationChange(client, iid, rid);
      await client.request("DELETE", "/user/installations/" + iid + "/repositories/" + rid);
      return { removed: true, installation_id: iid, repository_id: rid };
    },
  },
];
