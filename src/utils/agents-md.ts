import { createHash } from 'node:crypto'
import { lstat, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  OMX_MODELS_BUILTIN_PROVIDER_NOTE,
  OMX_MODELS_CUSTOM_PROVIDER_NOTE,
  OMX_MODELS_END_MARKER,
  OMX_MODELS_START_MARKER,
} from './agents-model-table.js'
import { maskMarkdownFencedLines } from '../planning/markdown-structure.js'

export const OMX_GENERATED_AGENTS_MARKER = '<!-- omx:generated:agents-md -->'
export const OMX_MANAGED_AGENTS_START_MARKER = '<!-- OMX:AGENTS:START -->'
export const OMX_MANAGED_AGENTS_END_MARKER = '<!-- OMX:AGENTS:END -->'
export const OMX_USER_POLICY_START_MARKER = '<!-- USER:OMX:POLICY:START -->'
export const OMX_USER_POLICY_END_MARKER = '<!-- USER:OMX:POLICY:END -->'
export const OMX_USER_POLICY_PROJECTION_START_MARKER = '<!-- OMX:USER-POLICY:PROJECTION:START -->'
export const OMX_USER_POLICY_PROJECTION_END_MARKER = '<!-- OMX:USER-POLICY:PROJECTION:END -->'
const EXTERNAL_POLICY_RESERVED_MARKERS = [
  OMX_GENERATED_AGENTS_MARKER,
  OMX_MANAGED_AGENTS_START_MARKER,
  OMX_MANAGED_AGENTS_END_MARKER,
  OMX_MODELS_START_MARKER,
  OMX_MODELS_END_MARKER,
  OMX_USER_POLICY_START_MARKER,
  OMX_USER_POLICY_END_MARKER,
  OMX_USER_POLICY_PROJECTION_START_MARKER,
  OMX_USER_POLICY_PROJECTION_END_MARKER,
] as const

