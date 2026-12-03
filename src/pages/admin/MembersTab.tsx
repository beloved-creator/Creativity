import { useId, useState, type FormEvent } from 'react'
import AsyncBoundary from '../../components/AsyncBoundary'
import { useAsyncData } from '../../hooks/useAsyncData'
import { deleteMember, getMembers, saveMember } from '../../services/dataService'
import type { Member } from '../../types'
import { formatDate } from '../../utils/format'

/**
 * 관리자 전용: 일반 회원 등록/조회/삭제 화면
 * - 등록된 일반 회원은 로그인 후 '조교 조언' 기능을 사용하고 본인의 Output을 Firestore에 저장할 수 있습니다.
 * - 연구 업적·프로젝트·소식·게시판·프로필·회원 관리 등 사이트 관리 기능에는 접근할 수 없습니다.
 */
export default function MembersTab() {
  const emailId = useId()
  const nameId = useId()
  const noteId = useId()

  const state = useAsyncData(getMembers)
  const [email, setEmail] = useState('')
  const [name, setName] = useState('')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  const handleAdd = async (e: FormEvent) => {
    e.preventDefault()
    const cleanEmail = email.trim().toLowerCase()
    const cleanName = name.trim()
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('올바른 Google 계정 이메일 주소를 입력해 주세요.')
      return
    }
    if (!cleanName) {
      setError('회원 이름을 입력해 주세요.')
      return
    }

    setSaving(true)
    setError('')
    setMessage('')
    try {
      await saveMember({
        email: cleanEmail,
        name: cleanName,
        note: note.trim() || undefined,
        addedAt: new Date().toISOString(),
      })
      setEmail('')
      setName('')
      setNote('')
      setMessage(`일반 회원을 등록했습니다: ${cleanName} (${cleanEmail})`)
      state.retry()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (member: Member) => {
    if (!window.confirm(`${member.name} (${member.email}) 회원의 접근 권한을 삭제할까요?`)) return
    setError('')
    setMessage('')
    try {
      await deleteMember(member.id)
      setMessage(`회원 권한을 삭제했습니다: ${member.email}`)
      state.retry()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <div className="space-y-6">
      <section aria-labelledby="member-add-heading" className="rounded-2xl bg-white p-5 shadow-md ring-1 ring-slate-200 sm:p-6">
        <h2 id="member-add-heading" className="text-xl font-extrabold text-slate-900">
          일반 회원 등록
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-slate-600">
          여기에 Google 이메일을 등록한 연구실 구성원(일반 회원)은 로그인 후 <strong>조교 조언</strong>을 이용하고
          본인이 생성·수정한 조언 결과(Output)만 Firestore에 저장·조회할 수 있습니다. 사이트 전체 콘텐츠나 다른
          회원의 기록은 수정할 수 없습니다.
        </p>

        <form onSubmit={handleAdd} noValidate className="mt-4 grid gap-4 sm:grid-cols-3">
          <div>
            <label htmlFor={emailId} className="mb-1 block text-sm font-semibold text-slate-800">
              Google 이메일 <span className="text-red-600" aria-hidden="true">*</span>
            </label>
            <input
              id={emailId}
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="researcher@gmail.com"
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-base focus:border-accent-600"
            />
          </div>
          <div>
            <label htmlFor={nameId} className="mb-1 block text-sm font-semibold text-slate-800">
              이름 <span className="text-red-600" aria-hidden="true">*</span>
            </label>
            <input
              id={nameId}
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="홍길동"
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-base focus:border-accent-600"
            />
          </div>
          <div>
            <label htmlFor={noteId} className="mb-1 block text-sm font-semibold text-slate-800">
              소속/역할 메모 (선택)
            </label>
            <input
              id={noteId}
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="석사과정"
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-base focus:border-accent-600"
            />
          </div>
          <div className="sm:col-span-3">
            <button
              type="submit"
              disabled={saving}
              className="bg-hero rounded-full px-6 py-2.5 text-sm font-bold text-white shadow-md shadow-accent-600/30 disabled:opacity-60"
            >
              {saving ? '등록 중…' : '일반 회원 추가'}
            </button>
          </div>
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

      <AsyncBoundary state={state} loadingLabel="회원 목록을 불러오는 중…">
        {(members) => (
          <section aria-labelledby="member-list-heading">
            <h2 id="member-list-heading" className="mb-3 text-lg font-bold text-slate-900">
              등록된 일반 회원 <span className="text-accent-700">({members.length})</span>
            </h2>
            {members.length === 0 ? (
              <p className="rounded-2xl bg-white p-6 text-center text-slate-600 ring-1 ring-slate-200">
                등록된 일반 회원이 아직 없습니다.
              </p>
            ) : (
              <ul className="divide-y divide-slate-200 overflow-hidden rounded-2xl bg-white ring-1 ring-slate-200">
                {members.map((m) => (
                  <li key={m.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-900">
                        {m.name} <span className="text-sm font-normal text-slate-600">({m.email})</span>
                      </p>
                      <p className="text-xs text-slate-500">
                        {m.note ? `${m.note} · ` : ''}등록일 {formatDate(m.addedAt.slice(0, 10))}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDelete(m)}
                      className="shrink-0 self-start rounded-full bg-white px-4 py-1.5 text-sm font-bold text-red-700 ring-1 ring-red-200 hover:bg-red-50 sm:self-auto"
                    >
                      권한 삭제
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </AsyncBoundary>
    </div>
  )
}
