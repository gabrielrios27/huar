import { describe, expect, it } from 'vitest'

import { clientConfig, envLine, normalizeRepo, serverSpec } from './connect'

describe('connect my agent', () => {
  it('takes a Windows path with spaces, quotes and a trailing slash', () => {
    expect(normalizeRepo(' "E:\\Alpha - Dev\\huar\\" ')).toBe('E:/Alpha - Dev/huar')
  })

  it('points the server at the built agent and the account file inside agent/', () => {
    expect(serverSpec('/home/a/huar/', 'HU-5A72-6B96')).toEqual({
      command: 'node',
      args: ['/home/a/huar/agent/dist/server.js'],
      env: { HUAR_ACCOUNT_FILE: '/home/a/huar/agent/huar-HU-5A72-6B96.json' },
    })
  })

  it('quotes paths with spaces in the Claude Code command', () => {
    expect(clientConfig('claude-code', 'E:\\Alpha - Dev\\huar', 'HU-1')).toBe(
      'claude mcp add huar -e HUAR_ACCOUNT_FILE="E:/Alpha - Dev/huar/agent/huar-HU-1.json" -- node "E:/Alpha - Dev/huar/agent/dist/server.js"',
    )
  })

  it('writes the same mcpServers entry for Claude Desktop and Gemini CLI', () => {
    const json = JSON.parse(clientConfig('gemini', '/r', 'HU-1'))
    expect(json).toEqual({ mcpServers: { huar: serverSpec('/r', 'HU-1') } })
    expect(clientConfig('claude-desktop', '/r', 'HU-1')).toBe(clientConfig('gemini', '/r', 'HU-1'))
  })

  it('keeps the key out of the client config', () => {
    expect(clientConfig('gemini', '/r', 'HU-1')).not.toMatch(/WORDS/)
    expect(envLine(['a', 'b'])).toBe('HUAR_AGENT_WORDS="a b"')
  })
})