export const OMX_AGENTS_OWNERSHIP_VERSION = 1
const OMX_AGENTS_OWNERSHIP_V1_REQUIRED_TEXT = [
  OMX_GENERATED_AGENTS_MARKER,
  '<!-- OMX:GUIDANCE:OPERATING:START -->',
  '<!-- OMX:GUIDANCE:OPERATING:END -->',
  '<!-- OMX:GUIDANCE:VERIFYSEQ:START -->',
  '<!-- OMX:GUIDANCE:VERIFYSEQ:END -->',
  // RUNTIME markers are injected by the session overlay; the generated
  // template only documents them inside inline code.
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

export function externalPolicyProjectionDelimiterError(content: string): string | undefined {
  const visible = maskMarkdownFencedLines(content)
  const start = visible.indexOf(OMX_USER_POLICY_PROJECTION_START_MARKER)
  const end = visible.indexOf(OMX_USER_POLICY_PROJECTION_END_MARKER)
  if (start === -1 && end === -1) return
  if (
    start >= 0 && end > start &&
    start === visible.lastIndexOf(OMX_USER_POLICY_PROJECTION_START_MARKER) &&
    end === visible.lastIndexOf(OMX_USER_POLICY_PROJECTION_END_MARKER)
  ) return

  const reason = start === -1 ? 'Missing START' : end === -1 ? 'Missing END'
    : end < start ? 'Reversed delimiters' : 'Duplicate delimiters'
  return `Malformed external user policy projection (${reason}). Repair: Back up the file and keep exactly one ${OMX_USER_POLICY_PROJECTION_START_MARKER} followed by one ${OMX_USER_POLICY_PROJECTION_END_MARKER}, then retry.`
}

export function agentsUserPolicySourcePath(codexHomeDir: string): string {
  return join(codexHomeDir, 'omx', 'user-policy.md')
}

function stripExternalPolicyProjections(content: string): string {
  const visible = maskMarkdownFencedLines(content)
  let result = ''
  let cursor = 0
  while (cursor < visible.length) {
    const start = visible.indexOf(OMX_USER_POLICY_PROJECTION_START_MARKER, cursor)
    if (start === -1) break
    const end = visible.indexOf(OMX_USER_POLICY_PROJECTION_END_MARKER, start)
    if (end === -1) break
    result += content.slice(cursor, start)
    cursor = end + OMX_USER_POLICY_PROJECTION_END_MARKER.length
  }
  return result + content.slice(cursor)
}

function projectionRanges(content: string): Array<[number, number]> {
  const visible = maskMarkdownFencedLines(content)
  const ranges: Array<[number, number]> = []
  let cursor = 0
  while (cursor < visible.length) {
    const start = visible.indexOf(OMX_USER_POLICY_PROJECTION_START_MARKER, cursor)
    if (start === -1) break
    const end = visible.indexOf(OMX_USER_POLICY_PROJECTION_END_MARKER, start)
    if (end === -1) break
    const blockEnd = end + OMX_USER_POLICY_PROJECTION_END_MARKER.length
    ranges.push([start, blockEnd])
    cursor = blockEnd
  }
  return ranges
}

export function hasOmxManagedAgentsSections(content: string): boolean {
  const visible = maskMarkdownFencedLines(content)
  return (
    isOmxGeneratedAgentsMd(content) ||
    (visible.includes(OMX_MANAGED_AGENTS_START_MARKER) &&
      visible.includes(OMX_MANAGED_AGENTS_END_MARKER)) ||
    (visible.includes(OMX_MODELS_START_MARKER) &&
      visible.includes(OMX_MODELS_END_MARKER)) ||
    (visible.includes(OMX_USER_POLICY_PROJECTION_START_MARKER) &&
      visible.includes(OMX_USER_POLICY_PROJECTION_END_MARKER))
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
  record?: AgentsGuidanceRecordStatus,
): boolean {
  if (record !== undefined && record !== 'missing' && record !== 'invalid') {
    if (record.schemaVersion !== AGENTS_GUIDANCE_RECORD_SCHEMA_VERSION) {
      return false
    }
    if (guidanceSectionsMatch(classifyAgentsFile(content), record)) return true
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
  record?: AgentsGuidanceRecordStatus,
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
  const projections = projectionRanges(content)
  let searchFrom = 0

  while (searchFrom < visible.length) {
    const startIndex = visible.indexOf(OMX_USER_POLICY_START_MARKER, searchFrom)
    if (startIndex === -1) break

    const endIndex = visible.indexOf(OMX_USER_POLICY_END_MARKER, startIndex)
    if (endIndex === -1) break

    const blockEnd = endIndex + OMX_USER_POLICY_END_MARKER.length
    if (!projections.some(([start, end]) => startIndex >= start && startIndex < end)) {
      blocks.push(content.slice(startIndex, blockEnd))
    }
    searchFrom = blockEnd
  }

  return blocks
}

function stripLineEnding(line: string): string {
  return line.replace(/\r?\n$/, '')
}

function canonicalBlankSeparator(line: string, eol: string): string {
  return stripLineEnding(line).trim() === '' ? eol : line
}

// Each independently padded policy block contributes two stripped variants
// (canonical blank separator or dropped). Keep enough bounded state for
// realistic multi-block files without allowing unbounded growth.
const MAX_STANDALONE_BLOCK_VARIANTS = 4096

interface StrippedLineState {
  visible: string[]
  visibleMasked: string[]
}

function stripInlineMarkedBlocks(
  standaloneStripped: string,
  maskedStripped: string,
  startMarker: string,
  endMarker: string,
): string {
  let result = ''
  let cursor = 0
  while (cursor < standaloneStripped.length) {
    const start = maskedStripped.indexOf(startMarker, cursor)
    if (start === -1) break
    const end = maskedStripped.indexOf(endMarker, start)
    if (end === -1) break
    result += standaloneStripped.slice(cursor, start)
    cursor = end + endMarker.length
  }
  return result + standaloneStripped.slice(cursor)
}

function stripStandaloneMarkedBlocksVariants(
  content: string,
  startMarker: string,
  endMarker: string,
): string[] {
  const linePattern = /[^\n]*\n|[^\n]+$/g
  const lines = content.match(linePattern) ?? []
  const maskedLines = maskMarkdownFencedLines(content).match(linePattern) ?? []
  let states: StrippedLineState[] = [{ visible: [], visibleMasked: [] }]
  let index = 0
  while (index < lines.length) {
    if (stripLineEnding(maskedLines[index]).trim() !== startMarker) {
      for (const state of states) {
        state.visible.push(lines[index])
        state.visibleMasked.push(maskedLines[index])
      }
      index += 1
      continue
    }
    let end = -1
    for (let next = index + 1; next < lines.length; next += 1) {
      if (stripLineEnding(maskedLines[next]).trim() === endMarker) {
        end = next
        break
      }
    }
    if (end === -1) {
      for (const state of states) {
        state.visible.push(lines[index])
        state.visibleMasked.push(maskedLines[index])
      }
      index += 1
      continue
    }
    const blankBefore = (line: string): boolean => stripLineEnding(line).trim() === ''
    let afterBlankCount = 0
    while (
      end + 1 + afterBlankCount < lines.length &&
      blankBefore(lines[end + 1 + afterBlankCount])
    ) afterBlankCount += 1
    const nextIndex = end + 1 + afterBlankCount
    const hasNextContent = nextIndex < lines.length
    const nextStates: StrippedLineState[] = []
    for (let stateIndex = 0; stateIndex < states.length; stateIndex += 1) {
      const state = states[stateIndex]
      let beforeBlankCount = 0
      while (
        beforeBlankCount < state.visible.length &&
        blankBefore(state.visible[state.visible.length - 1 - beforeBlankCount])
      ) beforeBlankCount += 1
      const hasPrevContent = state.visible.length > beforeBlankCount
      const baseVisible = beforeBlankCount > 0
        ? state.visible.slice(0, state.visible.length - beforeBlankCount)
        : state.visible
      const baseMasked = beforeBlankCount > 0
        ? state.visibleMasked.slice(0, state.visibleMasked.length - beforeBlankCount)
        : state.visibleMasked
      // A standalone block replaces its surrounding line separators, including
      // any blank-line padding. Keep one separator only between surrounding
      // generated content, and leave a single recovered separator blank behind.
      // The zero-separator reconstruction stays as an alternate digest because
      // blank padding between adjacent generated lines cannot be distinguished
      // from an original blank separator without the recorded baseline.
      const separator = hasPrevContent && hasNextContent &&
        (beforeBlankCount > 0 || afterBlankCount > 0)
        ? beforeBlankCount > 0
          ? {
            raw: state.visible[state.visible.length - 1],
            masked: state.visibleMasked[state.visibleMasked.length - 1],
          }
          : {
            raw: lines[end + 1],
            masked: maskedLines[end + 1],
          }
        : undefined
      const reservedForRemainingStates = states.length - 1 - stateIndex
      if (!separator) {
        nextStates.push({
          visible: [...baseVisible],
          visibleMasked: [...baseMasked],
        })
      } else {
        const previousContent = baseVisible[baseVisible.length - 1] ?? ''
        const preferredEol = previousContent.endsWith('\r\n') ? '\r\n' : '\n'
        nextStates.push({
          visible: [
            ...baseVisible,
            canonicalBlankSeparator(separator.raw, preferredEol),
          ],
          visibleMasked: [
            ...baseMasked,
            canonicalBlankSeparator(separator.masked, preferredEol),
          ],
        })
        if (
          nextStates.length + 1 + reservedForRemainingStates <=
            MAX_STANDALONE_BLOCK_VARIANTS
        ) {
          nextStates.push({
            visible: [...baseVisible],
            visibleMasked: [...baseMasked],
          })
        }
      }
    }
    const seenStates = new Set<string>()
    states = nextStates.filter((state) => {
      const key = `${state.visible.join('')}\u0000${state.visibleMasked.join('')}`
      if (seenStates.has(key)) return false
      seenStates.add(key)
      return true
    })
    index = nextIndex
  }
  const results: string[] = []
  const seenResults = new Set<string>()
  for (const state of states) {
    const standaloneStripped = state.visible.join('')
    const maskedStripped = state.visibleMasked.join('')
    const result = stripInlineMarkedBlocks(
      standaloneStripped,
      maskedStripped,
      startMarker,
      endMarker,
    )
    if (seenResults.has(result)) continue
    seenResults.add(result)
    results.push(result)
  }
  return results.length > 0 ? results : ['']
}

function stripUserOmxPolicyBlocksVariants(content: string): string[] {
  return stripStandaloneMarkedBlocksVariants(
    content,
    OMX_USER_POLICY_START_MARKER,
    OMX_USER_POLICY_END_MARKER,
  )
}

// Digest only the generated bytes in the managed region. User policy blocks are
// preserved separately and user-authored wrappers stay outside the digest.
export const AGENTS_GUIDANCE_RECORD_SCHEMA_VERSION = 1 as const
export const AGENTS_GUIDANCE_GENERATOR_VERSION = 'omx-agents-md-v1'
const AGENTS_GUIDANCE_LEGACY_GENERATOR_VERSION = 'omx-agents-md-legacy-v1'
const AGENTS_GUIDANCE_LEGACY_SECTION_ID = 'legacy-digest'

export type Ownership =
  | 'user-owned'
  | 'omx-generated'
  | 'omx-managed-block'
  | 'ambiguous'
  | 'malformed'

export interface SectionRecord {
  id: string
  sha256: string
  baseRef?: string
  alternateSha256?: string[]
}

export interface OwnershipRecord {
  schemaVersion: typeof AGENTS_GUIDANCE_RECORD_SCHEMA_VERSION
  generatorVersion: string
  scope: 'user' | 'project'
  managedSections: SectionRecord[]
}

export interface AgentsClassificationIssue {
  code: 'ambiguous-agents' | 'ambiguous-models' | 'ambiguous-policy' | 'ambiguous-projection'
  nextStep: string
}

export interface AgentsManagedRegion {
  start: number
  end: number
  maskedBlock: string
}

export interface AgentsFileClassification {
  ownership: Ownership
  issues: AgentsClassificationIssue[]
  delimiterError?: string
  hasGeneratedMarker: boolean
  hasManagedBlock: boolean
  managedRegionCount: number | null
  modelRegionCount: number | null
  policyRegionCount: number | null
  policyBlocks: string[]
  managedRegions: AgentsManagedRegion[]
  modelRegions: AgentsManagedRegion[]
  externalPolicyRegions: AgentsManagedRegion[]
  modelsAmbiguous: boolean
  policyAmbiguous: boolean
  projectionAmbiguous: boolean
  sections: SectionRecord[]
  legacyDigests: string[]
}

export interface ClassifyAgentsFileOptions {
  allowMultipleManagedRegions?: boolean
  allowMultipleModelTables?: boolean
}

export type AgentsGuidanceRecordStatus = OwnershipRecord | 'missing' | 'invalid'

export function agentsGuidanceRecordPath(agentsMdDst: string): string {
  return join(dirname(agentsMdDst), '.omx', 'agents-guidance.json')
}

function parseBoundaryRegions(
  text: string,
  start: string,
  end: string,
): string[] | 'start' | 'end' {
  const parts = text.split(start)
  if (parts[0].includes(end)) return 'end'
  const blocks: string[] = []
  for (const part of parts.slice(1)) {
    const at = part.indexOf(end)
    if (at < 0) return 'start'
    if (at !== part.lastIndexOf(end)) return 'end'
    blocks.push(start + part.slice(0, at + end.length))
  }
  return blocks
}

function containsManagedBoundary(block: string): boolean {
  return (
    block.includes(OMX_MANAGED_AGENTS_START_MARKER) ||
    block.includes(OMX_MANAGED_AGENTS_END_MARKER)
  )
}

function offsetBoundaryRegions(
  masked: string,
  startMarker: string,
  blocks: string[],
): AgentsManagedRegion[] {
  const regions: AgentsManagedRegion[] = []
  let cursor = 0
  for (const maskedBlock of blocks) {
    const start = masked.indexOf(startMarker, cursor)
    if (start < 0) break
    const end = start + maskedBlock.length
    cursor = end
    regions.push({ start, end, maskedBlock })
  }
  return regions
}

// Strip only the structural line ending that separates each marker from its
// section body so formatting added by users inside the section stays part of
// the digest.
function canonicalSectionBytes(content: string): string {
  let result = content
  if (result.startsWith('\r\n')) result = result.slice(2)
  else if (result.startsWith('\n')) result = result.slice(1)
  if (result.endsWith('\r\n')) result = result.slice(0, -2)
  else if (result.endsWith('\n')) result = result.slice(0, -1)
  return result
}

function digestManagedRegionVariants(region: string): string[] {
  const variants = new Set<string>()
  for (const stripped of stripUserOmxPolicyBlocksVariants(stripExternalPolicyProjections(region))) {
    variants.add(
      createHash('sha256')
        .update(canonicalSectionBytes(stripped))
        .digest('hex'),
    )
  }
  return [...variants]
}

function digestManagedRegionSection(id: string, region: string): SectionRecord {
  const digests = digestManagedRegionVariants(region)
  return {
    id,
    sha256: digests[0] ?? '',
    ...(digests.length > 1 ? { alternateSha256: digests.slice(1) } : {}),
  }
}

const NORMALIZED_MODEL_TABLE_PROVIDER_NOTE = 'Auto-generated by `omx setup` (provider note)'
const LEGACY_MODEL_TABLE_PROVIDER_NOTE = 'Auto-generated by `omx setup` from the current `config.toml` plus OMX model overrides.'

function normalizeModelTableProviderNote(block: string): string {
  const parts = block.split(/(\r?\n)/)
  for (let index = 0; index < parts.length; index += 2) {
    if (
      parts[index] === OMX_MODELS_BUILTIN_PROVIDER_NOTE ||
      parts[index] === OMX_MODELS_CUSTOM_PROVIDER_NOTE ||
      parts[index] === LEGACY_MODEL_TABLE_PROVIDER_NOTE
    ) {
      parts[index] = NORMALIZED_MODEL_TABLE_PROVIDER_NOTE
    }
  }
  return parts.join('')
}

// Model, reasoning and provider prose depend on local config and env; normalize
// only those generated values so stale tables still refresh while any other
// table edit conflicts.
function normalizeModelTableVariables(
  content: string,
  regions: AgentsManagedRegion[],
): string {
  let result = content
  for (const region of [...regions].sort((left, right) => right.start - left.start)) {
    const block = result.slice(region.start, region.end)
    const normalized = normalizeModelTableProviderNote(block).replace(
      /^(\|[^|\r\n]+\|[^|\r\n]+\|)([^|\r\n]+)(\|)([^|\r\n]+)(\|[^\r\n]*?)(\r?)$/gm,
      (line, prefix: string, _model: string, separator: string, _effort: string, suffix: string, carriageReturn: string) => {
        const head = prefix.trim()
        if (head === '| Role | Tier |' || head === '| --- | --- |') return line
        return `${prefix}*${separator}*${suffix}${carriageReturn}`
      },
    )
    result = `${result.slice(0, region.start)}${normalized}${result.slice(region.end)}`
  }
  return result
}

const CURRENT_MODEL_TABLE_HEADER = '| Role | Tier | Model | Reasoning Effort | Use Case |'
const LEGACY_MODEL_TABLE_HEADER = '| Role | Model | Reasoning Effort | Use Case |'

function modelTableHeaderMatches(
  content: string,
  region: AgentsManagedRegion,
  headers: readonly string[],
): boolean {
  const body = content.slice(
    region.start + OMX_MODELS_START_MARKER.length,
    region.end - OMX_MODELS_END_MARKER.length,
  )
  return body
    .split(/\r?\n/)
    .some((line) => headers.includes(line.trim()))
}

// Older or hand-migrated model tables may use the pre-tier four-column header.
// Treat only recognized headers as migratable stale content; an edited table
// header in a recordless model-only file must be preserved as a local edit.
function hasCurrentModelTableHeader(
  content: string,
  region: AgentsManagedRegion,
): boolean {
  return modelTableHeaderMatches(content, region, [CURRENT_MODEL_TABLE_HEADER])
}

function hasUnrecognizedModelOnlyHeader(
  content: string,
  classification: AgentsFileClassification,
): boolean {
  if (
    classification.managedRegions.length !== 0 ||
    classification.hasGeneratedMarker ||
    classification.modelRegions.length !== 1
  ) return false
  const region = classification.modelRegions[0]
  if (modelTableHeaderMatches(
    content,
    region,
    [CURRENT_MODEL_TABLE_HEADER, LEGACY_MODEL_TABLE_HEADER],
  )) return false
  const body = content.slice(
    region.start + OMX_MODELS_START_MARKER.length,
    region.end - OMX_MODELS_END_MARKER.length,
  )
  return body.split(/\r?\n/).some((line) => {
    const trimmed = line.trim()
    if (!trimmed.startsWith('|')) return false
    const cells = trimmed.split('|').slice(1, -1).map((cell) => cell.trim())
    if (cells.length < 2) return false
    return cells[0] === 'Role' || cells.length >= 4
  })
}

export function modelTableSectionsMatch(
  existing: string,
  incoming: string,
): boolean {
  const sections = (content: string): string[] | undefined => {
    const classification = classifyAgentsFile(content)
    if (classification.delimiterError || classification.issues.length > 0) {
      return undefined
    }
    return classification.modelRegions.map((region) => {
      const block = content.slice(region.start, region.end)
      return canonicalSectionBytes(
        normalizeModelTableVariables(block, [{
          start: 0,
          end: block.length,
          maskedBlock: block,
        }]),
      ).replace(/\r\n/g, '\n')
    })
  }
  const existingSections = sections(existing)
  const incomingSections = sections(incoming)
  if (existingSections === undefined || incomingSections === undefined) {
    return false
  }
  if (existingSections.length === 0) return true
  return existingSections.length === incomingSections.length &&
    existingSections.every((section, index) => section === incomingSections[index])
}

// Recordless model-table-only files can later be written as a managed block.
// Compare generated table structure and role rows so stale generated tables
// still migrate while edits to headings or roles still conflict. Older tables
// use four columns without a tier, so compare those by role instead of the
// current five-column role/tier pair.
function legacyModelTableShapeMatches(existing: string, incoming: string): boolean {
  const MODEL_HEADER_TOKEN = '#omx-model-table-header#'
  const MODEL_SEPARATOR_TOKEN = '#omx-model-table-separator#'
  const sections = (content: string): Array<{
    structure: string[]
    rows: Array<{ role: string; roleTier: string; row: string }>
    hasProviderNote: boolean
    legacyColumns: boolean
  }> | undefined => {
    const classification = classifyAgentsFile(content)
    if (classification.delimiterError || classification.issues.length > 0) {
      return undefined
    }
    return classification.modelRegions.map((region) => {
      const block = content.slice(region.start, region.end)
      const normalizedLines = canonicalSectionBytes(
        normalizeModelTableVariables(block, [{
          start: 0,
          end: block.length,
          maskedBlock: block,
        }]),
      ).replace(/\r\n/g, '\n').split('\n')
      const structure: string[] = []
      const rows: Array<{ role: string; roleTier: string; row: string }> = []
      let hasProviderNote = false
      let legacyColumns = false
      let headerColumns: number | undefined
      const lines = canonicalSectionBytes(block).replace(/\r\n/g, '\n').split('\n')
      for (const [lineIndex, line] of lines.entries()) {
        const trimmed = line.trim()
        if (!trimmed) continue
        if (normalizeModelTableProviderNote(trimmed) === NORMALIZED_MODEL_TABLE_PROVIDER_NOTE) {
          hasProviderNote = true
          continue
        }
        if (trimmed === CURRENT_MODEL_TABLE_HEADER) {
          headerColumns = 5
          structure.push(MODEL_HEADER_TOKEN)
          continue
        }
        if (trimmed === LEGACY_MODEL_TABLE_HEADER) {
          legacyColumns = true
          headerColumns = 4
          structure.push(MODEL_HEADER_TOKEN)
          continue
        }
        if (!trimmed.startsWith('|')) {
          structure.push(trimmed)
          continue
        }
        const cells = trimmed.split('|').slice(1, -1).map((cell) => cell.trim())
        if (cells.length >= 2 && cells.every((cell) => /^-{3,}$/.test(cell))) {
          if (headerColumns !== undefined && cells.length === headerColumns) {
            structure.push(MODEL_SEPARATOR_TOKEN)
          } else {
            structure.push(trimmed)
          }
          continue
        }
        if (legacyColumns) {
          if (cells.length === 4) {
            rows.push({ role: cells[0], roleTier: cells[0], row: trimmed })
            continue
          }
          if (cells.length >= 5) {
            rows.push({ role: cells[0], roleTier: JSON.stringify([cells[0], cells[1]]), row: trimmed })
            continue
          }
          structure.push(trimmed)
          continue
        }
        if (cells.length < 5) {
          structure.push(trimmed)
          continue
        }
        if (cells[0] === 'Role') {
          structure.push(trimmed)
          continue
        }
        rows.push({
          role: cells[0],
          roleTier: JSON.stringify([cells[0], cells[1]]),
          row: (normalizedLines[lineIndex] ?? line).trim(),
        })
      }
      return { structure, rows, hasProviderNote, legacyColumns }
    })
  }
  const existingSections = sections(existing)
  const incomingSections = sections(incoming)
  if (
    existingSections === undefined ||
    incomingSections === undefined ||
    existingSections.length === 0 ||
    existingSections.length !== incomingSections.length
  ) return false
  return existingSections.every((section, index) => {
    const incomingSection = incomingSections[index]
    if (section.legacyColumns) {
      if (!section.structure.every((line) => incomingSection.structure.includes(line))) {
        return false
      }
      const existingRoles = section.rows.map(({ role }) => role).sort()
      if (section.hasProviderNote) {
        const incomingRoles = incomingSection.rows.map(({ role }) => role).sort()
        return existingRoles.join('\n') === incomingRoles.join('\n')
      }
      const incomingRoles = new Set(incomingSection.rows.map(({ role }) => role))
      return existingRoles.every((role) => incomingRoles.has(role))
    }
    if (section.structure.join('\n') !== incomingSection.structure.join('\n')) return false
    if (section.hasProviderNote) {
      const rowKeys = (rows: Array<{ row: string }>): string[] =>
        rows.map(({ row }) => row).sort()
      return rowKeys(section.rows).join('\n') ===
        rowKeys(incomingSection.rows).join('\n')
    }
    const incomingRoleTiers = new Set(
      incomingSection.rows.map(({ roleTier }) => roleTier),
    )
    return section.rows.every(({ roleTier }) => incomingRoleTiers.has(roleTier))
  })
}

function guidanceBaselineVariants(text: string): string[] {
  return stripUserOmxPolicyBlocksVariants(text).map((variant) =>
    canonicalSectionBytes(variant),
  )
}

function managedGuidanceContentForBaseline(content: string): string[] | undefined {
  const classification = classifyAgentsFile(content)
  // Without a baseline, treat a locally edited or moved external policy
  // projection conservatively instead of stripping it from the comparison.
  if (classification.managedRegions.length === 1) {
    const region = classification.managedRegions[0]
    const bodyStart = region.start + OMX_MANAGED_AGENTS_START_MARKER.length
    const bodyEnd = region.end - OMX_MANAGED_AGENTS_END_MARKER.length
    const body = content.slice(bodyStart, bodyEnd)
    const modelRegions = classification.modelRegions
      .filter((model) => model.start >= bodyStart && model.end <= bodyEnd)
      .map((model) => ({
        ...model,
        start: model.start - bodyStart,
        end: model.end - bodyStart,
      }))
    return guidanceBaselineVariants(
      normalizeModelTableVariables(body, modelRegions),
    )
  }
  if (classification.hasGeneratedMarker && classification.managedRegions.length === 0) {
    return guidanceBaselineVariants(
      normalizeModelTableVariables(content, classification.modelRegions),
    )
  }
  return undefined
}

function modelOnlyGuidanceContentForBaseline(
  content: string,
  classification: AgentsFileClassification,
): string[] | undefined {
  if (
    classification.managedRegions.length !== 0 ||
    classification.hasGeneratedMarker ||
    classification.modelRegions.length !== 1
  ) return undefined
  if (!hasCurrentModelTableHeader(content, classification.modelRegions[0])) {
    return undefined
  }
  return guidanceBaselineVariants(
    normalizeModelTableVariables(content, classification.modelRegions),
  )
}

function guidanceBaselineVariantsMatch(
  existing: string[],
  incoming: string[],
): boolean {
  const incomingSet = new Set(incoming)
  return existing.some((variant) => incomingSet.has(variant))
}

const PRISTINE_MODEL_BLOCK_PATTERN = new RegExp(
  `${OMX_MODELS_START_MARKER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*?${OMX_MODELS_END_MARKER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`,
  'g',
)

function pristineGuidanceComparisonContents(content: string): string[] | undefined {
  const classification = classifyAgentsFile(content)
  if (classification.delimiterError || classification.issues.length > 0) {
    return undefined
  }
  let generated: string
  if (classification.managedRegions.length === 1) {
    const region = classification.managedRegions[0]
    generated = content.slice(
      region.start + OMX_MANAGED_AGENTS_START_MARKER.length,
      region.end - OMX_MANAGED_AGENTS_END_MARKER.length,
    )
  } else if (
    classification.hasGeneratedMarker &&
    classification.managedRegions.length === 0
  ) {
    generated = content
  } else {
    return undefined
  }
  const results = new Set<string>()
  for (const withoutPolicy of stripUserOmxPolicyBlocksVariants(generated)) {
    for (const withoutProjection of stripStandaloneMarkedBlocksVariants(
      withoutPolicy,
      OMX_USER_POLICY_PROJECTION_START_MARKER,
      OMX_USER_POLICY_PROJECTION_END_MARKER,
    )) {
      results.add(
        canonicalSectionBytes(
          withoutProjection.replace(
            PRISTINE_MODEL_BLOCK_PATTERN,
            `${OMX_MODELS_START_MARKER}${OMX_MODELS_END_MARKER}`,
          ),
        ).replace(/\r\n/g, '\n'),
      )
    }
  }
  return results.size > 0 ? [...results] : undefined
}

// A legacy file without an ownership record can be removed only when its
// generated bytes match a known pristine rendering for the same scope.
export function isKnownPristineLegacyAgentsGuidance(
  content: string,
  knownRenderedContents: readonly string[],
): boolean {
  const actual = pristineGuidanceComparisonContents(content)
  if (actual === undefined) return false
  const actualSet = new Set(actual)
  return knownRenderedContents.some((candidate) =>
    pristineGuidanceComparisonContents(candidate)?.some((variant) =>
      actualSet.has(variant),
    ) ?? false,
  )
}

function digestPolicyProjection(region: string): string {
  return createHash('sha256').update(canonicalSectionBytes(region)).digest('hex')
}

export function classifyAgentsFile(
  content: string,
  options: ClassifyAgentsFileOptions = {},
): AgentsFileClassification {
  const masked = maskMarkdownFencedLines(content)
  const issues: AgentsClassificationIssue[] = []
  const parseRegions = (
    code: AgentsClassificationIssue['code'],
    label: string,
    start: string,
    end: string,
  ): string[] | null => {
    const result = parseBoundaryRegions(masked, start, end)
    if (Array.isArray(result)) return result
    issues.push({
      code,
      nextStep: `Review the unmatched ${label} ${result} delimiter before refreshing.`,
    })
    return null
  }

  const managed = parseRegions(
    'ambiguous-agents',
    'OMX:AGENTS',
    OMX_MANAGED_AGENTS_START_MARKER,
    OMX_MANAGED_AGENTS_END_MARKER,
  )
  const models = parseRegions(
    'ambiguous-models',
    'OMX:MODELS',
    OMX_MODELS_START_MARKER,
    OMX_MODELS_END_MARKER,
  )
  const policy = parseRegions(
    'ambiguous-policy',
    'USER:OMX:POLICY',
    OMX_USER_POLICY_START_MARKER,
    OMX_USER_POLICY_END_MARKER,
  )
  const projection = parseRegions(
    'ambiguous-projection',
    'OMX:USER-POLICY:PROJECTION',
    OMX_USER_POLICY_PROJECTION_START_MARKER,
    OMX_USER_POLICY_PROJECTION_END_MARKER,
  )

  const overlap =
    models?.some((block) =>
      block.includes(OMX_USER_POLICY_START_MARKER) ||
      block.includes(OMX_USER_POLICY_END_MARKER)) ||
    policy?.some((block) =>
      block.includes(OMX_MODELS_START_MARKER) ||
      block.includes(OMX_MODELS_END_MARKER))
  const projectionOverlap =
    projection?.some((block) =>
      block.includes(OMX_USER_POLICY_START_MARKER) ||
      block.includes(OMX_USER_POLICY_END_MARKER) ||
      block.includes(OMX_MODELS_START_MARKER) ||
      block.includes(OMX_MODELS_END_MARKER)) ||
    policy?.some((block) =>
      block.includes(OMX_USER_POLICY_PROJECTION_START_MARKER) ||
      block.includes(OMX_USER_POLICY_PROJECTION_END_MARKER)) ||
    models?.some((block) =>
      block.includes(OMX_USER_POLICY_PROJECTION_START_MARKER) ||
      block.includes(OMX_USER_POLICY_PROJECTION_END_MARKER))
  const multipleModels =
    !options.allowMultipleModelTables && models !== null && models.length > 1
  const ambiguousModels =
    !models || Boolean(overlap || projectionOverlap) || multipleModels ||
    Boolean(models?.some(containsManagedBoundary))
  const ambiguousPolicy =
    !policy || Boolean(overlap || projectionOverlap) ||
    Boolean(policy?.some(containsManagedBoundary))
  const ambiguousProjection =
    !projection || Boolean(projectionOverlap) ||
    (projection !== null && projection.length > 1) ||
    Boolean(projection?.some(containsManagedBoundary))

  if (models && ambiguousModels) {
    issues.push({
      code: 'ambiguous-models',
      nextStep: multipleModels
        ? 'Check for multiple model tables before refreshing.'
        : 'Review OMX:MODELS boundaries before refreshing.',
    })
  }
  if (policy && ambiguousPolicy) {
    issues.push({
      code: 'ambiguous-policy',
      nextStep: 'Review USER:OMX:POLICY boundaries before refreshing.',
    })
  }
  if (projection && ambiguousProjection) {
    issues.push({
      code: 'ambiguous-projection',
      nextStep: 'Review the external user policy projection boundaries before refreshing.',
    })
  }
  if (
    managed && !options.allowMultipleManagedRegions && managed.length > 1
  ) {
    issues.push({
      code: 'ambiguous-agents',
      nextStep: 'Check for multiple managed regions before refreshing.',
    })
  }

  const managedDelimiterError =
    managed !== null && options.allowMultipleManagedRegions
      ? undefined
      : managedAgentsDelimiterError(masked)
  const delimiterError =
    managedDelimiterError ??
    userPolicyDelimiterError(masked) ??
    externalPolicyProjectionDelimiterError(masked)
  const hasGeneratedMarker = isOmxGeneratedAgentsMd(masked)
  const managedRegions = managed
    ? offsetBoundaryRegions(masked, OMX_MANAGED_AGENTS_START_MARKER, managed)
    : []
  const modelRegions = models
    ? offsetBoundaryRegions(masked, OMX_MODELS_START_MARKER, models)
    : []
  const externalPolicyRegions = projection
    ? offsetBoundaryRegions(
      masked,
      OMX_USER_POLICY_PROJECTION_START_MARKER,
      projection,
    )
    : []

  const sections: SectionRecord[] = []
  if (managedRegions.length === 1) {
    const region = managedRegions[0]
    const body = content.slice(
      region.start + OMX_MANAGED_AGENTS_START_MARKER.length,
      region.end - OMX_MANAGED_AGENTS_END_MARKER.length,
    )
    sections.push(digestManagedRegionSection('managed-agents', body))
  }
  if (modelRegions.length === 1) {
    const region = modelRegions[0]
    const body = content.slice(
      region.start + OMX_MODELS_START_MARKER.length,
      region.end - OMX_MODELS_END_MARKER.length,
    )
    sections.push(digestManagedRegionSection('model-table', body))
  }
  if (managedRegions.length === 0 && hasGeneratedMarker) {
    sections.push(digestManagedRegionSection('generated-file', content))
  }
  if (externalPolicyRegions.length === 1) {
    const region = externalPolicyRegions[0]
    const body = content.slice(
      region.start + OMX_USER_POLICY_PROJECTION_START_MARKER.length,
      region.end - OMX_USER_POLICY_PROJECTION_END_MARKER.length,
    )
    sections.push({
      id: 'external-policy-projection',
      sha256: digestPolicyProjection(body),
    })
  }

  const ownership: Ownership = delimiterError
    ? 'malformed'
    : issues.length > 0
      ? 'ambiguous'
      : managedRegionCountOrNull(managed) > 0 ||
          modelRegions.length > 0 ||
          externalPolicyRegions.length > 0
        ? 'omx-managed-block'
        : hasGeneratedMarker
          ? 'omx-generated'
          : 'user-owned'

  return {
    ownership,
    issues,
    delimiterError,
    hasGeneratedMarker,
    hasManagedBlock: managedRegions.length > 0,
    managedRegionCount: managed === null ? null : managed.length,
    modelRegionCount: models === null ? null : models.length,
    policyRegionCount: policy === null ? null : policy.length,
    policyBlocks: policy === null ? extractUserOmxPolicyBlocks(masked) : policy,
    managedRegions,
    modelRegions,
    externalPolicyRegions,
    modelsAmbiguous: ambiguousModels,
    policyAmbiguous: ambiguousPolicy,
    projectionAmbiguous: ambiguousProjection,
    sections,
    legacyDigests: managedAgentsDigestVariants(content) ?? [],
  }
}

function managedRegionCountOrNull(regions: string[] | null): number {
  return regions === null ? 0 : regions.length
}

export function parseAgentsGuidanceRecord(
  raw: string,
  scope?: 'user' | 'project',
): OwnershipRecord | 'invalid' {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return 'invalid'
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return 'invalid'
  }
  const value = parsed as Record<string, unknown>
  if (value.schemaVersion === undefined && value.version === 1) {
    if (!scope) return 'invalid'
    if (
      typeof value.sha256 !== 'string' ||
      !/^[0-9a-f]{64}$/i.test(value.sha256)
    ) return 'invalid'
    return {
      schemaVersion: AGENTS_GUIDANCE_RECORD_SCHEMA_VERSION,
      generatorVersion: AGENTS_GUIDANCE_LEGACY_GENERATOR_VERSION,
      scope,
      managedSections: [{
        id: AGENTS_GUIDANCE_LEGACY_SECTION_ID,
        sha256: value.sha256.toLowerCase(),
      }],
    }
  }
  if (value.schemaVersion !== AGENTS_GUIDANCE_RECORD_SCHEMA_VERSION) {
    return 'invalid'
  }
  if (
    typeof value.generatorVersion !== 'string' ||
    value.generatorVersion.trim() === ''
  ) return 'invalid'
  if (value.scope !== 'user' && value.scope !== 'project') return 'invalid'
  if (!Array.isArray(value.managedSections) || value.managedSections.length === 0) {
    return 'invalid'
  }
  const seen = new Set<string>()
  const managedSections: SectionRecord[] = []
  for (const item of value.managedSections) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return 'invalid'
    }
    const section = item as Record<string, unknown>
    if (
      typeof section.id !== 'string' ||
      section.id === '' ||
      seen.has(section.id)
    ) return 'invalid'
    if (
      typeof section.sha256 !== 'string' ||
      !/^[0-9a-f]{64}$/i.test(section.sha256)
    ) return 'invalid'
    const sha256 = section.sha256.toLowerCase()
    let alternateSha256: string[] | undefined
    if (section.alternateSha256 !== undefined) {
      if (
        !Array.isArray(section.alternateSha256) ||
        section.alternateSha256.length === 0
      ) return 'invalid'
      const alternates = new Set<string>()
      for (const value of section.alternateSha256) {
        if (typeof value !== 'string' || !/^[0-9a-f]{64}$/i.test(value)) {
          return 'invalid'
        }
        const normalized = value.toLowerCase()
        if (normalized === sha256 || alternates.has(normalized)) {
          return 'invalid'
        }
        alternates.add(normalized)
      }
      alternateSha256 = [...alternates]
    }
    if (
      section.baseRef !== undefined &&
      (typeof section.baseRef !== 'string' || section.baseRef === '')
    ) return 'invalid'
    seen.add(section.id)
    managedSections.push({
      id: section.id,
      sha256,
      ...(alternateSha256 === undefined ? {} : { alternateSha256 }),
      ...(section.baseRef === undefined ? {} : { baseRef: section.baseRef }),
    })
  }
  return {
    schemaVersion: AGENTS_GUIDANCE_RECORD_SCHEMA_VERSION,
    generatorVersion: value.generatorVersion,
    scope: value.scope,
    managedSections,
  }
}

