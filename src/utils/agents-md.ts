import {
  OMX_MODELS_END_MARKER,
  OMX_MODELS_START_MARKER,
} from './agents-model-table.js'

export const OMX_GENERATED_AGENTS_MARKER = '<!-- omx:generated:agents-md -->'
export const OMX_MANAGED_AGENTS_START_MARKER = '<!-- OMX:AGENTS:START -->'
export const OMX_MANAGED_AGENTS_END_MARKER = '<!-- OMX:AGENTS:END -->'
export const OMX_AGENTS_INIT_MARKER = '<!-- OMX:AGENTS-INIT:MANAGED -->'
export const OMX_AGENTS_INIT_MANUAL_START = '<!-- OMX:AGENTS-INIT:MANUAL:START -->'
export const OMX_AGENTS_INIT_MANUAL_END = '<!-- OMX:AGENTS-INIT:MANUAL:END -->'
export const OMX_USER_POLICY_START_MARKER = '<!-- USER:OMX:POLICY:START -->'
export const OMX_USER_POLICY_END_MARKER = '<!-- USER:OMX:POLICY:END -->'
export const OMX_POLICY_SOURCE_START_MARKER = '<!-- OMX:POLICY-SOURCE:START -->'
export const OMX_POLICY_SOURCE_END_MARKER = '<!-- OMX:POLICY-SOURCE:END -->'

export const OMX_AGENTS_CONTRACT_HEADING =
  '# oh-my-codex - Intelligent Multi-Agent Orchestration'
const OMX_AGENTS_CONTRACT_REQUIRED_TEXT = [
  OMX_GENERATED_AGENTS_MARKER,
  OMX_AGENTS_CONTRACT_HEADING,
  'AGENTS.md is the top-level operating contract for the workspace.',
] as const
const AUTONOMY_DIRECTIVE_END_MARKER = '<!-- END AUTONOMY DIRECTIVE -->'

export function isOmxGeneratedAgentsMd(content: string): boolean {
  return content.includes(OMX_GENERATED_AGENTS_MARKER)
}

export type AgentsOwnership =
  | { kind: 'omx-managed-block' | 'omx-model-block' | 'omx-init'; start: number; end: number }
  | { kind: 'user-owned' | 'omx-generated' | 'ambiguous' | 'malformed'; start?: never; end?: never }

// A generated marker inside a damaged block cannot establish whole-file ownership.
export function managedAgentsDelimiterError(content: string): string | undefined {
  const start = content.indexOf(OMX_MANAGED_AGENTS_START_MARKER)
  const end = content.indexOf(OMX_MANAGED_AGENTS_END_MARKER)
  if (start === -1 && end === -1) return
  if (
    start >= 0 && end > start &&
    start === content.lastIndexOf(OMX_MANAGED_AGENTS_START_MARKER) &&
    end === content.lastIndexOf(OMX_MANAGED_AGENTS_END_MARKER)
  ) return

  const reason = start === -1 ? 'Missing START' : end === -1 ? 'Missing END'
    : end < start ? 'Reversed delimiters' : 'Duplicate delimiters'
  return `${reason}. Repair the managed block with exactly one ${OMX_MANAGED_AGENTS_START_MARKER} followed by one ${OMX_MANAGED_AGENTS_END_MARKER}, then retry.`
}

