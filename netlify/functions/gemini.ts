/**
 * Netlify Function: Gemini API 서버 프록시 (/.netlify/functions/gemini)
 * - GEMINI_API_KEY 는 Netlify 서버 측 환경변수에서만 읽으며 프런트엔드/GitHub에 노출하지 않습니다.
 * - 호출자의 Firebase Auth ID 토큰과 역할(관리자 / 등록된 일반 회원)을 검증한 뒤에만 Gemini API를 호출합니다.
 */

import { webcrypto } from 'node:crypto'

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta'
const FIREBASE_JWK_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'
const GEMINI_TIMEOUT_MS = 25_000

const DEFAULT_ASSISTANT_MODEL = 'gemini-3.5-flash-lite'
const DEFAULT_IMAGE_MODEL = 'gemini-3.1-flash-lite-image'

type FirebaseJwk = webcrypto.JsonWebKey & { kid?: string }

interface JwkCache {
  keys: FirebaseJwk[]
  expiresAt: number
}

let jwkCache: JwkCache | null = null

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  })
}

async function fetchFirebaseJwks(forceRefresh = false): Promise<FirebaseJwk[]> {
  const now = Date.now()
  if (!forceRefresh && jwkCache && jwkCache.expiresAt > now) {
    return jwkCache.keys
  }

  const res = await fetch(FIREBASE_JWK_URL)
  if (!res.ok) {
    throw new Error(`Firebase 공개 키를 가져오지 못했습니다 (HTTP ${res.status}).`)
  }

  const data = (await res.json()) as { keys?: FirebaseJwk[] }
  const cacheControl = res.headers.get('cache-control') ?? ''
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i)
  const maxAgeMs = maxAgeMatch ? Number(maxAgeMatch[1]) * 1000 : 3_600_000

  const keys = data.keys ?? []
  jwkCache = { keys, expiresAt: now + maxAgeMs }
  return keys
}

interface VerifiedUser {
  uid: string
  email: string
}

async function verifyFirebaseIdToken(token: string, projectId: string): Promise<VerifiedUser> {
  const parts = token.split('.')
  if (parts.length !== 3) throw new Error('유효하지 않은 인증 토큰 형식입니다.')

  const [headerB64, payloadB64, signatureB64] = parts
  const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as {
    alg?: string
    kid?: string
  }
  const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
    aud?: string
    iss?: string
    sub?: string
    exp?: number
    iat?: number
    email?: string
    email_verified?: boolean
  }

  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('지원하지 않는 토큰 서명 형식입니다.')
  }

  const nowSec = Math.floor(Date.now() / 1000)
  if (payload.aud !== projectId || payload.iss !== `https://securetoken.google.com/${projectId}`) {
    throw new Error('프로젝트가 일치하지 않는 인증 토큰입니다.')
  }
  if (!payload.sub || typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new Error('만료되었거나 올바르지 않은 인증 토큰입니다. 다시 로그인해 주세요.')
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 60) {
    throw new Error('토큰 발급 시간이 올바르지 않습니다.')
  }
  if (!payload.email || payload.email_verified !== true) {
    throw new Error('이메일 인증이 완료된 Google 계정만 이용할 수 있습니다.')
  }

  let keys = await fetchFirebaseJwks(false)
  let jwk = keys.find((k) => k.kid === header.kid)
  if (!jwk) {
    keys = await fetchFirebaseJwks(true)
    jwk = keys.find((k) => k.kid === header.kid)
  }
  if (!jwk) {
    throw new Error('일치하는 Firebase 서명 공개 키를 찾지 못했습니다.')
  }

  const cryptoKey = await webcrypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify'],
  )

  const signingInput = new TextEncoder().encode(`${headerB64}.${payloadB64}`)
  const signature = Buffer.from(signatureB64, 'base64url')
  const valid = await webcrypto.subtle.verify('RSASSA-PKCS1-v1_5', cryptoKey, signature, signingInput)
  if (!valid) {
    throw new Error('인증 토큰 서명 검증에 실패했습니다.')
  }

  return {
    uid: payload.sub,
    email: payload.email.trim().toLowerCase(),
  }
}