export async function readAgentsGuidanceRecord(
  agentsMdDst: string,
  scope?: 'user' | 'project',
): Promise<AgentsGuidanceRecordStatus> {
  const recordPath = agentsGuidanceRecordPath(agentsMdDst)
  try {
    const info = await lstat(recordPath)
    if (!info.isFile()) return 'invalid'
    return parseAgentsGuidanceRecord(await readFile(recordPath, 'utf-8'), scope)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 'missing'
    return 'invalid'
  }
}

export function serializeAgentsGuidanceRecord(
  content: string,
  scope: 'user' | 'project',
): string | undefined {
  const classification = classifyAgentsFile(content)
  if (
    classification.ownership !== 'omx-generated' &&
    classification.ownership !== 'omx-managed-block'
  ) return undefined
  if (classification.sections.length === 0) return undefined
  const record: OwnershipRecord = {
    schemaVersion: AGENTS_GUIDANCE_RECORD_SCHEMA_VERSION,
    generatorVersion: AGENTS_GUIDANCE_GENERATOR_VERSION,
    scope,
    managedSections: classification.sections,
  }
  return `${JSON.stringify(record, null, 2)}\n`
}

function canonicalSectionId(id: string): string {
  // Legacy records could hash a whole generated file before it was wrapped in
  // an explicit OMX:AGENTS block. Both describe the same generated section.
  return id === 'generated-file' ? 'managed-agents' : id
}

