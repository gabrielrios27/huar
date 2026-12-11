// What the owner pastes to run their own agent outside the browser: the agent
// component in this repository (`agent/`) as an MCP server, started by the
// owner's MCP client with the account file, and its key in `agent/.env`.

export type McpClient = 'claude-code' | 'claude-desktop' | 'gemini'

export const MCP_CLIENTS: McpClient[] = ['claude-code', 'claude-desktop', 'gemini']

/** What `just -f agent/Justfile build` produces: the MCP server, over stdio. */
export const AGENT_ENTRY = 'agent/dist/server.js'

/** The repository folder as the owner typed it, with forward slashes (Node takes them on Windows too). */
export function normalizeRepo(path: string): string {
  return path.trim().replace(/^["']|["']$/g, '').replace(/\\/g, '/').replace(/\/+$/, '')
}

export const accountFileName = (serial: string) => `huar-${serial}.json`

export function serverSpec(repo: string, serial: string) {
  const root = normalizeRepo(repo)
  return {
    command: 'node',
    args: [`${root}/${AGENT_ENTRY}`],
    env: { HUAR_ACCOUNT_FILE: `${root}/agent/${accountFileName(serial)}` },
  }
}

const quote = (s: string) => (/[\s"]/.test(s) ? `"${s.replace(/"/g, '\\"')}"` : s)

/** The text to paste in each client: a command for Claude Code, a config entry for the others. */
export function clientConfig(client: McpClient, repo: string, serial: string): string {
  const spec = serverSpec(repo, serial)
  if (client === 'claude-code') {
    return `claude mcp add huar -e HUAR_ACCOUNT_FILE=${quote(spec.env.HUAR_ACCOUNT_FILE)} -- node ${quote(spec.args[0])}`
  }
  return JSON.stringify({ mcpServers: { huar: spec } }, null, 2)
}

/** The agent's key, as the line of `agent/.env` (git-ignored). */
export function envLine(words: string[]): string {
  return `HUAR_AGENT_WORDS="${words.join(' ')}"`
}
