import { createHash } from 'node:crypto'
import { lstat, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  OMX_MODELS_END_MARKER,
  OMX_MODELS_START_MARKER,
} from './agents-model-table.js'
import { maskMarkdownFencedLines } from '../planning/markdown-structure.js'

export const OMX_GENERATED_AGENTS_MARKER = '<!-- omx:generated:agents-md -->'
export const OMX_MANAGED_AGENTS_START_MARKER = '<!-- OMX:AGENTS:START -->'
export const OMX_MANAGED_AGENTS_END_MARKER = '<!-- OMX:AGENTS:END -->'
export const OMX_USER_POLICY_START_MARKER = '<!-- USER:OMX:POLICY:START -->'
export const OMX_USER_POLICY_END_MARKER = '<!-- USER:OMX:POLICY:END -->'

export const OMX_AGENTS_OWNERSHIP_VERSION = 1
const OMX_AGENTS_OWNERSHIP_V1_REQUIRED_TEXT = [
  OMX_GENERATED_AGENTS_MARKER,
  '<!-- OMX:GUIDANCE:OPERATING:START -->',
  '<!-- OMX:GUIDANCE:OPERATING:END -->',
  '<!-- OMX:GUIDANCE:VERIFYSEQ:START -->',
  '<!-- OMX:GUIDANCE:VERIFYSEQ:END -->',
  '<!-- OMX:RUNTIME:START -->',
  '<!-- OMX:RUNTIME:END -->',
  OMX_MODELS_START_MARKER,
  OMX_MODELS_END_MARKER,
] as const

export const OMX_AGENTS_CONTRACT_HEADING =
  '# oh-my-codex - Intelligent Multi-Agent Orchestration'
const OMX_AGENTS_CONTRACT_REQUIRED_TEXT = [
  OMX_GENERATED_AGENTS_MARKER,
  OMX_AGENTS_CONTRACT_HEADING,
  'AGENTS.md is the top-level operating contract for the workspace.',
] as const
const AUTONOMY_DIRECTIVE_END_MARKER = '<!-- END AUTONOMY DIRECTIVE -->'

export function isOmxGeneratedAgentsMd(content: string): boolean {
  return maskMarkdownFencedLines(content).includes(OMX_GENERATED_AGENTS_MARKER)
}

// A generated marker inside a damaged block cannot establish whole-file ownership.
export function managedAgentsDelimiterError(content: string): string | undefined {
  const visible = maskMarkdownFencedLines(content)
  const start = visible.indexOf(OMX_MANAGED_AGENTS_START_MARKER)
  const end = visible.indexOf(OMX_MANAGED_AGENTS_END_MARKER)
  if (start === -1 && end === -1) return
  if (
    start >= 0 && end > start &&
    start === visible.lastIndexOf(OMX_MANAGED_AGENTS_START_MARKER) &&
    end === visible.lastIndexOf(OMX_MANAGED_AGENTS_END_MARKER)
  ) return

  const reason = start === -1 ? 'Missing START' : end === -1 ? 'Missing END'
    : end < start ? 'Reversed delimiters' : 'Duplicate delimiters'
  return `${reason}. Repair the managed block with exactly one ${OMX_MANAGED_AGENTS_START_MARKER} followed by one ${OMX_MANAGED_AGENTS_END_MARKER}, then retry.`
}

export function userPolicyBoundaryError(content: string): string | undefined {
  const visible = maskMarkdownFencedLines(content)
  let inside = false
  let cursor = 0
  while (cursor < visible.length) {
    const start = visible.indexOf(OMX_USER_POLICY_START_MARKER, cursor)
    const end = visible.indexOf(OMX_USER_POLICY_END_MARKER, cursor)
    if (start === -1 && end === -1) break
    const next = start === -1 ? end : end === -1 ? start : Math.min(start, end)
    const starts = next === start
    if (starts === inside) return starts ? 'nested START' : 'unexpected END'
    inside = starts
    cursor = next + (starts
      ? OMX_USER_POLICY_START_MARKER.length
      : OMX_USER_POLICY_END_MARKER.length)
  }
  if (inside) return 'missing END'
}