function sectionDigestSet(section: SectionRecord): Set<string> {
  return new Set([section.sha256, ...(section.alternateSha256 ?? [])])
}

export function guidanceSectionsMatch(
  classification: AgentsFileClassification,
  record: OwnershipRecord,
): boolean {
  if (
    record.generatorVersion === AGENTS_GUIDANCE_LEGACY_GENERATOR_VERSION &&
    record.managedSections.length === 1 &&
    record.managedSections[0]?.id === AGENTS_GUIDANCE_LEGACY_SECTION_ID
  ) {
    return classification.legacyDigests.includes(record.managedSections[0].sha256)
  }
  if (classification.sections.length !== record.managedSections.length) {
    return false
  }
  const current = new Map(
    classification.sections.map((section) => [
      canonicalSectionId(section.id),
      sectionDigestSet(section),
    ]),
  )
  const seen = new Set<string>()
  return record.managedSections.every((section) => {
    const id = canonicalSectionId(section.id)
    if (seen.has(id)) return false
    seen.add(id)
    const currentDigests = current.get(id)
    if (currentDigests === undefined) return false
    return [...sectionDigestSet(section)].some((digest) => currentDigests.has(digest))
  })
}

export interface PlanGuidanceChangeInput {
  operation: 'refresh' | 'uninstall'
  existing: string
  incoming?: string
  record: AgentsGuidanceRecordStatus
  scope: 'user' | 'project'
  allowMultipleManagedRegions?: boolean
  allowMultipleModelTables?: boolean
  externalPolicyProjectionVerified?: boolean
  legacyPristine?: boolean
}

