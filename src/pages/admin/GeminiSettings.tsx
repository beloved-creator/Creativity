import { useId, useState, type FormEvent } from 'react'
import {
  clearGeminiApiKey,
  GEMINI_MODELS,
  getGeminiApiKey,
  saveGeminiApiKey,
  testGeminiConnection,
} from '../../lib/gemini'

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
 * - API 키는 이 브라우저의 localStorage 에만 저장됩니다.
 */
export default function GeminiSettings() {
  const inputId = useId()
  const helpId = useId()
  const [savedKey, setSavedKey] = useState(() => getGeminiApiKey())
  const [apiKey, setApiKey] = useState(() => getGeminiApiKey())
  const [showKey, setShowKey] = useState(false)
  const [testing, setTesting] = useState(false)
  const [status, setStatus] = useState<StatusState>(null)

  const hasSavedKey = savedKey.length > 0

  const handleSave = (e: FormEvent) => {
    e.preventDefault()
    try {
      const next = saveGeminiApiKey(apiKey)
      setSavedKey(next)
      setApiKey(next)
      setStatus({ tone: 'success', text: 'API 키를 이 브라우저에만 저장했습니다.' })
    } catch (err) {
      setStatus({ tone: 'error', text: err instanceof Error ? err.message : String(err) })
    }
  }

  const handleTest = async () => {
    const target = apiKey.trim() || savedKey
    if (!target) {
      setStatus({ tone: 'error', text: '먼저 Gemini API 키를 입력해 주세요.' })
      return
    }
    setTesting(true)
    setStatus({ tone: 'info', text: 'Gemini API 연결을 확인하고 있습니다…' })
    const result = await testGeminiConnection(target)
    setTesting(false)
    if (result.ok && target !== savedKey) {
      setStatus({
        tone: 'success',
        text: `${result.message} (브라우저에 남기려면 [저장]을 눌러 주세요.)`,
      })
      return
    }
    setStatus({ tone: result.ok ? 'success' : 'error', text: result.message })
  }

  const handleDelete = () => {
    try {
      clearGeminiApiKey()
      setSavedKey('')
      setApiKey('')
      setShowKey(false)
      setStatus({ tone: 'info', text: '브라우저에 저장된 API 키를 삭제했습니다.' })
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
          Gemini API 설정
        </h2>
        <span
          className={`rounded-full px-3 py-1 text-xs font-bold ${
            hasSavedKey ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200' : 'bg-slate-100 text-slate-600'
          }`}
        >
          {hasSavedKey ? '브라우저에 저장됨' : '저장된 키 없음'}
        </span>
      </div>

      <p id={helpId} className="mt-2 text-sm leading-relaxed text-slate-600">
        입력한 API 키는 현재 사용 중인 브라우저에만 저장되며, 사이트 코드나 Firestore에는 저장되지 않습니다.
      </p>

      <div className="mt-3 flex flex-wrap gap-2 text-xs text-slate-700">
        <span className="rounded-lg bg-brand-50 px-2.5 py-1 font-medium ring-1 ring-brand-100">
          조교 모델: <code className="font-semibold text-brand-900">{GEMINI_MODELS.assistant}</code>
        </span>
        <span className="rounded-lg bg-accent-50 px-2.5 py-1 font-medium ring-1 ring-accent-100">
          이미지 모델: <code className="font-semibold text-accent-700">{GEMINI_MODELS.image}</code>
        </span>
      </div>

      <form onSubmit={handleSave} noValidate className="mt-4 space-y-3">
        <div>
          <label htmlFor={inputId} className="mb-1 block text-sm font-semibold text-slate-800">
            Gemini API 키
          </label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              id={inputId}
              type={showKey ? 'text' : 'password'}
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              aria-describedby={helpId}
              placeholder="AIza..."
              autoComplete="off"
              spellCheck={false}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-base focus:border-accent-600"
            />
            <button
              type="button"
              onClick={() => setShowKey((prev) => !prev)}
              aria-pressed={showKey}
              className="shrink-0 rounded-xl bg-slate-100 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-200"
            >
              {showKey ? '숨기기' : '보기'}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="submit"
            disabled={testing}
            className="bg-hero rounded-full px-5 py-2 text-sm font-bold text-white shadow-md shadow-accent-600/30 disabled:opacity-60"
          >
            저장
          </button>
          <button
            type="button"
            onClick={handleTest}
            disabled={testing}
            className="rounded-full bg-accent-50 px-5 py-2 text-sm font-bold text-accent-700 ring-1 ring-accent-200 hover:bg-accent-100 disabled:opacity-60"
          >
            {testing ? '연결 테스트 중…' : '연결 테스트'}
          </button>
          <button
            type="button"
            onClick={handleDelete}
            disabled={testing || (!hasSavedKey && !apiKey.trim())}
            className="rounded-full bg-white px-5 py-2 text-sm font-bold text-red-700 ring-1 ring-red-200 hover:bg-red-50 disabled:opacity-50"
          >
            키 삭제
          </button>
        </div>
      </form>

      <p
        aria-live="polite"
        role={status?.tone === 'error' ? 'alert' : undefined}
        className={`mt-3 min-h-5 text-sm font-medium ${status ? statusToneClass[status.tone] : 'text-slate-600'}`}
      >
        {status?.text ?? ''}
      </p>
    </section>
  )
}
