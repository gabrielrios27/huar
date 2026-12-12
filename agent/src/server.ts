// Huar's MCP server, over stdio. An MCP client (Claude Code, Claude Desktop,
// Gemini CLI) starts it with `node agent/dist/server.js`; it reads the account
// file at HUAR_ACCOUNT_FILE and the agent's words from agent/.env.
//
// Stdout carries the MCP protocol only: every log goes to stderr.
console.log = console.error
console.info = console.error
console.warn = console.error
console.debug = console.error

import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { config as loadDotenv } from 'dotenv'
import { z } from 'zod'

import { adaToLovelace, readAccountFile, resolvePayee } from './account.js'
import { Agent } from './agent.js'
import { huarValidators } from './blueprint.generated.js'
import { koiosProvider } from './chain.js'
import { deriveScripts, mismatches } from './scripts.js'
import { payText, refusalText, requestText, statusText, toUnits } from './tools.js'

// agent/.env, next to dist/: the client may start the server from any folder.
const here = dirname(fileURLToPath(import.meta.url))
loadDotenv({ path: resolve(here, '..', '.env'), quiet: true } as Parameters<typeof loadDotenv>[0])

/** The agent, once: or the reason it cannot run, which every tool then reports. */
const agent: Promise<Agent> = (async () => {
  const path = process.env.HUAR_ACCOUNT_FILE?.trim()
  if (!path) throw new Error('HUAR_ACCOUNT_FILE is not set: give the full path of the account file (huar-HU-XXXX-XXXX.json) in the MCP client configuration.')
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch {
    throw new Error(`Cannot read the account file at ${path}.`)
  }
  const file = readAccountFile(text)
  const words = (process.env.HUAR_AGENT_WORDS ?? '').trim().split(/\s+/).filter(Boolean)
  if (words.length < 12) throw new Error("HUAR_AGENT_WORDS is missing from agent/.env: copy the agent's words from the Huar app, separated by spaces.")
  const s = deriveScripts(file, huarValidators)
  const off = mismatches(file, s)
  if (off.length) {
    throw new Error(
      `The scripts built here differ from the account's (${off.join(', ')}). This checkout's validators are not the ones the account was issued with: update the repository and run \`just build\`.`,
    )
  }
  return Agent.open(file, s, words, koiosProvider((process.env.HUAR_KOIOS_TOKEN ?? '').trim()))
})()
agent.catch((err) => console.error('[huar-agent] not ready:', err instanceof Error ? err.message : err))

const text = (t: string) => ({ content: [{ type: 'text' as const, text: t }] })
const fail = (err: unknown) => ({ ...text(err instanceof Error ? err.message : String(err)), isError: true })

const server = new McpServer({ name: 'huar', version: '0.1.0' })

server.registerTool(
  'account_status',
  {
    title: 'Huar account status',
    description:
      "The Huar account this agent pays from: balance, what was spent this period against the weekly cap, what it can still spend, the approved payees, the co-sign amount, the pace, the owner's mandates, and whether the owner froze it. Read it before paying.",
    inputSchema: {},
  },
  async () => {
    try {
      return text(statusText(await (await agent).status()))
    } catch (err) {
      return fail(err)
    }
  },
)

server.registerTool(
  'pay',
  {
    title: 'Pay from the Huar account',
    description:
      'Pays from the account with the agent key. The chain enforces the rules (weekly cap, approved payees, co-sign amount, pace, fee cap): if one refuses, nothing is sent and this says which rule and why. Above the co-sign amount it uses a mandate the owner signed if one covers the payment; otherwise use request_approval.',
    inputSchema: {
      payee: z.string().describe("An approved payee's name as account_status lists it (e.g. \"test supplier\"), or a full addr_test1 address."),
      ada: z.union([z.number(), z.string()]).optional().describe('The amount in ADA, e.g. 5 or "12.5". With token_amount, left out: 1.5 ADA ride with the token.'),
      token_amount: z
        .union([z.number(), z.string()])
        .optional()
        .describe("For an account that pays in a token (account_status names it, e.g. tUSD): the amount in that token, e.g. 120 or \"99.5\"."),
      memo: z.string().max(64).optional().describe('A concept or invoice number. Public: it goes on chain with the payment.'),
    },
  },
  async ({ payee, ada, token_amount, memo }) => {
    try {
      const a = await agent
      const to = resolvePayee(a.file, payee)
      const t = a.file.token
      if (token_amount != null && !t) throw new Error('This account pays in ADA only: use ada.')
      if (token_amount == null && ada == null) throw new Error('Say how much: ada, or token_amount for an account that pays in a token.')
      const units = token_amount != null && t ? toUnits(token_amount, t.decimals) : 0n
      // The token travels in an output that must hold some ADA: 1.5 by default.
      const lovelace = ada != null ? adaToLovelace(ada) : 1_500_000n
      const r = await a.pay(to.address, lovelace, memo, Date.now(), units)
      return text(
        payText(r, {
          cap: BigInt(a.file.capLovelace),
          cosignAbove: a.file.cosignThreshold ? BigInt(a.file.cosignThreshold) : null,
          payeeLabel: to.label,
          periodMs: a.file.periodMs,
        }),
      )
    } catch (err) {
      return fail(err)
    }
  },
)

server.registerTool(
  'explain_refusal',
  {
    title: 'Why the last payment was refused',
    description: 'Which of the account rules refused the last payment, from the script the chain evaluated, and what to do about it.',
    inputSchema: {},
  },
  async () => {
    try {
      const a = await agent
      const r = a.lastRefusal
      if (!r) return text('No payment was refused since this server started.')
      return text(
        refusalText(r, {
          cap: BigInt(a.file.capLovelace),
          cosignAbove: a.file.cosignThreshold ? BigInt(a.file.cosignThreshold) : null,
          periodMs: a.file.periodMs,
        }),
      )
    } catch (err) {
      return fail(err)
    }
  },
)

server.registerTool(
  'request_approval',
  {
    title: 'Ask the owner to approve a payment',
    description:
      "For a payment the agent cannot make alone (above the co-sign amount, or while the account is frozen): writes the request on chain, and the owner approves it in the Huar app with their wallet. Costs the agent about 0.17 ADA of its own. Nothing leaves the account until the owner approves.",
    inputSchema: {
      payee: z.string().describe("An approved payee's name, or a full addr_test1 address."),
      ada: z.union([z.number(), z.string()]).describe('The amount in ADA.'),
      memo: z.string().max(200).optional().describe('A concept or invoice number.'),
      why: z.string().max(280).optional().describe('Why the agent asks, in a sentence the owner reads.'),
    },
  },
  async ({ payee, ada, memo, why }) => {
    try {
      const a = await agent
      const to = resolvePayee(a.file, payee)
      const lovelace = adaToLovelace(ada)
      const r = await a.requestApproval(to.address, lovelace, memo, why)
      return text(requestText(r.hash, r.confirmed, lovelace, to.label ?? to.address))
    } catch (err) {
      return fail(err)
    }
  },
)

await server.connect(new StdioServerTransport())
console.error('[huar-agent] ready on stdio')