export interface GuidanceChangePlan {
  operation: 'refresh' | 'uninstall'
  action: 'write' | 'unchanged' | 'conflict' | 'skip' | 'remove' | 'noop'
  reason: string
  message?: string
  classification: AgentsFileClassification
  record: AgentsGuidanceRecordStatus
}

export function planGuidanceChange(
  input: PlanGuidanceChangeInput,
): GuidanceChangePlan {
  const classification = classifyAgentsFile(input.existing, {
    allowMultipleManagedRegions: input.allowMultipleManagedRegions,
    allowMultipleModelTables: input.allowMultipleModelTables,
  })
  const base = {
    operation: input.operation,
    classification,
    record: input.record,
  }
  if (classification.ownership === 'malformed') {
    return {
      ...base,
      action: 'skip',
      reason: 'malformed',
      message: classification.delimiterError,
    }
  }
  if (classification.ownership === 'ambiguous') {
    return {
      ...base,
      action: 'skip',
      reason: 'ambiguous',
      message:
        classification.issues[0]?.nextStep ??
        'Review ambiguous AGENTS.md ownership boundaries before writing.',
    }
  }

  if (input.operation === 'refresh') {
    if (input.record === 'invalid') {
      return {
        ...base,
        action: 'conflict',
        reason: 'invalid-record',
        message:
          'The recorded AGENTS.md ownership baseline is invalid or has an unsupported schema version.',
      }
    }
    if (input.record !== 'missing') {
      if (input.record.scope !== input.scope) {
        return {
          ...base,
          action: 'conflict',
          reason: 'scope-mismatch',
          message:
            'The recorded AGENTS.md ownership baseline belongs to a different scope.',
        }
      }
      if (!guidanceSectionsMatch(classification, input.record)) {
        return {
          ...base,
          action: 'conflict',
          reason: 'record-mismatch',
          message: 'Local edits detected inside the OMX-managed AGENTS.md region.',
        }
      }
    }
    if (input.incoming !== undefined && input.incoming === input.existing) {
      return { ...base, action: 'unchanged', reason: 'content-current' }
    }
    if (
      input.record === 'missing' &&
      classification.externalPolicyRegions.length > 0 &&
      input.externalPolicyProjectionVerified === false
    ) {
      return {
        ...base,
        action: 'conflict',
        reason: 'unverified-projection',
        message:
          'External user policy projection has no recorded ownership baseline and does not match its current source. Back up local edits, reconcile the projected copy, or restore the ownership baseline before refreshing.',
      }
    }
    if (input.record === 'missing' && input.legacyPristine === false) {
      return {
        ...base,
        action: 'conflict',
        reason: 'unverified-legacy',
        message:
          'Local edits detected inside an OMX-managed AGENTS.md file that has no ownership baseline.',
      }
    }
    if (
      input.record === 'missing' &&
      input.legacyPristine !== true &&
      input.incoming !== undefined
    ) {
      const existingManaged = managedGuidanceContentForBaseline(input.existing)
      const incomingManaged = managedGuidanceContentForBaseline(input.incoming)
      const incomingClassification = classifyAgentsFile(input.incoming)
      const existingModelOnly = modelOnlyGuidanceContentForBaseline(
        input.existing,
        classification,
      )
      const incomingModelOnly = modelOnlyGuidanceContentForBaseline(
        input.incoming,
        incomingClassification,
      )
      if (hasUnrecognizedModelOnlyHeader(input.existing, classification)) {
        return {
          ...base,
          action: 'conflict',
          reason: 'unverified-legacy',
          message: 'Local edits detected inside an OMX-managed AGENTS.md file that has no ownership baseline.',
        }
      }
      const legacyFourColumnModelOnly =
        classification.managedRegions.length === 0 &&
        !classification.hasGeneratedMarker &&
        classification.modelRegions.length === 1 &&
        modelTableHeaderMatches(
          input.existing,
          classification.modelRegions[0],
          [LEGACY_MODEL_TABLE_HEADER],
        )
      if (
        legacyFourColumnModelOnly &&
        !legacyModelTableShapeMatches(input.existing, input.incoming)
      ) {
        return {
          ...base,
          action: 'conflict',
          reason: 'unverified-legacy',
          message: 'Local edits detected inside an OMX-managed AGENTS.md file that has no ownership baseline.',
        }
      }
      if (
        existingManaged !== undefined &&
        incomingManaged !== undefined &&
        !guidanceBaselineVariantsMatch(existingManaged, incomingManaged)
      ) {
        return {
          ...base,
          action: 'conflict',
          reason: 'unverified-legacy',
          message: 'Local edits detected inside an OMX-managed AGENTS.md file that has no ownership baseline.',
        };
      }
      if (
        existingModelOnly !== undefined &&
        incomingModelOnly !== undefined &&
        !guidanceBaselineVariantsMatch(existingModelOnly, incomingModelOnly)
      ) {
        return {
          ...base,
          action: 'conflict',
          reason: 'unverified-legacy',
          message: 'Local edits detected inside an OMX-managed AGENTS.md file that has no ownership baseline.',
        };
      }
      if (
        existingModelOnly !== undefined &&
        incomingModelOnly === undefined &&
        !legacyModelTableShapeMatches(input.existing, input.incoming)
      ) {
        return {
          ...base,
          action: 'conflict',
          reason: 'unverified-legacy',
          message: 'Local edits detected inside an OMX-managed AGENTS.md file that has no ownership baseline.',
        };
      }
    }
    return { ...base, action: 'write', reason: 'refresh' }
  }

  const hasOwnedContent = classification.sections.length > 0
  if (!hasOwnedContent) {
    return { ...base, action: 'noop', reason: 'user-owned' }
  }
  if (input.record === 'invalid') {
    return {
      ...base,
      action: 'skip',
      reason: 'invalid-record',
      message:
        'OMX-generated content differs from its recorded baseline or the record schema version is unsupported.',
    }
  }
  if (input.record === 'missing' && classification.externalPolicyRegions.length > 0 &&
    input.externalPolicyProjectionVerified !== true
  ) {
    return {
      ...base,
      action: 'skip',
      reason: 'unverified-projection',
      message:
        'External user policy projection has no recorded ownership baseline and does not match its current source. Re-run setup to reconcile it or restore the ownership baseline before uninstalling.',
    }
  }
  const hasUnverifiedNonProjectionSections = classification.sections.some(
    (section) => section.id !== 'external-policy-projection',
  )
  if (
    input.record === 'missing' &&
    hasUnverifiedNonProjectionSections &&
    input.legacyPristine !== true
  ) {
    return {
      ...base,
      action: 'skip',
      reason: 'unverified-legacy',
      message:
        'OMX-generated content has no recorded ownership baseline and does not match a known pristine rendering. Back up local edits, then restore the generated content or re-run setup before uninstalling.',
    }
  }
  if (input.record !== 'missing') {
    if (input.record.scope !== input.scope) {
      return {
        ...base,
        action: 'skip',
        reason: 'scope-mismatch',
        message:
          'OMX-generated content differs from its recorded baseline because the record scope does not match.',
      }
    }
    if (!guidanceSectionsMatch(classification, input.record)) {
      return {
        ...base,
        action: 'skip',
        reason: 'record-mismatch',
        message: 'OMX-generated content differs from its recorded baseline.',
      }
    }
  }
  return { ...base, action: 'remove', reason: 'verified' }
}

