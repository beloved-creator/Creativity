import { useCallback, useId, useState, type FormEvent } from 'react'
import AsyncBoundary from '../../components/AsyncBoundary'
import { useAsyncData } from '../../hooks/useAsyncData'
import type { User } from '../../lib/auth'
import { GEMINI_MODELS, requestAssistantAdvice } from '../../lib/gemini'
import {
  clearMigratedStorageKeys,
  parseAdviceJsonText,
  removeLegacyLocalApiKey,
  scanLocalStorageData,
  toMigratedOutputs,
} from '../../lib/localMigration'
import {
  deleteAssistantOutput,
  getAssistantOutputs,
  migrateAssistantOutputs,
  saveAssistantOutput,
} from '../../services/dataService'
import type { AssistantOutput } from '../../types'
import { copyToClipboard } from '../../utils/clipboard'
import { formatDate } from '../../utils/format'

interface Props {
  user: User
  isAdmin: boolean
}

function formatDateTime(iso: string): string {
  const datePart = iso.slice(0, 10)
  const timePart = iso.length >= 16 ? iso.slice(11, 16) : ''
  const formatted = /^\d{4}-\d{2}-\d{2}$/.test(datePart) ? formatDate(datePart) : iso
  return timePart ? `${formatted} ${timePart}` : formatted
}

