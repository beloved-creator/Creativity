/**
 * Gemini API 프런트엔드 클라이언트
 * - API 키는 프런트엔드 코드·브라우저·Firestore에 저장하지 않으며,
 *   Netlify Functions(/.netlify/functions/gemini)를 통해서만 서버 측에서 호출합니다.
 */
import { getCurrentIdToken } from './auth'

export const GEMINI_FUNCTION_PATH = '/.netlify/functions/gemini'

/** 서버 측에서 사용하는 기본 모델명 (표시용) */
export const GEMINI_MODELS = {
  assistant: 'gemini-3.5-flash-lite',
  image: 'gemini-3.1-flash-lite-image',
} as const

export interface GeminiTestResult {
  ok: boolean
  message: string
  models?: { assistant: string; image: string }
}

export interface GeminiAdviceResult {
  advice: string
  model: string
}

async function callGeminiFunction<T extends Record<string, unknown>>(payload: Record<string, unknown>): Promise<T> {
  const token = await getCurrentIdToken()
  let res: Response
  try {
    res = await fetch(GEMINI_FUNCTION_PATH, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    })
  } catch (err) {
    throw new Error(`네트워크 오류로 서버에 연결하지 못했습니다: ${err instanceof Error ? err.message : String(err)}`)
  }

  const contentType = res.headers.get('content-type') ?? ''
  if (!contentType.includes('application/json')) {
    if (res.status === 404) {
      throw new Error('Netlify Functions 경로를 찾을 수 없습니다. Netlify 배포 사이트 또는 `netlify dev` 환경에서 실행해 주세요.')
    }
    throw new Error(`서버 응답 형식이 올바르지 않습니다 (HTTP ${res.status}).`)
  }

  const data = (await res.json()) as T & { error?: string }
  if (!res.ok) {
    throw new Error(data.error || `요청에 실패했습니다 (HTTP ${res.status}).`)
  }
  return data
}

/** 관리자용: Netlify 서버 환경변수 GEMINI_API_KEY 연결 및 모델 확인 */
export async function testGeminiServerConnection(): Promise<GeminiTestResult> {
  try {
    const data = await callGeminiFunction<{ ok: boolean; message: string; models?: { assistant: string; image: string } }>({
      action: 'test',
    })
    return {
      ok: Boolean(data.ok),
      message: data.message,
      models: data.models,
    }
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : String(err),
    }
  }
}

/** 관리자·일반 회원용: Netlify Functions를 통해 조교 모델 조언 생성 */
export async function requestAssistantAdvice(prompt: string): Promise<GeminiAdviceResult> {
  const trimmed = prompt.trim()
  if (!trimmed) {
    throw new Error('조언을 요청할 내용을 입력해 주세요.')
  }
  const data = await callGeminiFunction<{ ok: boolean; advice: string; model: string }>({
    action: 'advise',
    prompt: trimmed,
  })
  return {
    advice: data.advice,
    model: data.model,
  }
}