function managedAgentsDigestRegion(content: string): string | undefined {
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
  return region
}

export function managedAgentsDigestVariants(content: string): string[] | undefined {
  const region = managedAgentsDigestRegion(content)
  return region === undefined ? undefined : digestManagedRegionVariants(region)
}

export function managedAgentsDigest(content: string): string | undefined {
  return managedAgentsDigestVariants(content)?.[0]
}

function detectLineEnding(content: string): string {
  return content.includes('\r\n') ? '\r\n' : '\n'
}

function firstLineEnding(content: string, fallback: string): string {
  const index = content.indexOf('\n')
  if (index === -1) return fallback
  return index > 0 && content[index - 1] === '\r' ? '\r\n' : '\n'
}

function normalizeLineEndings(content: string, eol: string): string {
  return eol === '\n'
    ? content.replace(/\r\n/g, '\n')
    : content.replace(/\r?\n/g, eol)
}

function appendLineBlock(content: string, block: string, eol: string): string {
  if (content === '') return block
  if (!content.endsWith('\n')) return `${content}${eol}${eol}${block}`
  const endsWithBlankLine = /(?:\r?\n)(?:\r?\n)$/.test(content)
  return `${content}${endsWithBlankLine ? '' : eol}${block}`
}

interface UserPolicyPlacement {
  block: string
  before?: string
  after?: string
}

