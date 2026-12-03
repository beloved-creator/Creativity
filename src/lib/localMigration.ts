/**
 * 기존 브라우저 로컬 저장소(localStorage) 데이터 점검 및 Firestore 이전 도우미
 * - 이전에 브라우저에 저장된 Gemini API 키가 남아 있으면 삭제를 안내합니다(Firestore에 저장하지 않음).
 * - 브라우저 localStorage 에 남아 있는 로컬 조언/메모 데이터를 감지해 Firestore(assistantOutputs)로 이전합니다.
 */
import type { AssistantOutput } from '../types'
import { GEMINI_MODELS } from './gemini'

export const LEGACY_GEMINI_API_KEY_STORAGE = 'creativity.admin.geminiApiKey'

export interface LocalAdviceCandidate {
  storageKey: string
  title: string
  prompt: string
  advice: string
  model: string
  createdAt: string
}

export interface LocalScanResult {
  hasLegacyApiKey: boolean
  adviceItems: LocalAdviceCandidate[]
  matchedStorageKeys: string[]
}

function asNonEmptyString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function normalizeCandidate(raw: unknown, storageKey: string): LocalAdviceCandidate | null {
  if (!raw || typeof raw !== 'object') return null
  const record = raw as Record<string, unknown>
  const advice =
    asNonEmptyString(record.advice) ||
    asNonEmptyString(record.output) ||
    asNonEmptyString(record.response) ||
    asNonEmptyString(record.content)
  if (!advice) return null

  const prompt =
    asNonEmptyString(record.prompt) ||
    asNonEmptyString(record.question) ||
    asNonEmptyString(record.input) ||
    '(로컬 데이터에서 이전됨)'
  const title =
    asNonEmptyString(record.title) ||
    (prompt.length > 40 ? `${prompt.slice(0, 40)}…` : prompt)
  const model = asNonEmptyString(record.model) || GEMINI_MODELS.assistant
  const createdAt = asNonEmptyString(record.createdAt) || asNonEmptyString(record.date) || new Date().toISOString()

  return { storageKey, title, prompt, advice, model, createdAt }
}

/** JSON 텍스트(단일 객체 또는 배열)를 이전 가능한 조언 항목 목록으로 변환합니다. */
export function parseAdviceJsonText(jsonText: string, sourceLabel = 'manual-json'): LocalAdviceCandidate[] {
  const parsed: unknown = JSON.parse(jsonText)
  const list = Array.isArray(parsed) ? parsed : [parsed]
  const out: LocalAdviceCandidate[] = []
  for (const item of list) {
    const normalized = normalizeCandidate(item, sourceLabel)
    if (normalized) out.push(normalized)
  }
  return out
}

function shouldInspectKey(key: string): boolean {
  if (!key || key === LEGACY_GEMINI_API_KEY_STORAGE) return false
  if (key.startsWith('firebase:')) return false
  return /(assistant|advice|output|gemini|creativity)/i.test(key)
}

/** 현재 브라우저의 localStorage 에서 이전 대상 데이터를 점검합니다. */
export function scanLocalStorageData(): LocalScanResult {
  const adviceItems: LocalAdviceCandidate[] = []
  const matchedStorageKeys: string[] = []
  let hasLegacyApiKey = false

  try {
    hasLegacyApiKey = Boolean((window.localStorage.getItem(LEGACY_GEMINI_API_KEY_STORAGE) ?? '').trim())

    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i)
      if (!key || !shouldInspectKey(key)) continue
      const rawValue = window.localStorage.getItem(key)
      if (!rawValue) continue
      try {
        const parsed = parseAdviceJsonText(rawValue, key)
        if (parsed.length > 0) {
          adviceItems.push(...parsed)
          matchedStorageKeys.push(key)
        }
      } catch {
        // JSON 배열/객체가 아닌 값은 무시
      }
    }
  } catch {
    // localStorage 접근 불가 시 빈 결과 반환
  }

  return { hasLegacyApiKey, adviceItems, matchedStorageKeys }
}

/** 브라우저 localStorage 에 남아 있던 기존 Gemini API 키를 삭제합니다. */
export function removeLegacyLocalApiKey(): void {
  try {
    window.localStorage.removeItem(LEGACY_GEMINI_API_KEY_STORAGE)
  } catch {
    throw new Error('브라우저 저장소에서 기존 API 키를 삭제하지 못했습니다.')
  }
}

/** 이전이 끝난 localStorage 키를 정리합니다. */
export function clearMigratedStorageKeys(keys: string[]): void {
  try {
    for (const key of keys) {
      if (key && key !== 'manual-json' && key !== 'manual-entry') {
        window.localStorage.removeItem(key)
      }
    }
  } catch {
    // 정리 실패는 치명적이지 않으므로 무시
  }
}

/** 로컬 후보 항목을 Firestore assistantOutputs 저장 형식으로 변환합니다. */
export function toMigratedOutputs(
  candidates: LocalAdviceCandidate[],
  owner: { uid: string; email: string; name?: string },
): Array<Omit<AssistantOutput, 'id'>> {
  const now = new Date().toISOString()
  return candidates.map((c) => ({
    title: c.title,
    prompt: c.prompt,
    advice: c.advice,
    model: c.model,
    ownerUid: owner.uid,
    ownerEmail: owner.email.trim().toLowerCase(),
    ...(owner.name ? { ownerName: owner.name } : {}),
    source: 'migrated',
    createdAt: c.createdAt,
    updatedAt: now,
  }))
}