async function resolveRole(emailLower: string, idToken: string, projectId: string): Promise<'admin' | 'member' | 'guest'> {
  const adminEmail = (process.env.ADMIN_EMAIL || process.env.VITE_ADMIN_EMAIL || '').trim().toLowerCase()
  if (adminEmail && emailLower === adminEmail) {
    return 'admin'
  }

  // Firestore 보안 규칙(members/{email} 본인 get 허용)을 활용해 등록된 일반 회원 여부 확인
  const docUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/members/${encodeURIComponent(emailLower)}`
  const res = await fetch(docUrl, {
    headers: { Authorization: `Bearer ${idToken}` },
  })
  return res.ok ? 'member' : 'guest'
}

async function readGeminiError(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: { message?: string } }
    if (body.error?.message) return body.error.message
  } catch {
    // JSON 본문이 없으면 상태 코드만 반환
  }
  return `HTTP ${res.status}`
}

function formatGeminiError(status: number, detail: string): string {
  if (status === 400 || status === 401 || status === 403) {
    return `Netlify 서버의 GEMINI_API_KEY가 올바르지 않거나 권한이 없습니다. (${detail})`
  }
  if (status === 404) {
    return `지정한 Gemini 모델을 찾지 못했습니다. (${detail})`
  }
  if (status === 429) {
    return `Gemini API 요청 한도(할당량)를 초과했습니다. 잠시 후 다시 시도해 주세요. (${detail})`
  }
  return `Gemini 서버 호출에 실패했습니다. (${detail})`
}

export default async function handler(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204 })
  }
  if (req.method !== 'POST') {
    return jsonResponse({ ok: false, error: 'POST 요청만 지원합니다.' }, 405)
  }

  const projectId = (process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || '').trim()
  if (!projectId) {
    return jsonResponse(
      { ok: false, error: 'Netlify 환경변수(FIREBASE_PROJECT_ID 또는 VITE_FIREBASE_PROJECT_ID)가 설정되지 않았습니다.' },
      500,
    )
  }

  const geminiApiKey = (process.env.GEMINI_API_KEY || '').trim()
  if (!geminiApiKey) {
    return jsonResponse(
      { ok: false, error: 'Netlify 서버 환경변수 GEMINI_API_KEY가 설정되어 있지 않습니다.' },
      503,
    )
  }

  const authHeader = req.headers.get('authorization') ?? ''
  const tokenMatch = authHeader.match(/^Bearer\s+(.+)$/i)
  if (!tokenMatch) {
    return jsonResponse({ ok: false, error: '인증 토큰이 필요합니다. 먼저 Google 계정으로 로그인해 주세요.' }, 401)
  }

  let verifiedUser: VerifiedUser
  let role: 'admin' | 'member' | 'guest'
  try {
    verifiedUser = await verifyFirebaseIdToken(tokenMatch[1], projectId)
    role = await resolveRole(verifiedUser.email, tokenMatch[1], projectId)
  } catch (err) {
    return jsonResponse(
      { ok: false, error: err instanceof Error ? err.message : '인증 확인 중 오류가 발생했습니다.' },
      401,
    )
  }

  if (role === 'guest') {
    return jsonResponse(
      { ok: false, error: '관리자 또는 등록된 일반 회원만 Gemini 기능을 이용할 수 있습니다.' },
      403,
    )
  }

  let body: { action?: string; prompt?: string }
  try {
    body = (await req.json()) as { action?: string; prompt?: string }
  } catch {
    return jsonResponse({ ok: false, error: '올바른 JSON 요청 본문이 아닙니다.' }, 400)
  }

  const assistantModel = (process.env.GEMINI_ASSISTANT_MODEL || DEFAULT_ASSISTANT_MODEL).trim()
  const imageModel = (process.env.GEMINI_IMAGE_MODEL || DEFAULT_IMAGE_MODEL).trim()

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS)

  try {
    if (body.action === 'test') {
      if (role !== 'admin') {
        return jsonResponse({ ok: false, error: '서버 연결 테스트는 관리자만 실행할 수 있습니다.' }, 403)
      }

      const assistantRes = await fetch(
        `${GEMINI_API_BASE}/models/${encodeURIComponent(assistantModel)}:generateContent`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': geminiApiKey,
          },
          body: JSON.stringify({
            contents: [{ parts: [{ text: '서버 연결 확인용 요청입니다. OK라고만 답해 주세요.' }] }],
            generationConfig: { maxOutputTokens: 16 },
          }),
          signal: controller.signal,
        },
      )

      if (!assistantRes.ok) {
        const detail = await readGeminiError(assistantRes)
        return jsonResponse({ ok: false, error: formatGeminiError(assistantRes.status, detail) }, assistantRes.status)
      }

      const imageRes = await fetch(
        `${GEMINI_API_BASE}/models/${encodeURIComponent(imageModel)}`,
        {
          method: 'GET',
          headers: { 'x-goog-api-key': geminiApiKey },
          signal: controller.signal,
        },
      )

      if (!imageRes.ok) {
        const detail = await readGeminiError(imageRes)
        return jsonResponse(
          {
            ok: false,
            error: `조교 모델(${assistantModel})은 연결되었으나 이미지 모델(${imageModel})을 확인하지 못했습니다. (${detail})`,
          },
          imageRes.status,
        )
      }

      return jsonResponse({
        ok: true,
        message: `서버 연결 성공! Netlify 환경변수 GEMINI_API_KEY로 조교 모델(${assistantModel})과 이미지 모델(${imageModel})을 확인했습니다.`,
        models: { assistant: assistantModel, image: imageModel },
      })
    }

    if (body.action === 'advise') {
      const prompt = (body.prompt ?? '').trim()
      if (!prompt) {
        return jsonResponse({ ok: false, error: '조언을 요청할 내용을 입력해 주세요.' }, 400)
      }
      if (prompt.length > 8000) {
        return jsonResponse({ ok: false, error: '입력 길이는 8,000자 이하로 작성해 주세요.' }, 400)
      }

      const geminiRes = await fetch(
        `${GEMINI_API_BASE}/models/${encodeURIComponent(assistantModel)}:generateContent`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': geminiApiKey,
          },
          body: JSON.stringify({
            systemInstruction: {
              parts: [
                {
                  text: '당신은 심리학 연구실의 유능한 연구 조교입니다. 교수와 연구원이 묻는 연구 아이디어, 논문 구성, 실험 설계, 안내문 초안 등에 대해 한국어로 명확하고 구조화된 실용적인 조언을 제공합니다.',
                },
              ],
            },
            contents: [{ parts: [{ text: prompt }] }],
          }),
          signal: controller.signal,
        },
      )

      if (!geminiRes.ok) {
        const detail = await readGeminiError(geminiRes)
        return jsonResponse({ ok: false, error: formatGeminiError(geminiRes.status, detail) }, geminiRes.status)
      }

      const data = (await geminiRes.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>
      }
      const advice = (data.candidates?.[0]?.content?.parts ?? [])
        .map((p) => p.text ?? '')
        .join('')
        .trim()

      if (!advice) {
        return jsonResponse({ ok: false, error: 'Gemini로부터 비어 있는 응답을 받았습니다. 다시 시도해 주세요.' }, 502)
      }

      return jsonResponse({ ok: true, advice, model: assistantModel })
    }

    return jsonResponse({ ok: false, error: '지원하지 않는 요청(action)입니다.' }, 400)
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return jsonResponse({ ok: false, error: 'Gemini API 응답 시간이 초과되었습니다.' }, 504)
    }
    return jsonResponse(
      { ok: false, error: `서버 처리 중 오류가 발생했습니다: ${err instanceof Error ? err.message : String(err)}` },
      500,
    )
  } finally {
    clearTimeout(timer)
  }
}