function userPolicyBlockPlacements(content: string): UserPolicyPlacement[] {
  const visible = maskMarkdownFencedLines(content)
  const projections = projectionRanges(content)
  const ranges: Array<[number, number]> = []
  let searchFrom = 0
  while (searchFrom < visible.length) {
    const startIndex = visible.indexOf(OMX_USER_POLICY_START_MARKER, searchFrom)
    if (startIndex === -1) break
    const endIndex = visible.indexOf(OMX_USER_POLICY_END_MARKER, startIndex)
    if (endIndex === -1) break
    const blockEnd = endIndex + OMX_USER_POLICY_END_MARKER.length
    if (!projections.some(([start, end]) => startIndex >= start && startIndex < end)) {
      ranges.push([startIndex, blockEnd])
    }
    searchFrom = blockEnd
  }
  if (ranges.length === 0) return []

  const lines = [...visible.matchAll(/[^\n]*\n|[^\n]+$/g)].map((match) => ({
    start: match.index ?? 0,
    end: (match.index ?? 0) + match[0].length,
    text: match[0],
  }))
  const overlapsPolicy = (line: { start: number; end: number }): boolean =>
    ranges.some(([start, end]) => line.end > start && line.start < end)
  const anchorText = (line: { text: string }): string =>
    stripLineEnding(line.text).trim()

  return ranges.map(([start, end]) => {
    const startLine = lines.findIndex((line) => start >= line.start && start < line.end)
    const endLine = lines.findIndex((line) => end - 1 >= line.start && end - 1 < line.end)
    let before: string | undefined
    for (let index = startLine - 1; index >= 0; index -= 1) {
      if (overlapsPolicy(lines[index])) continue
      const candidate = anchorText(lines[index])
      if (candidate) {
        before = candidate
        break
      }
    }
    let after: string | undefined
    for (let index = endLine + 1; index < lines.length; index += 1) {
      if (overlapsPolicy(lines[index])) continue
      const candidate = anchorText(lines[index])
      if (candidate) {
        after = candidate
        break
      }
    }
    return { block: content.slice(start, end), before, after }
  })
}

function findAnchorLine(
  visible: string,
  anchor: string,
): { start: number; end: number } | undefined {
  for (const match of visible.matchAll(/[^\n]*\n|[^\n]+$/g)) {
    if (stripLineEnding(match[0]).trim() !== anchor) continue
    const start = match.index ?? 0
    return { start, end: start + match[0].replace(/\r?\n$/, '').length }
  }
  return undefined
}

export function preserveUserOmxPolicyBlocks(
  existingContent: string,
  nextContent: string,
): string {
  const visibleNext = maskMarkdownFencedLines(nextContent)
  const missingPlacements = userPolicyBlockPlacements(existingContent).filter(
    ({ block }) => !visibleNext.includes(block),
  )
  if (missingPlacements.length === 0) return nextContent

  const generatedBytes = (content: string): string[] =>
    stripUserOmxPolicyBlocksVariants(content).map((variant) =>
      canonicalSectionBytes(variant).replace(/\r\n/g, '\n'),
    )
  const nextGeneratedBytes = new Set(generatedBytes(nextContent))
  if (generatedBytes(existingContent).some((bytes) => nextGeneratedBytes.has(bytes))) {
    return existingContent
  }

  const eol = detectLineEnding(nextContent)
  const normalizedNext = nextContent.endsWith('\n') ? nextContent : `${nextContent}${eol}`
  if (missingPlacements.every(({ before, after }) => before === undefined && after === undefined)) {
    return `${normalizedNext.trimEnd()}${eol}${eol}${missingPlacements.map(({ block }) => block).join(`${eol}${eol}`)}${eol}`
  }

  const visibleNormalizedNext = maskMarkdownFencedLines(normalizedNext)
  const insertions = new Map<string, {
    offset: number
    mode: 'after' | 'before'
    blocks: string[]
  }>()
  const unplaced: string[] = []
  for (const placement of missingPlacements) {
    let anchor = placement.before === undefined
      ? undefined
      : findAnchorLine(visibleNormalizedNext, placement.before)
    let mode: 'after' | 'before' = 'after'
    if (!anchor && placement.after !== undefined) {
      anchor = findAnchorLine(visibleNormalizedNext, placement.after)
      mode = 'before'
    }
    if (!anchor) {
      unplaced.push(placement.block)
      continue
    }
    const offset = mode === 'after' ? anchor.end : anchor.start
    const key = `${mode}:${offset}`
    const existing = insertions.get(key)
    if (existing) existing.blocks.push(placement.block)
    else insertions.set(key, { offset, mode, blocks: [placement.block] })
  }

  let result = normalizedNext
  const operations = [...insertions.values()].sort((left, right) => right.offset - left.offset)
  for (const operation of operations) {
    const blocks = operation.blocks.join(`${eol}${eol}`)
    result = operation.mode === 'after'
      ? `${result.slice(0, operation.offset)}${eol}${eol}${blocks}${result.slice(operation.offset)}`
      : `${result.slice(0, operation.offset)}${blocks}${eol}${eol}${result.slice(operation.offset)}`
  }
  if (unplaced.length > 0) {
    result = `${result.trimEnd()}${eol}${eol}${unplaced.join(`${eol}${eol}`)}${eol}`
  }
  return result
}
export function upsertManagedAgentsBlock(
  existingContent: string,
  managedContent: string,
): string {
  if (
    managedAgentsDelimiterError(existingContent) ||
    userPolicyDelimiterError(existingContent)
  ) return existingContent

  const normalizedManaged = (eol: string): string => {
    const normalized = normalizeLineEndings(managedContent, eol)
    return normalized.endsWith(eol) ? normalized : `${normalized}${eol}`
  }
  const visible = maskMarkdownFencedLines(existingContent)
  const startIndex = visible.indexOf(OMX_MANAGED_AGENTS_START_MARKER)
  const endIndex = visible.indexOf(OMX_MANAGED_AGENTS_END_MARKER)
  if (startIndex >= 0 && endIndex > startIndex) {
    const bodyStart = startIndex + OMX_MANAGED_AGENTS_START_MARKER.length
    const existingBody = existingContent.slice(bodyStart, endIndex)
    const eol = firstLineEnding(existingBody, detectLineEnding(existingContent))
    const body = preserveUserOmxPolicyBlocks(
      existingBody,
      normalizedManaged(eol),
    )
    if (body === existingBody) return existingContent
    return `${existingContent.slice(0, bodyStart)}${eol}${body.replace(/(?:\r?\n)+$/, '')}${eol}${existingContent.slice(endIndex)}`
  }

  if (isOmxGeneratedAgentsMd(existingContent)) {
    const eol = detectLineEnding(existingContent)
    return preserveUserOmxPolicyBlocks(existingContent, normalizedManaged(eol))
  }

  const eol = detectLineEnding(existingContent)
  const block = [
    OMX_MANAGED_AGENTS_START_MARKER,
    normalizedManaged(eol).trimEnd(),
    OMX_MANAGED_AGENTS_END_MARKER,
  ].join(eol) + eol

  return appendLineBlock(existingContent, block, eol)
}

