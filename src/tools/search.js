import { READ, PAGE_PROPS, checkNonEmpty } from "../client.js";

function searchTool(name, description, endpoint, extraQualifier) {
  return {
    name,
    description,
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "GitHub search query" },
        sort: { type: "string" },
        order: { type: "string", enum: ["asc", "desc"] },
        ...PAGE_PROPS,
      },
      required: ["query"],
      additionalProperties: false,
    },
    annotations: READ,
    async run(client, args) {
      const q = checkNonEmpty(args.query, "query");
      const fullQuery = extraQualifier && !q.includes(extraQualifier) ? q + " " + extraQualifier : q;
      return client.request("GET", endpoint, {
        query: {
          q: fullQuery,
          sort: args.sort,
          order: args.order,
          per_page: args.per_page || 30,
          page: args.page,
        },
      });
    },
  };
}

export const searchTools = [
  searchTool("search_code", "Search code across GitHub repositories.", "/search/code"),
  searchTool("search_commits", "Search commits across GitHub repositories.", "/search/commits"),
  searchTool("search_issues", "Search issues across GitHub.", "/search/issues", "is:issue"),
  searchTool("search_pull_requests", "Search pull requests across GitHub.", "/search/issues", "is:pr"),
  searchTool("search_repositories", "Search repositories on GitHub.", "/search/repositories"),
  searchTool("search_users", "Search users on GitHub.", "/search/users"),
  searchTool("search_orgs", "Search organizations on GitHub.", "/search/users", "type:org"),
];