export function userPolicyDelimiterError(content: string): string | undefined {
  const reason = userPolicyBoundaryError(content)
  if (!reason) return
  return `Malformed USER:OMX:POLICY (${reason}). Repair: Back up the file and pair each START with one END without nesting before setup, update or uninstall.`
}

export function hasOmxManagedAgentsSections(content: string): boolean {
  const visible = maskMarkdownFencedLines(content)
  return (
    isOmxGeneratedAgentsMd(content) ||
    (visible.includes(OMX_MANAGED_AGENTS_START_MARKER) &&
      visible.includes(OMX_MANAGED_AGENTS_END_MARKER)) ||
    (visible.includes(OMX_MODELS_START_MARKER) &&
      visible.includes(OMX_MODELS_END_MARKER))
  )
}

function managedAgentsBlockBody(content: string): string | undefined {
  const visible = maskMarkdownFencedLines(content)
  const startIndex = visible.indexOf(OMX_MANAGED_AGENTS_START_MARKER)
  const endIndex = visible.indexOf(OMX_MANAGED_AGENTS_END_MARKER)
  if (startIndex === -1 || endIndex <= startIndex) return
  return content.slice(
    startIndex + OMX_MANAGED_AGENTS_START_MARKER.length,
    endIndex,
  )
}

// Version 1 ownership relies on stable machine markers instead of translated
// headings or a matching versioned baseline record. Older generated files without
// those markers or records fall back to the legacy English header contract.
export function hasVersionedOmxAgentsOwnership(
  content: string,
  record?: AgentsGuidanceRecord | 'missing' | 'invalid',
): boolean {
  if (record !== undefined && record !== 'missing' && record !== 'invalid') {
    if (record.version !== 1) return false
    const digest = managedAgentsDigest(content)
    if (digest !== undefined && digest === record.sha256) return true
  }
  if (candidateHasVersionedOmxAgentsOwnership(content)) return true
  const managedBlock = managedAgentsBlockBody(content)
  if (managedBlock !== undefined && candidateHasVersionedOmxAgentsOwnership(managedBlock)) {
    return true
  }
  if (candidateHasOmxAgentsContract(content)) return true
  return managedBlock !== undefined && candidateHasOmxAgentsContract(managedBlock)
}

function candidateHasVersionedOmxAgentsOwnership(content: string): boolean {
  const visible = maskMarkdownFencedLines(content)
  return OMX_AGENTS_OWNERSHIP_V1_REQUIRED_TEXT.every((text) =>
    visible.includes(text),
  )
}

export function hasOmxAgentsContract(
  content: string,
  record?: AgentsGuidanceRecord | 'missing' | 'invalid',
): boolean {
  return hasVersionedOmxAgentsOwnership(content, record)
}

function candidateHasOmxAgentsContract(content: string): boolean {
  const visible = maskMarkdownFencedLines(content)
  return OMX_AGENTS_CONTRACT_REQUIRED_TEXT.every((text) =>
    visible.includes(text),
  )
}

export function extractUserOmxPolicyBlocks(content: string): string[] {
  const blocks: string[] = []
  const visible = maskMarkdownFencedLines(content)
  let searchFrom = 0

  while (searchFrom < visible.length) {
    const startIndex = visible.indexOf(OMX_USER_POLICY_START_MARKER, searchFrom)
    if (startIndex === -1) break

    const endIndex = visible.indexOf(OMX_USER_POLICY_END_MARKER, startIndex)
    if (endIndex === -1) break

    const blockEnd = endIndex + OMX_USER_POLICY_END_MARKER.length
    blocks.push(content.slice(startIndex, blockEnd))
    searchFrom = blockEnd
  }

  return blocks
}