export function externalPolicySourceMarkerError(source: string): string | undefined {
  const visible = maskMarkdownFencedLines(source)
  const marker = EXTERNAL_POLICY_RESERVED_MARKERS.find((candidate) =>
    visible.includes(candidate),
  )
  if (marker === undefined) return undefined
  return `External user policy source contains reserved OMX marker ${marker}. Remove or fence the marker, then run setup again.`
}

export function renderExternalPolicyProjection(
  source: string,
  eol = '\n',
): string {
  const normalizedSource = normalizeLineEndings(source, eol)
  const body = normalizedSource.endsWith(eol) ? normalizedSource : `${normalizedSource}${eol}`
  return [
    OMX_USER_POLICY_PROJECTION_START_MARKER,
    body.trimEnd(),
    OMX_USER_POLICY_PROJECTION_END_MARKER,
  ].join(eol) + eol
}

export function externalPolicyProjectionMatchesSource(
  content: string,
  source: string | undefined,
): boolean {
  if (source === undefined || externalPolicySourceMarkerError(source)) return false
  const classification = classifyAgentsFile(content)
  if (
    classification.ownership === 'malformed' ||
    classification.ownership === 'ambiguous' ||
    classification.externalPolicyRegions.length !== 1
  ) return false
  const region = classification.externalPolicyRegions[0]
  const eol = detectLineEnding(content)
  const rendered = renderExternalPolicyProjection(source, eol)
  const expected = rendered.endsWith(eol)
    ? rendered.slice(0, -eol.length)
    : rendered
  return content.slice(region.start, region.end) === expected
}

export function upsertExternalPolicyProjection(
  content: string,
  source: string,
): string {
  if (externalPolicyProjectionDelimiterError(content)) return content
  if (externalPolicySourceMarkerError(source)) return content
  const eol = detectLineEnding(content)
  const block = renderExternalPolicyProjection(source, eol)
  const visible = maskMarkdownFencedLines(content)
  const start = visible.indexOf(OMX_USER_POLICY_PROJECTION_START_MARKER)
  const end = visible.indexOf(OMX_USER_POLICY_PROJECTION_END_MARKER)
  if (
    start >= 0 && end > start &&
    start === visible.lastIndexOf(OMX_USER_POLICY_PROJECTION_START_MARKER) &&
    end === visible.lastIndexOf(OMX_USER_POLICY_PROJECTION_END_MARKER)
  ) {
    let replaceEnd = end + OMX_USER_POLICY_PROJECTION_END_MARKER.length
    if (content.startsWith('\r\n', replaceEnd)) replaceEnd += 2
    else if (content.startsWith('\n', replaceEnd)) replaceEnd += 1
    return content.slice(0, start) + block + content.slice(replaceEnd)
  }
  return appendLineBlock(content, block, eol)
}

export function removeExternalPolicyProjection(content: string): string {
  if (externalPolicyProjectionDelimiterError(content)) return content
  const visible = maskMarkdownFencedLines(content)
  const start = visible.indexOf(OMX_USER_POLICY_PROJECTION_START_MARKER)
  if (start === -1) return content
  const end = visible.indexOf(OMX_USER_POLICY_PROJECTION_END_MARKER, start)
  if (end === -1) return content
  let removeEnd = end + OMX_USER_POLICY_PROJECTION_END_MARKER.length
  if (content.startsWith('\r\n', removeEnd)) removeEnd += 2
  else if (content.startsWith('\n', removeEnd)) removeEnd += 1
  const after = content.slice(removeEnd)
  let before = content.slice(0, start)
  if (after.length === 0) {
    if (before.trim() === '') return ''
    const lineEnding = before.includes('\r\n') ? '\r\n' : '\n'
    before = before.replace(/(?:\r?\n)+$/, '') + lineEnding
  }
  return before + after
}

// Removing detached OMX-owned model tables before wrapping generated guidance
// prevents a merge from creating a second OMX:MODELS block inside OMX:AGENTS.
export function removeDetachedModelTableSections(content: string): string {
  const classification = classifyAgentsFile(content)
  if (
    classification.delimiterError ||
    classification.issues.length > 0 ||
    classification.modelsAmbiguous ||
    classification.modelRegions.length !== 1
  ) return content
  // A standalone generated file is replaced as a whole by the refresh merge;
  // removing its model table first would make unchanged generated bytes look
  // modified and relocate user policy blocks on the next write.
  if (classification.hasGeneratedMarker && classification.managedRegions.length === 0) {
    return content
  }
  const region = classification.modelRegions[0]
  const nested = classification.managedRegions.some(
    (managed) => region.start >= managed.start && region.end <= managed.end,
  )
  if (nested) return content
  const startsLine = region.start === 0 || content[region.start - 1] === '\n'
  const endsLine =
    region.end === content.length ||
    content[region.end] === '\n' ||
    (content[region.end] === '\r' && content[region.end + 1] === '\n')
  if (!startsLine || !endsLine) return content

  const before = content.slice(0, region.start)
  const after = content.slice(region.end)
  const eol = content.includes('\r\n') ? '\r\n' : '\n'
  const trimmedBefore = before.replace(/(?:\r?\n)+$/, '')
  const trimmedAfter = after.replace(/^(?:\r?\n)+/, '')
  if (trimmedBefore === '') {
    return trimmedAfter === '' ? '' : trimmedAfter
  }
  if (trimmedAfter === '') {
    return /(?:\r?\n)$/.test(content) ? `${trimmedBefore}${eol}` : trimmedBefore
  }
  const lineEndingCount = (value: string): number =>
    value.match(/\r\n|\n/g)?.length ?? 0
  const beforeLineEndings = lineEndingCount(/(?:\r?\n)+$/.exec(before)?.[0] ?? '')
  const afterLineEndings = lineEndingCount(/^(?:\r?\n)+/.exec(after)?.[0] ?? '')
  const separator = eol.repeat(
    Math.max(1, Math.min(2, Math.max(beforeLineEndings, afterLineEndings))),
  )
  return `${trimmedBefore}${separator}${trimmedAfter}`
}

export async function readExternalUserPolicySource(
  codexHomeDir: string,
): Promise<string | undefined> {
  const sourcePath = agentsUserPolicySourcePath(codexHomeDir)
  let info
  try {
    info = await lstat(sourcePath)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw new Error(
      `Cannot verify external user policy source. Ensure it is a readable regular file. Source: ${sourcePath}`,
    )
  }
  if (!info.isFile()) {
    throw new Error(
      `External user policy source must be a regular file (not a symlink or directory). Source: ${sourcePath}`,
    )
  }
  try {
    return await readFile(sourcePath, 'utf-8')
  } catch {
    throw new Error(
      `Cannot read external user policy source. Check permissions. Source: ${sourcePath}`,
    )
  }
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