// Check delimiters before the generated marker, which also occurs inside merged files.
export function classifyAgentsFile(content: string): AgentsOwnership {
  if (managedAgentsDelimiterError(content)) return { kind: 'malformed' }
  const start = content.indexOf(OMX_MANAGED_AGENTS_START_MARKER)
  const end = content.indexOf(OMX_MANAGED_AGENTS_END_MARKER)
  const generated = content.indexOf(OMX_GENERATED_AGENTS_MARKER)
  if (generated !== content.lastIndexOf(OMX_GENERATED_AGENTS_MARKER)) return { kind: 'ambiguous' }

  const models = content.indexOf(OMX_MODELS_START_MARKER)
  const modelsEnd = content.indexOf(OMX_MODELS_END_MARKER)
  if (models !== modelsEnd && (models < 0 || modelsEnd < models ||
    models !== content.lastIndexOf(OMX_MODELS_START_MARKER) || modelsEnd !== content.lastIndexOf(OMX_MODELS_END_MARKER) ||
    (start >= 0 && (models < start || modelsEnd > end)))) return { kind: 'malformed' }

  const source = content.indexOf(OMX_POLICY_SOURCE_START_MARKER)
  const sourceEnd = content.indexOf(OMX_POLICY_SOURCE_END_MARKER)
  if (source !== sourceEnd && (source < 0 || sourceEnd < source ||
    source !== content.lastIndexOf(OMX_POLICY_SOURCE_START_MARKER) ||
    sourceEnd !== content.lastIndexOf(OMX_POLICY_SOURCE_END_MARKER))) return { kind: 'malformed' }
  if (source >= 0 && ([start, end, generated, models, modelsEnd].some(index => index > source && index < sourceEnd) ||
    (source > models && source < modelsEnd))) return { kind: 'ambiguous' }

  let nextPolicy = 0
  while (nextPolicy < content.length) {
    const open = content.indexOf(OMX_USER_POLICY_START_MARKER, nextPolicy)
    const close = content.indexOf(OMX_USER_POLICY_END_MARKER, nextPolicy)
    if (open < 0 && close < 0) break
    if (open < 0 || close < open) return { kind: 'malformed' }
    const nested = content.indexOf(OMX_USER_POLICY_START_MARKER, open + 1)
    if (nested >= 0 && nested < close) return { kind: 'malformed' }
    if ([start, end, generated, models, modelsEnd].some(index => index > open && index < close) ||
      (open > models && open < modelsEnd) || (open < sourceEnd && source < close)) return { kind: 'ambiguous' }
    nextPolicy = close + OMX_USER_POLICY_END_MARKER.length
  }
  if (start >= 0) {
    if (generated >= 0 && (generated < start || generated > end)) return { kind: 'ambiguous' }
    return { kind: 'omx-managed-block', start, end: end + OMX_MANAGED_AGENTS_END_MARKER.length }
  }
  if (generated === -1 && content.startsWith(OMX_AGENTS_INIT_MARKER)) {
    const manual = content.indexOf(OMX_AGENTS_INIT_MANUAL_START)
    const close = content.indexOf(OMX_AGENTS_INIT_MANUAL_END)
    if (manual <= modelsEnd || close <= manual || manual !== content.lastIndexOf(OMX_AGENTS_INIT_MANUAL_START) ||
      close !== content.lastIndexOf(OMX_AGENTS_INIT_MANUAL_END)) return { kind: 'malformed' }
    // Keep lightweight directory scaffolds entirely outside setup's managed block.
    if (models < 0) return { kind: 'user-owned' }
    return { kind: 'omx-init', start: 0, end: content.slice(0, manual).trimEnd().length }
  }
  if (generated === -1 && models >= 0) {
    return { kind: 'omx-model-block', start: models, end: modelsEnd + OMX_MODELS_END_MARKER.length }
  }
  if (generated === -1) return { kind: 'user-owned' }
  return { kind: content.includes(OMX_AGENTS_CONTRACT_HEADING) ? 'omx-generated' : 'ambiguous' }
}

export function hasOmxManagedAgentsSections(content: string): boolean {
  return (
    isOmxGeneratedAgentsMd(content) ||
    (content.includes(OMX_MANAGED_AGENTS_START_MARKER) &&
      content.includes(OMX_MANAGED_AGENTS_END_MARKER)) ||
    (content.includes(OMX_MODELS_START_MARKER) &&
      content.includes(OMX_MODELS_END_MARKER))
  )
}