function stripLineEnding(line: string): string {
  return line.replace(/\r?\n$/, '')
}

function stripUserOmxPolicyBlocks(content: string): string {
  const lines = content.match(/[^\n]*\n|[^\n]+$/g) ?? []
  const visible: string[] = []
  let index = 0
  while (index < lines.length) {
    if (stripLineEnding(lines[index]).trim() !== OMX_USER_POLICY_START_MARKER) {
      visible.push(lines[index])
      index += 1
      continue
    }
    let end = -1
    for (let next = index + 1; next < lines.length; next += 1) {
      if (stripLineEnding(lines[next]).trim() === OMX_USER_POLICY_END_MARKER) {
        end = next
        break
      }
    }
    if (end === -1) {
      visible.push(lines[index])
      index += 1
      continue
    }
    const previousBlank =
      visible.length > 0 &&
      stripLineEnding(visible[visible.length - 1]).trim() === ''
    const following = lines[end + 1]
    const nextBlank =
      following !== undefined && stripLineEnding(following).trim() === ''
    index = end + 1
    // A standalone block replaces its surrounding line separators; drop one
    // separator when removal would otherwise leave a doubled blank line.
    if (previousBlank && nextBlank) index += 1
  }
  const standaloneStripped = visible.join('')
  let result = ''
  let cursor = 0
  while (cursor < standaloneStripped.length) {
    const start = standaloneStripped.indexOf(OMX_USER_POLICY_START_MARKER, cursor)
    if (start === -1) break
    const end = standaloneStripped.indexOf(OMX_USER_POLICY_END_MARKER, start)
    if (end === -1) break
    result += standaloneStripped.slice(cursor, start)
    cursor = end + OMX_USER_POLICY_END_MARKER.length
  }
  return result + standaloneStripped.slice(cursor)
}

// Digest only the generated bytes in the managed region. User policy blocks are
// preserved separately and user-authored wrappers stay outside the digest.
export interface AgentsGuidanceRecord {
  version: 1
  sha256: string
}

export function agentsGuidanceRecordPath(agentsMdDst: string): string {
  return join(dirname(agentsMdDst), '.omx', 'agents-guidance.json')
}

export async function readAgentsGuidanceRecord(
  agentsMdDst: string,
): Promise<AgentsGuidanceRecord | 'missing' | 'invalid'> {
  const recordPath = agentsGuidanceRecordPath(agentsMdDst)
  try {
    const info = await lstat(recordPath)
    if (!info.isFile()) return 'invalid'
    const parsed = JSON.parse(await readFile(recordPath, 'utf-8')) as {
      version?: unknown
      sha256?: unknown
    }
    if (
      parsed.version !== 1 ||
      typeof parsed.sha256 !== 'string' ||
      !/^[0-9a-f]{64}$/i.test(parsed.sha256)
    ) return 'invalid'
    return { version: 1, sha256: parsed.sha256.toLowerCase() }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 'missing'
    return 'invalid'
  }
}

export function serializeAgentsGuidanceRecord(content: string): string | undefined {
  const sha256 = managedAgentsDigest(content)
  if (!sha256) return undefined
  return `${JSON.stringify({ version: 1, sha256 }, null, 2)}\n`
}

export function managedAgentsDigest(content: string): string | undefined {
  let region: string | undefined
  const visible = maskMarkdownFencedLines(content)
  const managedStart = visible.indexOf(OMX_MANAGED_AGENTS_START_MARKER)
  const managedEnd = visible.lastIndexOf(OMX_MANAGED_AGENTS_END_MARKER)
  if (managedStart >= 0 && managedEnd > managedStart) {
    region = content.slice(
      managedStart + OMX_MANAGED_AGENTS_START_MARKER.length,
      managedEnd,
    )
  } else if (isOmxGeneratedAgentsMd(content)) {
    region = content
  } else {
    const modelsStart = visible.indexOf(OMX_MODELS_START_MARKER)
    const modelsEnd = visible.lastIndexOf(OMX_MODELS_END_MARKER)
    if (modelsStart >= 0 && modelsEnd > modelsStart) {
      region = content.slice(
        modelsStart + OMX_MODELS_START_MARKER.length,
        modelsEnd,
      )
    }
  }
  if (region === undefined) return undefined
  return createHash('sha256')
    .update(stripUserOmxPolicyBlocks(region).trim())
    .digest('hex')
}

