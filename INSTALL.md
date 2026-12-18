# Installing GitHub Toolkit MCP as a local connector

1. Place the repository on the machine where the assistant runs, for example `/workspace/github-toolkit-mcp`. No `npm install` is needed.

2. Check that Node.js is available and the tests pass:

   ```bash
   node --version
   cd /workspace/github-toolkit-mcp && npm test
   ```

3. Create a fine-grained personal access token on GitHub with the permissions you need: Contents, Pull requests, Issues, Discussions, and Actions. Store it as an environment secret named `GITHUB_TOKEN` on that machine. Do not paste the token into chat or commit it to any file.

4. Add a custom local MCP connector with these settings:

   * Name: `github-toolkit-mcp`
   * Command: `node`
   * Arguments: `/workspace/github-toolkit-mcp/src/index.js`
   * Environment: `GITHUB_TOKEN` from your saved secret

   You can also use the included `run-stdio.sh` wrapper as the command if your connector setup runs a single executable path with `GITHUB_TOKEN` already in the environment.

5. After it connects, call `get_me`. It should return the login of the token owner.