export default function AssistantTab({ user, isAdmin }: Props) {
  const titleId = useId()
  const promptId = useId()
  const manualJsonId = useId()
  const manualTitleId = useId()
  const manualPromptId = useId()
  const manualAdviceId = useId()

  const loadOutputs = useCallback(
    () => getAssistantOutputs({ isAdmin, uid: user.uid }),
    [isAdmin, user.uid],
  )
  const state = useAsyncData(loadOutputs)

  const [title, setTitle] = useState('')
  const [prompt, setPrompt] = useState('')
  const [generating, setGenerating] = useState(false)
  const [filter, setFilter] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [copiedId, setCopiedId] = useState<string | null>(null)

  // 기존 로컬 저장 데이터 점검 및 이전 상태
  const [localScan, setLocalScan] = useState(() => scanLocalStorageData())
  const [migrating, setMigrating] = useState(false)
  const [showManualImport, setShowManualImport] = useState(false)
  const [manualMode, setManualMode] = useState<'single' | 'json'>('single')
  const [manualTitle, setManualTitle] = useState('')
  const [manualPrompt, setManualPrompt] = useState('')
  const [manualAdvice, setManualAdvice] = useState('')
  const [manualJson, setManualJson] = useState('')

  const ownerInfo = {
    uid: user.uid,
    email: (user.email ?? '').toLowerCase(),
    name: user.displayName ?? undefined,
  }

  const handleGenerate = async (e: FormEvent) => {
    e.preventDefault()
    const cleanPrompt = prompt.trim()
    if (!cleanPrompt) {
      setError('조교에게 물어볼 내용을 입력해 주세요.')
      return
    }

    setGenerating(true)
    setError('')
    setMessage('')
    try {
      const result = await requestAssistantAdvice(cleanPrompt)
      const now = new Date().toISOString()
      const cleanTitle = title.trim() || (cleanPrompt.length > 40 ? `${cleanPrompt.slice(0, 40)}…` : cleanPrompt)
      await saveAssistantOutput({
        title: cleanTitle,
        prompt: cleanPrompt,
        advice: result.advice,
        model: result.model,
        ownerUid: ownerInfo.uid,
        ownerEmail: ownerInfo.email,
        ...(ownerInfo.name ? { ownerName: ownerInfo.name } : {}),
        source: 'server',
        createdAt: now,
        updatedAt: now,
      })
      setTitle('')
      setPrompt('')
      setMessage('조교 조언을 생성해 Firestore에 저장했습니다. 다른 기기에서도 로그인하면 바로 확인할 수 있습니다.')
      state.retry()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setGenerating(false)
    }
  }

  const handleDelete = async (item: AssistantOutput) => {
    if (!window.confirm(`"${item.title}" 조언 기록을 삭제할까요? 되돌릴 수 없습니다.`)) return
    setError('')
    setMessage('')
    try {
      await deleteAssistantOutput(item.id)
      setMessage(`삭제했습니다: ${item.title}`)
      state.retry()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const handleCopy = async (item: AssistantOutput) => {
    const ok = await copyToClipboard(item.advice)
    if (ok) {
      setCopiedId(item.id)
      window.setTimeout(() => setCopiedId((prev) => (prev === item.id ? null : prev)), 2000)
    }
  }

  const handleMigrateDetected = async () => {
    if (localScan.adviceItems.length === 0) return
    setMigrating(true)
    setError('')
    setMessage('')
    try {
      const payload = toMigratedOutputs(localScan.adviceItems, ownerInfo)
      const count = await migrateAssistantOutputs(payload)
      clearMigratedStorageKeys(localScan.matchedStorageKeys)
      setLocalScan(scanLocalStorageData())
      setMessage(`브라우저 로컬 데이터 ${count}건을 Firestore로 이전했습니다.`)
      state.retry()
    } catch (err) {
      setError(`로컬 데이터 이전에 실패했습니다: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setMigrating(false)
    }
  }

  const handleCleanLegacyKey = () => {
    try {
      removeLegacyLocalApiKey()
      setLocalScan(scanLocalStorageData())
      setMessage('브라우저에 남아 있던 예전 API 키를 삭제했습니다.')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const handleManualMigrate = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    setMessage('')
    setMigrating(true)
    try {
      if (manualMode === 'json') {
        const parsed = parseAdviceJsonText(manualJson, 'manual-json')
        if (parsed.length === 0) {
          throw new Error('이전할 조언 항목을 찾지 못했습니다. advice 또는 content 필드가 있는지 확인해 주세요.')
        }
        const count = await migrateAssistantOutputs(toMigratedOutputs(parsed, ownerInfo))
        setManualJson('')
        setMessage(`JSON 백업에서 ${count}건의 조언 기록을 Firestore로 이전했습니다.`)
      } else {
        const cleanAdvice = manualAdvice.trim()
        const cleanPrompt = manualPrompt.trim() || '(이전된 로컬 조언)'
        if (!cleanAdvice) {
          throw new Error('이전할 조언 결과(Output) 내용을 입력해 주세요.')
        }
        const now = new Date().toISOString()
        const cleanTitle = manualTitle.trim() || (cleanPrompt.length > 40 ? `${cleanPrompt.slice(0, 40)}…` : cleanPrompt)
        await saveAssistantOutput({
          title: cleanTitle,
          prompt: cleanPrompt,
          advice: cleanAdvice,
          model: GEMINI_MODELS.assistant,
          ownerUid: ownerInfo.uid,
          ownerEmail: ownerInfo.email,
          ...(ownerInfo.name ? { ownerName: ownerInfo.name } : {}),
          source: 'migrated',
          createdAt: now,
          updatedAt: now,
        })
        setManualTitle('')
        setManualPrompt('')
        setManualAdvice('')
        setMessage('기존 로컬 조언을 Firestore에 저장했습니다.')
      }
      setShowManualImport(false)
      state.retry()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setMigrating(false)
    }
  }

  return (
    <div className="space-y-6">
      {/* 조교 조언 요청 폼 */}
      <section aria-labelledby="assistant-ask-heading" className="rounded-2xl bg-white p-5 shadow-md ring-1 ring-slate-200 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="assistant-ask-heading" className="text-xl font-extrabold text-slate-900">
            조교 조언 받기
          </h2>
          <span className="rounded-full bg-accent-50 px-3 py-1 text-xs font-bold text-accent-700 ring-1 ring-accent-200">
            모델: {GEMINI_MODELS.assistant} · 자동 Firestore 저장
          </span>
        </div>
        <p className="mt-2 text-sm text-slate-600">
          질문이나 초안을 입력하면 Netlify 서버에서 Gemini를 호출해 조언을 받고, 결과(Output)를 자동으로 Firestore에
          저장합니다. 다른 컴퓨터나 브라우저에서도 로그인하면 저장된 기록을 그대로 볼 수 있습니다.
        </p>

        <form onSubmit={handleGenerate} noValidate className="mt-4 space-y-4">
          <div>
            <label htmlFor={titleId} className="mb-1 block text-sm font-semibold text-slate-800">
              제목 (선택 — 비워 두면 질문 앞부분으로 자동 지정)
            </label>
            <input
              id={titleId}
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="예: 정서조절 실험 안내문 초안 검토"
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-base focus:border-accent-600"
            />
          </div>
          <div>
            <label htmlFor={promptId} className="mb-1 block text-sm font-semibold text-slate-800">
              조교에게 요청할 내용 <span className="text-red-600" aria-hidden="true">*</span>
            </label>
            <textarea
              id={promptId}
              rows={4}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="연구 아이디어, 논문 초록 피드백, 공지문 초안 등 조언을 받고 싶은 내용을 적어 주세요."
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-base focus:border-accent-600"
            />
          </div>
          <button
            type="submit"
            disabled={generating}
            className="bg-hero rounded-full px-6 py-2.5 font-bold text-white shadow-md shadow-accent-600/30 disabled:opacity-60"
          >
            {generating ? '조교 조언 생성 및 저장 중…' : '조교 조언 받기'}
          </button>
        </form>

        {(message || error) && (
          <p
            aria-live="polite"
            role={error ? 'alert' : undefined}
            className={`mt-4 text-sm font-medium ${error ? 'text-red-700' : 'text-emerald-700'}`}
          >
            {error || message}
          </p>
        )}
      </section>

      {/* 기존 로컬 저장 데이터 이전 */}
      <section aria-labelledby="local-migration-heading" className="rounded-2xl bg-white p-5 shadow-md ring-1 ring-slate-200 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="local-migration-heading" className="text-lg font-extrabold text-slate-900">
            기존 로컬 저장 데이터 이전
          </h2>
          <button
            type="button"
            onClick={() => setShowManualImport((v) => !v)}
            className="rounded-full bg-slate-100 px-4 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-200"
          >
            {showManualImport ? '직접 옮기기 닫기' : '직접 붙여넣어 옮기기'}
          </button>
        </div>

        <div className="mt-3 space-y-3 text-sm text-slate-600">
          {localScan.hasLegacyApiKey && (
            <div className="flex flex-col gap-2 rounded-xl bg-amber-50 p-3 text-amber-950 ring-1 ring-amber-200 sm:flex-row sm:items-center sm:justify-between">
              <p>예전 브라우저 저장소에 남아 있는 API 키가 감지되었습니다. 보안상 Firestore로 옮기지 않고 삭제합니다.</p>
              <button
                type="button"
                onClick={handleCleanLegacyKey}
                className="shrink-0 self-start rounded-full bg-white px-4 py-1.5 text-xs font-bold text-amber-900 ring-1 ring-amber-300 hover:bg-amber-100 sm:self-auto"
              >
                브라우저 키 삭제
              </button>
            </div>
          )}

          {localScan.adviceItems.length > 0 ? (
            <div className="flex flex-col gap-3 rounded-xl bg-accent-50 p-4 text-slate-800 ring-1 ring-accent-200 sm:flex-row sm:items-center sm:justify-between">
              <p>
                현재 브라우저에서 로컬 조언 데이터 <strong>{localScan.adviceItems.length}건</strong>을 찾았습니다.
                Firestore로 이전하면 다른 컴퓨터에서도 로그인해 볼 수 있습니다.
              </p>
              <button
                type="button"
                onClick={handleMigrateDetected}
                disabled={migrating}
                className="bg-hero shrink-0 self-start rounded-full px-5 py-2 text-xs font-bold text-white shadow-sm disabled:opacity-60 sm:self-auto"
              >
                {migrating ? '이전 중…' : 'Firestore로 이전하기'}
              </button>
            </div>
          ) : (
            <p>
              현재 브라우저의 <code className="rounded bg-slate-100 px-1">localStorage</code>에 이전할 로컬 조언 기록이
              감지되지 않았습니다. 다른 기기에 있던 기록이나 메모는 오른쪽 <strong>직접 붙여넣어 옮기기</strong>로
              저장할 수 있습니다.
            </p>
          )}
        </div>

        {showManualImport && (
          <form onSubmit={handleManualMigrate} noValidate className="mt-4 space-y-3 border-t border-slate-200 pt-4">
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setManualMode('single')}
                className={`rounded-full px-4 py-1.5 text-xs font-bold ${
                  manualMode === 'single' ? 'bg-hero text-white' : 'bg-slate-100 text-slate-700'
                }`}
              >
                한 건씩 입력해 옮기기
              </button>
              <button
                type="button"
                onClick={() => setManualMode('json')}
                className={`rounded-full px-4 py-1.5 text-xs font-bold ${
                  manualMode === 'json' ? 'bg-hero text-white' : 'bg-slate-100 text-slate-700'
                }`}
              >
                JSON 백업 일괄 옮기기
              </button>
            </div>

            {manualMode === 'single' ? (
              <>
                <div>
                  <label htmlFor={manualTitleId} className="mb-1 block text-xs font-semibold text-slate-700">
                    제목 (선택)
                  </label>
                  <input
                    id={manualTitleId}
                    type="text"
                    value={manualTitle}
                    onChange={(e) => setManualTitle(e.target.value)}
                    placeholder="기존 기록 제목"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-accent-600"
                  />
                </div>
                <div>
                  <label htmlFor={manualPromptId} className="mb-1 block text-xs font-semibold text-slate-700">
                    질문 / 입력 내용 (선택)
                  </label>
                  <textarea
                    id={manualPromptId}
                    rows={2}
                    value={manualPrompt}
                    onChange={(e) => setManualPrompt(e.target.value)}
                    placeholder="당시 입력했던 질문 또는 메모"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-accent-600"
                  />
                </div>
                <div>
                  <label htmlFor={manualAdviceId} className="mb-1 block text-xs font-semibold text-slate-700">
                    조언 결과(Output) <span className="text-red-600">*</span>
                  </label>
                  <textarea
                    id={manualAdviceId}
                    rows={4}
                    value={manualAdvice}
                    onChange={(e) => setManualAdvice(e.target.value)}
                    placeholder="기존에 로컬에 저장해 둔 조언 내용을 붙여 넣으세요."
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-accent-600"
                  />
                </div>
              </>
            ) : (
              <div>
                <label htmlFor={manualJsonId} className="mb-1 block text-xs font-semibold text-slate-700">
                  JSON 배열 또는 객체 (예: {`[{"title":"...", "prompt":"...", "advice":"..."}]`})
                </label>
                <textarea
                  id={manualJsonId}
                  rows={5}
                  value={manualJson}
                  onChange={(e) => setManualJson(e.target.value)}
                  placeholder='[{"title": "제목", "prompt": "질문", "advice": "조언 내용"}]'
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-xs focus:border-accent-600"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={migrating}
              className="bg-hero rounded-full px-5 py-2 text-sm font-bold text-white shadow-sm disabled:opacity-60"
            >
              {migrating ? 'Firestore에 저장 중…' : 'Firestore로 저장하기'}
            </button>
          </form>
        )}
      </section>

      {/* Firestore에 저장된 Output 목록 */}
      <AsyncBoundary state={state} loadingLabel="저장된 조교 조언을 불러오는 중…">
        {(items) => {
          const q = filter.trim().toLowerCase()
          const shown = q
            ? items.filter(
                (it) =>
                  it.title.toLowerCase().includes(q) ||
                  it.prompt.toLowerCase().includes(q) ||
                  it.advice.toLowerCase().includes(q) ||
                  it.ownerEmail.toLowerCase().includes(q),
              )
            : items

          return (
            <section aria-labelledby="saved-outputs-heading" className="space-y-4">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <h2 id="saved-outputs-heading" className="text-lg font-bold text-slate-900">
                  저장된 조교 조언 Output <span className="text-accent-700">({items.length})</span>
                </h2>
                <label className="sr-only" htmlFor="assistant-filter">
                  조언 기록 검색
                </label>
                <input
                  id="assistant-filter"
                  type="search"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  placeholder="제목·내용·작성자 검색"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 sm:w-64"
                />
              </div>

              {shown.length === 0 ? (
                <p className="rounded-2xl bg-white p-6 text-center text-slate-600 ring-1 ring-slate-200">
                  저장된 조교 조언이 아직 없습니다. 위 입력칸에서 조언을 요청해 보세요.
                </p>
              ) : (
                <ul className="space-y-4">
                  {shown.map((item) => (
                    <li
                      key={item.id}
                      className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200 sm:p-6"
                    >
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-base font-extrabold text-slate-900">{item.title}</h3>
                            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-600">
                              {item.source === 'migrated' ? '로컬 이전' : item.model}
                            </span>
                            {isAdmin && (
                              <span className="rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-semibold text-brand-700">
                                {item.ownerEmail}
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-500">{formatDateTime(item.createdAt)}</p>
                        </div>

                        <div className="flex shrink-0 gap-2">
                          <button
                            type="button"
                            onClick={() => handleCopy(item)}
                            className="rounded-full bg-accent-50 px-4 py-1.5 text-xs font-bold text-accent-700 ring-1 ring-accent-200 hover:bg-accent-100"
                          >
                            {copiedId === item.id ? '복사됨' : '조언 복사'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(item)}
                            className="rounded-full bg-white px-4 py-1.5 text-xs font-bold text-red-700 ring-1 ring-red-200 hover:bg-red-50"
                          >
                            삭제
                          </button>
                        </div>
                      </div>

                      <div className="mt-4 space-y-3">
                        <div className="rounded-xl bg-slate-50 p-3 text-sm text-slate-700">
                          <p className="mb-1 text-xs font-bold text-slate-500">질문 / 입력</p>
                          <p className="whitespace-pre-wrap">{item.prompt}</p>
                        </div>
                        <div className="rounded-xl bg-brand-50/50 p-4 text-sm leading-relaxed text-slate-800 ring-1 ring-brand-100">
                          <p className="mb-1 text-xs font-bold text-brand-700">조교 조언 Output</p>
                          <p className="whitespace-pre-wrap">{item.advice}</p>
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )
        }}
      </AsyncBoundary>
    </div>
  )
}