export function preserveUserOmxPolicyBlocks(
  existingContent: string,
  nextContent: string,
): string {
  const visibleNext = maskMarkdownFencedLines(nextContent)
  const missingBlocks = extractUserOmxPolicyBlocks(existingContent).filter(
    (block) => !visibleNext.includes(block),
  )
  if (missingBlocks.length === 0) return nextContent

  const normalizedNext = nextContent.endsWith('\n') ? nextContent : `${nextContent}\n`
  return `${normalizedNext.trimEnd()}\n\n${missingBlocks.join('\n\n')}\n`
}
export function upsertManagedAgentsBlock(
  existingContent: string,
  managedContent: string,
): string {
  if (
    managedAgentsDelimiterError(existingContent) ||
    userPolicyDelimiterError(existingContent)
  ) return existingContent

  const normalizedManaged = managedContent.endsWith('\n')
    ? managedContent
    : `${managedContent}\n`
  const visible = maskMarkdownFencedLines(existingContent)
  const startIndex = visible.indexOf(OMX_MANAGED_AGENTS_START_MARKER)
  const endIndex = visible.indexOf(OMX_MANAGED_AGENTS_END_MARKER)
  if (startIndex >= 0 && endIndex > startIndex) {
    const bodyStart = startIndex + OMX_MANAGED_AGENTS_START_MARKER.length
    const body = preserveUserOmxPolicyBlocks(
      existingContent.slice(bodyStart, endIndex),
      normalizedManaged,
    )
    return `${existingContent.slice(0, bodyStart)}\n${body.trimEnd()}\n${existingContent.slice(endIndex)}`
  }

  if (isOmxGeneratedAgentsMd(existingContent)) {
    return preserveUserOmxPolicyBlocks(existingContent, normalizedManaged)
  }

  const block = [
    OMX_MANAGED_AGENTS_START_MARKER,
    normalizedManaged.trimEnd(),
    OMX_MANAGED_AGENTS_END_MARKER,
  ].join('\n')

  return `${existingContent.trimEnd()}\n\n${block}\n`
}

export function addGeneratedAgentsMarker(content: string): string {
  if (content.includes(OMX_GENERATED_AGENTS_MARKER)) return content

  const autonomyDirectiveEnd = content.indexOf(AUTONOMY_DIRECTIVE_END_MARKER)
  if (autonomyDirectiveEnd >= 0) {
    const insertAt = autonomyDirectiveEnd + AUTONOMY_DIRECTIVE_END_MARKER.length
    const lineEnding = content.startsWith('\r\n', insertAt) ? '\r\n' : '\n'
    const hasImmediateNewline = content.startsWith(lineEnding, insertAt)
    const insertionPoint = hasImmediateNewline ? insertAt + lineEnding.length : insertAt
    return (
      content.slice(0, insertionPoint) +
      `${OMX_GENERATED_AGENTS_MARKER}${lineEnding}` +
      content.slice(insertionPoint)
    )
  }

  const firstNewline = content.indexOf('\n')
  if (firstNewline === -1) {
    return `${content}\n${OMX_GENERATED_AGENTS_MARKER}\n`
  }

  return (
    content.slice(0, firstNewline + 1) +
    `${OMX_GENERATED_AGENTS_MARKER}\n` +
    content.slice(firstNewline + 1)
  )
}
