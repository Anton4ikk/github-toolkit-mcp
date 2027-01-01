import { repoTools } from "./repos.js";
import { pullTools } from "./pulls.js";
import { issueTools } from "./issues.js";
import { actionTools } from "./actions.js";
import { variableTools } from "./variables.js";
import { adminTools } from "./admin.js";
import { appTools } from "./apps.js";
import { discussionTools } from "./discussions.js";
import { searchTools } from "./search.js";

export const tools = [
  ...repoTools,
  ...pullTools,
  ...issueTools,
  ...actionTools,
  ...variableTools,
  ...appTools,
  ...adminTools,
  ...discussionTools,
  ...searchTools,
];

const byName = new Map(tools.map((t) => [t.name, t]));

export async function callTool(client, name, args) {
  const tool = byName.get(name);
  if (!tool) return null;
  return tool.run(client, args && typeof args === "object" ? args : {});
}
