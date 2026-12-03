import { useState } from 'react'
import { GEMINI_FUNCTION_PATH, GEMINI_MODELS, testGeminiServerConnection } from '../../lib/gemini'
import { removeLegacyLocalApiKey, scanLocalStorageData } from '../../lib/localMigration'

type StatusState = {
  tone: 'success' | 'error' | 'info'
  text: string
} | null

const statusToneClass = {
  success: 'text-emerald-700',
  error: 'text-red-700',
  info: 'text-slate-600',
} as const

/**
 * 관리자 페이지 상단 'Gemini API 설정' 영역
 * - API 키는 Netlify 서버 환경변수(GEMINI_API_KEY)에만 보관되며,
 *   Netlify Functions(/.netlify/functions/gemini)를 통해서만 호출합니다.
 */
export default function GeminiSettings() {
  const [testing, setTesting] = useState(false)
  const [status, setStatus] = useState<StatusState>(null)
  const [models, setModels] = useState<{ assistant: string; image: string }>({
    assistant: GEMINI_MODELS.assistant,
    image: GEMINI_MODELS.image,
  })
  const [hasLegacyKey, setHasLegacyKey] = useState(() => scanLocalStorageData().hasLegacyApiKey)

  const handleTest = async () => {
    setTesting(true)
    setStatus({ tone: 'info', text: 'Netlify Functions 서버를 통해 Gemini API 연결을 확인하고 있습니다…' })
    const result = await testGeminiServerConnection()
    setTesting(false)
    if (result.models) {
      setModels(result.models)
    }
    setStatus({ tone: result.ok ? 'success' : 'error', text: result.message })
  }

  const handleRemoveLegacyKey = () => {
    try {
      removeLegacyLocalApiKey()
      setHasLegacyKey(false)
      setStatus({ tone: 'info', text: '예전 브라우저 저장소에 남아 있던 Gemini API 키를 삭제했습니다.' })
    } catch (err) {
      setStatus({ tone: 'error', text: err instanceof Error ? err.message : String(err) })
    }
  }

  return (
    <section
      aria-labelledby="gemini-settings-heading"
      className="mb-6 rounded-2xl bg-white p-5 shadow-md ring-1 ring-slate-200 sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="gemini-settings-heading" className="text-lg font-extrabold text-slate-900">
          Gemini API 설정 (서버 보호 모드)
        </h2>
        <span className="rounded-full bg-brand-50 px-3 py-1 text-xs font-bold text-brand-700 ring-1 ring-brand-200">
          Netlify Functions · 서버 환경변수 사용
        </span>
      </div>

      <p className="mt-2 text-sm leading-relaxed text-slate-600">
        Gemini API 키(<code className="rounded bg-slate-100 px-1">GEMINI_API_KEY</code>)는 Netlify 서버 환경변수에만
        저장되며, GitHub 저장소나 브라우저(프런트엔드) 코드에는 노출되지 않습니다. 모든 호출은{' '}
        <code className="rounded bg-slate-100 px-1">{GEMINI_FUNCTION_PATH}</code>를 거쳐 처리됩니다.
      </p>

      <div className="mt-3 flex flex-wrap gap-2 text-xs text-slate-700">
        <span className="rounded-lg bg-brand-50 px-2.5 py-1 font-medium ring-1 ring-brand-100">
          조교 모델: <code className="font-semibold text-brand-900">{models.assistant}</code>
        </span>
        <span className="rounded-lg bg-accent-50 px-2.5 py-1 font-medium ring-1 ring-accent-100">
          이미지 모델: <code className="font-semibold text-accent-700">{models.image}</code>
        </span>
      </div>

      {hasLegacyKey && (
        <div
          role="alert"
          className="mt-4 flex flex-col gap-3 rounded-xl bg-amber-50 p-3.5 text-sm text-amber-950 ring-1 ring-amber-200 sm:flex-row sm:items-center sm:justify-between"
        >
          <p>
            예전 방식(브라우저 저장소)에 API 키가 아직 남아 있습니다. Netlify 환경변수에 키를 등록하셨다면 보안상
            브라우저에 남은 키를 삭제하세요.
          </p>
          <button
            type="button"
            onClick={handleRemoveLegacyKey}
            className="shrink-0 self-start rounded-full bg-white px-4 py-1.5 text-xs font-bold text-amber-900 ring-1 ring-amber-300 hover:bg-amber-100 sm:self-auto"
          >
            브라우저 기존 키 삭제
          </button>
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={handleTest}
          disabled={testing}
          className="bg-hero rounded-full px-5 py-2 text-sm font-bold text-white shadow-md shadow-accent-600/30 disabled:opacity-60"
        >
          {testing ? '연결 테스트 중…' : '서버 연결 테스트'}
        </button>
        <p
          aria-live="polite"
          role={status?.tone === 'error' ? 'alert' : undefined}
          className={`text-sm font-medium ${status ? statusToneClass[status.tone] : 'text-slate-600'}`}
        >
          {status?.text ?? ''}
        </p>
      </div>
    </section>
  )
}
