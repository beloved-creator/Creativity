/**
 * Gemini API 브라우저 전용 설정 및 연결 테스트 도우미
 * - API 키는 이 브라우저의 localStorage 에만 저장됩니다.
 * - 소스 코드, 환경 변수, Firestore에는 절대 저장하지 않습니다.
 */

const GEMINI_STORAGE_KEY = 'creativity.admin.geminiApiKey'
const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta'
const TEST_TIMEOUT_MS = 15_000

/** 관리자 화면에서 사용하는 기본 Gemini 모델 */
export const GEMINI_MODELS = {
  assistant: 'gemini-3.5-flash-lite',
  image: 'gemini-3.1-flash-lite-image',
} as const

export interface GeminiTestResult {
  ok: boolean
  message: string
}

/** 브라우저(localStorage)에 저장된 Gemini API 키를 읽어옵니다. */
export function getGeminiApiKey(): string {
  try {
    return (window.localStorage.getItem(GEMINI_STORAGE_KEY) ?? '').trim()
  } catch {
    return ''
  }
}

/** Gemini API 키를 브라우저(localStorage)에만 저장합니다. */
export function saveGeminiApiKey(apiKey: string): string {
  const trimmed = apiKey.trim()
  if (!trimmed) {
    throw new Error('API 키를 입력해 주세요.')
  }
  try {
    window.localStorage.setItem(GEMINI_STORAGE_KEY, trimmed)
  } catch {
    throw new Error('브라우저 저장소(localStorage)에 접근할 수 없습니다. 개인정보 보호 모드나 브라우저 설정을 확인해 주세요.')
  }
  return trimmed
}

/** 브라우저(localStorage)에서 Gemini API 키를 삭제합니다. */
export function clearGeminiApiKey(): void {
  try {
    window.localStorage.removeItem(GEMINI_STORAGE_KEY)
  } catch {
    throw new Error('브라우저 저장소에서 키를 삭제하지 못했습니다.')
  }
}

async function readApiError(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: { message?: string } }
    if (body.error?.message) return body.error.message
  } catch {
    // JSON 본문이 없는 응답은 상태 코드로 안내
  }
  return `HTTP ${res.status}`
}

function formatConnectionError(status: number, detail: string): string {
  if (status === 400 || status === 401 || status === 403) {
    return `API 키가 올바르지 않거나 권한이 없습니다. (${detail})`
  }
  if (status === 404) {
    return `지정한 모델을 찾지 못했습니다. (${detail})`
  }
  if (status === 429) {
    return `요청 한도(할당량)를 초과했습니다. 잠시 후 다시 시도해 주세요. (${detail})`
  }
  return `연결에 실패했습니다. (${detail})`
}

/**
 * 입력된 Gemini API 키로 조교 모델 응답과 이미지 모델 존재 여부를 확인합니다.
 */
export async function testGeminiConnection(apiKey: string): Promise<GeminiTestResult> {
  const trimmed = apiKey.trim()
  if (!trimmed) {
    return { ok: false, message: '먼저 Gemini API 키를 입력해 주세요.' }
  }

  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), TEST_TIMEOUT_MS)

  try {
    // 1) 조교 모델 실제 응답 확인
    const assistantRes = await fetch(
      `${GEMINI_API_BASE}/models/${encodeURIComponent(GEMINI_MODELS.assistant)}:generateContent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': trimmed,
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text: '연결 확인용 요청입니다. OK라고만 답해 주세요.' }] }],
          generationConfig: { maxOutputTokens: 16 },
        }),
        signal: controller.signal,
      },
    )

    if (!assistantRes.ok) {
      const detail = await readApiError(assistantRes)
      return { ok: false, message: formatConnectionError(assistantRes.status, detail) }
    }

    // 2) 이미지 모델 사용 가능 여부(메타데이터) 확인 — 생성 비용 없이 모델명만 검증
    const imageRes = await fetch(
      `${GEMINI_API_BASE}/models/${encodeURIComponent(GEMINI_MODELS.image)}`,
      {
        method: 'GET',
        headers: {
          'x-goog-api-key': trimmed,
        },
        signal: controller.signal,
      },
    )

    if (!imageRes.ok) {
      const detail = await readApiError(imageRes)
      return {
        ok: false,
        message: `조교 모델(${GEMINI_MODELS.assistant})은 연결되었으나 이미지 모델(${GEMINI_MODELS.image})을 확인하지 못했습니다. (${detail})`,
      }
    }

    return {
      ok: true,
      message: `연결 성공! 조교 모델(${GEMINI_MODELS.assistant})과 이미지 모델(${GEMINI_MODELS.image})을 모두 확인했습니다.`,
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { ok: false, message: '응답 시간이 초과되었습니다(15초). 네트워크 상태를 확인해 주세요.' }
    }
    return {
      ok: false,
      message: `네트워크 오류로 연결하지 못했습니다: ${err instanceof Error ? err.message : String(err)}`,
    }
  } finally {
    window.clearTimeout(timer)
  }
}