export function hasOmxAgentsContract(content: string): boolean {
  if (candidateHasOmxAgentsContract(content)) return true

  const startIndex = content.indexOf(OMX_MANAGED_AGENTS_START_MARKER)
  const endIndex = content.indexOf(OMX_MANAGED_AGENTS_END_MARKER)
  if (startIndex === -1 || endIndex <= startIndex) return false

  const managedBlock = content.slice(
    startIndex + OMX_MANAGED_AGENTS_START_MARKER.length,
    endIndex,
  )
  return candidateHasOmxAgentsContract(managedBlock)
}

function candidateHasOmxAgentsContract(content: string): boolean {
  return OMX_AGENTS_CONTRACT_REQUIRED_TEXT.every((text) =>
    content.includes(text),
  )
}

export function extractUserOmxPolicyBlocks(content: string): string[] {
  const blocks: string[] = []
  let searchFrom = 0

  while (searchFrom < content.length) {
    const startIndex = content.indexOf(OMX_USER_POLICY_START_MARKER, searchFrom)
    if (startIndex === -1) break

    const endIndex = content.indexOf(OMX_USER_POLICY_END_MARKER, startIndex)
    if (endIndex === -1) break

    const blockEnd = endIndex + OMX_USER_POLICY_END_MARKER.length
    blocks.push(content.slice(startIndex, blockEnd))
    searchFrom = blockEnd
  }

  return blocks
}

// Call on content with validated, non-overlapping policy boundaries.
export function extractPolicyProjection(content: string): string {
  const start = content.indexOf(OMX_POLICY_SOURCE_START_MARKER)
  if (start < 0) return ''
  const end = content.indexOf(OMX_POLICY_SOURCE_END_MARKER, start)
  return end < 0 ? '' : content.slice(start, end + OMX_POLICY_SOURCE_END_MARKER.length)
}

// For baseline storage and repeat accounting only. The ownership digest still covers projections.
export function withoutGuidancePolicies(content: string): string {
  const projection = extractPolicyProjection(content)
  if (projection) content = content.replace(projection, '')
  for (const block of extractUserOmxPolicyBlocks(content)) content = content.replace(block, '')
  return content
}

export function preserveUserOmxPolicyBlocks(
  existingContent: string,
  nextContent: string,
): string {
  const missingBlocks = extractUserOmxPolicyBlocks(existingContent).filter(
    (block) => !nextContent.includes(block),
  )
  if (missingBlocks.length === 0) return nextContent

  const normalizedNext = nextContent.endsWith('\n') ? nextContent : `${nextContent}\n`
  return `${normalizedNext.trimEnd()}\n\n${missingBlocks.join('\n\n')}\n`
}
export function upsertManagedAgentsBlock(
  existingContent: string,
  managedContent: string,
): string {
  const owner = classifyAgentsFile(existingContent)
  if (owner.kind === 'malformed' || owner.kind === 'ambiguous') return existingContent
  const normalized = managedContent.endsWith('\n') ? managedContent : `${managedContent}\n`
  if (owner.kind === 'omx-generated') return preserveUserOmxPolicyBlocks(existingContent, normalized)

  // A projected policy can use different line endings from the enclosing block.
  const crlf = owner.kind === 'omx-managed-block'
    ? existingContent.startsWith('\r\n', owner.start + OMX_MANAGED_AGENTS_START_MARKER.length)
    : existingContent.includes('\r\n')
  const eol = crlf ? '\r\n' : '\n'
  const inner = owner.kind === 'user-owned' ? normalized
    : preserveUserOmxPolicyBlocks(existingContent.slice(owner.start, owner.end), normalized)
  const block = [OMX_MANAGED_AGENTS_START_MARKER, inner.trimEnd(), OMX_MANAGED_AGENTS_END_MARKER].join(eol)
  if (owner.kind !== 'user-owned') {
    // Promote an existing table or root scaffold in place, keeping exactly one model table.
    return existingContent.slice(0, owner.start) + block + existingContent.slice(owner.end)
  }
  const separator = existingContent.endsWith('\n') ? eol : eol + eol
  return existingContent + separator + block + eol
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
