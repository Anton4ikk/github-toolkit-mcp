import {
  InputError,
  READ,
  WRITE,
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
    description: "Add a single repository to a GitHub App installation whose repository_selection is 'selected'.",
    inputSchema: {
      type: "object",
      properties: {
        installation_id: INSTALLATION_ID,
        repository_id: REPOSITORY_ID,
      },
      required: ["installation_id", "repository_id"],
      additionalProperties: false,
    },
    annotations: WRITE,
    async run(client, args) {
      const iid = checkInt(args.installation_id, "installation_id");
      const rid = checkInt(args.repository_id, "repository_id");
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
      await client.request("DELETE", "/user/installations/" + iid + "/repositories/" + rid);
      return { removed: true, installation_id: iid, repository_id: rid };
    },
  },
];
