/**
 * 멤버 · 관리자 페이지 (/admin)
 * - Google 로그인 후 역할(관리자 / 등록된 일반 회원)에 따라 접근 권한을 구분합니다.
 * - 관리자(VITE_ADMIN_EMAIL): 사이트 콘텐츠 관리 + 회원 관리 + 서버 Gemini 연결 테스트 + 전체 조교 조언 조회
 * - 일반 회원(Firestore members/{email} 등록): 조교 조언 요청 및 본인 Output 저장·조회·로컬 이전만 가능
 * - 실제 읽기/쓰기 권한은 Firestore 보안 규칙(firestore.rules)과 Netlify Functions 토큰 검증이 강제합니다.
 * - 이 페이지 코드는 /admin 에 들어올 때만 내려받습니다 (일반 방문자 속도에 영향 없음).
 */
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import ErrorState from '../../components/ErrorState'
import LoadingState from '../../components/LoadingState'
import PageHeader from '../../components/PageHeader'
import { useAsyncData } from '../../hooks/useAsyncData'
import { usePageMeta } from '../../hooks/usePageMeta'
import {
  adminEmail,
  resolveUserRole,
  signInWithGoogle,
  signOutUser,
  watchAuth,
  type User,
  type UserRole,
} from '../../lib/auth'
import { getFirebaseConfigProblem } from '../../lib/firebase'
import {
  DataNotReadyError,
  deleteNews,
  deletePost,
  deleteProject,
  deletePublication,
  getNews,
  getPosts,
  getProfile,
  getProjects,
  getPublications,
  importLocalData,
  isUsingFirestore,
  saveNews,
  savePost,
  saveProfile,
  saveProject,
  savePublication,
} from '../../services/dataService'
import type { NewsItem, Post, Profile, Project, Publication } from '../../types'
import { formatDate, formatPeriod, projectStatusLabel } from '../../utils/format'
import AssistantTab from './AssistantTab'
import CollectionEditor from './CollectionEditor'
import EntityForm from './EntityForm'
import GeminiSettings from './GeminiSettings'
import MembersTab from './MembersTab'
import { newsFields, postFields, profileFields, projectFields, publicationFields, publicationTypeOptions, toFormValues } from './fields'

const loadNews = () => getNews()

const typeLabel = (t: Publication['type']) => publicationTypeOptions.find((o) => o.value === t)?.label ?? t

const adminTabs = [
  { key: 'assistant', label: '조교 조언' },
  { key: 'members', label: '회원 관리' },
  { key: 'publications', label: '연구 업적' },
  { key: 'projects', label: '프로젝트' },
  { key: 'news', label: '소식' },
  { key: 'posts', label: '게시판' },
  { key: 'profile', label: '프로필' },
  { key: 'import', label: '데이터 가져오기' },
] as const
type TabKey = (typeof adminTabs)[number]['key']

const buttonClass = 'rounded-full px-5 py-2.5 font-bold'

// ───────────── 탭별 화면 ─────────────

function PublicationsTab() {
  return (
    <CollectionEditor<Publication>
      label="연구 업적"
      fields={publicationFields}
      load={getPublications}
      save={savePublication}
      remove={deletePublication}
      createEmpty={() => ({ type: 'journal', year: new Date().getFullYear() })}
      summarize={(p) => ({ title: p.title, meta: `${typeLabel(p.type)} · ${p.year} · ${p.authors.join(', ')}` })}
    />
  )
}

function ProjectsTab() {
  const pubs = useAsyncData(getPublications)
  const pubOptions = (pubs.data ?? []).map((p) => ({ id: p.id, label: `${p.year} · ${p.title}` }))
  return (
    <CollectionEditor<Project>
      label="프로젝트"
      fields={projectFields}
      load={getProjects}
      save={saveProject}
      remove={deleteProject}
      createEmpty={() => ({ status: 'ongoing' })}
      pubOptions={pubOptions}
      summarize={(p) => ({
        title: p.title,
        meta: `${projectStatusLabel[p.status]} · ${formatPeriod(p.startDate, p.endDate)} · ${p.funder}`,
      })}
    />
  )
}

function NewsTab() {
  return (
    <CollectionEditor<NewsItem>
      label="소식"
      fields={newsFields}
      load={loadNews}
      save={saveNews}
      remove={deleteNews}
      createEmpty={() => ({ date: new Date().toISOString().slice(0, 10) })}
      summarize={(n) => ({ title: n.title, meta: formatDate(n.date) })}
    />
  )
}

function PostsTab() {
  return (
    <CollectionEditor<Post>
      label="게시글"
      fields={postFields}
      load={getPosts}
      save={savePost}
      remove={deletePost}
      createEmpty={() => ({ date: new Date().toISOString().slice(0, 10) })}
      summarize={(p) => ({ title: p.title, meta: `${p.pinned ? '공지 · ' : ''}${formatDate(p.date)}` })}
    />
  )
}

function ProfileTab() {
  const state = useAsyncData(getProfile)
  const [message, setMessage] = useState('')

  // 프로필이 아직 없으면 빈 입력칸을 보여 주고, 저장하면 새로 만듭니다.
  const missing = state.error instanceof DataNotReadyError

  if (state.loading) return <LoadingState />
  if (!missing && (state.error || !state.data)) {
    return <ErrorState message={state.error?.message ?? '프로필을 불러오지 못했습니다.'} onRetry={state.retry} />
  }
  return (
    <section className="rounded-2xl bg-white p-5 shadow-md ring-1 ring-slate-200 sm:p-6">
      {missing && (
        <p className="mb-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200">
          아직 프로필이 없습니다. 아래 칸을 채우고 <strong>프로필 저장</strong>을 누르면 새로 만들어집니다.
        </p>
      )}
      <p aria-live="polite" className="mb-4 min-h-6 text-sm font-medium text-emerald-700">
        {message}
      </p>
      <EntityForm
        fields={profileFields}
        initialValues={toFormValues(state.data ?? {}, profileFields)}
        submitLabel="프로필 저장"
        onSubmit={async (data) => {
          await saveProfile({ ...data, id: 'main' } as Profile)
          setMessage('프로필을 저장했습니다.')
          if (missing) state.retry() // 새로 만든 프로필을 다시 불러와 안내 문구 없애기
        }}
      />
    </section>
  )
}

function ImportTab() {
  const [status, setStatus] = useState<'idle' | 'working' | 'done' | 'error'>('idle')
  const [detail, setDetail] = useState('')

  const run = async () => {
    if (
      !window.confirm(
        'src/data/ 폴더의 내용(프로필·연구 업적·프로젝트·소식·게시판)을 Firestore에 저장합니다.\n같은 id 의 항목은 덮어씁니다. 계속할까요?',
      )
    )
      return
    setStatus('working')
    try {
      const count = await importLocalData()
      setStatus('done')
      setDetail(`${count}개 문서를 저장했습니다.`)
    } catch (err) {
      setStatus('error')
      setDetail(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <section className="space-y-4 rounded-2xl bg-white p-5 shadow-md ring-1 ring-slate-200 sm:p-6">
      <h2 className="text-xl font-extrabold text-slate-900">기존 데이터 가져오기 (처음 1회)</h2>
      <p className="leading-relaxed text-slate-700">
        사이트를 처음 Firestore에 연결했을 때, 그동안 <code className="rounded bg-slate-100 px-1">src/data/</code> 파일에
        적어 둔 내용을 Firestore로 옮깁니다. 이후에는 이 관리자 페이지에서 내용을 수정하세요.
      </p>
      <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200">
        주의: 같은 id 의 항목은 파일 내용으로 덮어씁니다. 관리자 페이지에서 고친 내용이 있다면 다시 실행하지 마세요.
      </p>
      <button
        type="button"
        onClick={run}
        disabled={status === 'working'}
        className={`${buttonClass} bg-hero text-white shadow-md shadow-accent-600/30 disabled:opacity-60`}
      >
        {status === 'working' ? '가져오는 중…' : '기존 데이터 가져오기'}
      </button>
      <p aria-live="polite" className={status === 'error' ? 'font-medium text-red-700' : 'font-medium text-emerald-700'}>
        {status === 'error' ? `실패했습니다: ${detail}` : detail}
      </p>
    </section>
  )
}

// ───────────── 역할별 대시보드 ─────────────

function UserStatusBar({ user, role }: { user: User; role: Exclude<UserRole, 'guest'> }) {
  const isAdminRole = role === 'admin'
  return (
    <div className="mb-6 flex flex-col gap-3 rounded-2xl bg-white p-4 ring-1 ring-slate-200 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
        <strong className="text-slate-900">{user.email}</strong>
        <span
          className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
            isAdminRole
              ? 'bg-accent-50 text-accent-700 ring-1 ring-accent-200'
              : 'bg-brand-50 text-brand-700 ring-1 ring-brand-200'
          }`}
        >
          {isAdminRole ? '관리자' : '일반 회원'}
        </span>
        <span>로 로그인됨</span>
      </div>
      <button
        type="button"
        onClick={() => signOutUser()}
        className="self-start text-sm font-semibold text-accent-700 underline sm:self-auto"
      >
        로그아웃
      </button>
    </div>
  )
}

function AdminDashboard({ user }: { user: User }) {
  const [tab, setTab] = useState<TabKey>('assistant')
  return (
    <>
      <UserStatusBar user={user} role="admin" />
      <GeminiSettings />
      <nav aria-label="관리 메뉴" className="-mx-4 mb-6 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0">
        {adminTabs.map((t) => (
          <button
            key={t.key}
            type="button"
            aria-current={tab === t.key ? 'page' : undefined}
            onClick={() => setTab(t.key)}
            className={`shrink-0 whitespace-nowrap rounded-full px-4 py-2 text-[15px] font-bold transition-all ${
              tab === t.key ? 'bg-hero text-white shadow-md shadow-accent-600/30' : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:text-accent-700'
            }`}
          >
            {t.label}
          </button>
        ))}
      </nav>
      {tab === 'assistant' && <AssistantTab user={user} isAdmin />}
      {tab === 'members' && <MembersTab />}
      {tab === 'publications' && <PublicationsTab />}
      {tab === 'projects' && <ProjectsTab />}
      {tab === 'news' && <NewsTab />}
      {tab === 'posts' && <PostsTab />}
      {tab === 'profile' && <ProfileTab />}
      {tab === 'import' && <ImportTab />}
    </>
  )
}

function MemberDashboard({ user }: { user: User }) {
  return (
    <>
      <UserStatusBar user={user} role="member" />
      <div className="mb-6 rounded-2xl bg-brand-50 p-4 text-sm text-brand-900 ring-1 ring-brand-200">
        일반 회원 계정으로 로그인했습니다. 서버에 연결된 조교 AI 조언 기능을 이용하고, 본인이 작성한 조언 기록(Output)을
        Firestore에 안전하게 저장·관리할 수 있습니다. (사이트 콘텐츠 및 회원 목록 편집은 관리자 전용입니다.)
      </div>
      <AssistantTab user={user} isAdmin={false} />
    </>
  )
}

// ───────────── 로그인 확인 ─────────────

function AdminGate() {
  // undefined: 로그인 상태 확인 중 / null: 로그아웃
  const [user, setUser] = useState<User | null | undefined>(undefined)
  const [roleEntry, setRoleEntry] = useState<{ uid: string; role: UserRole } | null>(null)
  const [error, setError] = useState('')

  useEffect(() => watchAuth(setUser), [])

  useEffect(() => {
    if (!user) return
    let active = true
    resolveUserRole(user).then((resolved) => {
      if (active) setRoleEntry({ uid: user.uid, role: resolved })
    })
    return () => {
      active = false
    }
  }, [user])

  const role = user && roleEntry?.uid === user.uid ? roleEntry.role : undefined

  const configProblem = getFirebaseConfigProblem()
  if (configProblem) {
    return (
      <div role="alert" className="rounded-2xl bg-red-50 p-6 text-red-900 ring-1 ring-red-200">
        <p className="font-semibold">Firebase 설정에 문제가 있어 로그인할 수 없습니다.</p>
        <p className="mt-2 text-sm">{configProblem}</p>
      </div>
    )
  }

  if (user === undefined) return <LoadingState label="로그인 상태 확인 중…" />

  if (!user) {
    return (
      <div className="rounded-2xl bg-white p-8 text-center shadow-md ring-1 ring-slate-200">
        <p className="text-slate-700">관리자 또는 등록된 일반 회원 Google 계정으로 로그인해 주세요.</p>
        <button
          type="button"
          onClick={() => {
            setError('')
            signInWithGoogle().catch((err: unknown) => {
              const code = (err as { code?: string }).code ?? ''
              if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') return
              setError(
                code === 'auth/popup-blocked'
                  ? '팝업이 차단되었습니다. 브라우저 주소창의 팝업 차단을 해제해 주세요.'
                  : code.startsWith('auth/api-key-not-valid') || code === 'auth/invalid-api-key'
                    ? 'Firebase API 키가 올바르지 않습니다. Netlify 환경 변수 VITE_FIREBASE_API_KEY 를 확인해 주세요.'
                    : code === 'auth/unauthorized-domain'
                      ? '이 사이트 주소가 Firebase 승인된 도메인에 없습니다. Firebase 콘솔 → Authentication → 설정에서 추가해 주세요.'
                      : `로그인하지 못했습니다 (${code || String(err)})`,
              )
            })
          }}
          className={`${buttonClass} bg-hero mt-5 text-white shadow-md shadow-accent-600/30`}
        >
          Google 계정으로 로그인
        </button>
        {error && (
          <p role="alert" className="mt-4 text-sm font-medium text-red-700">
            {error}
          </p>
        )}
      </div>
    )
  }

  if (role === undefined) return <LoadingState label="접근 권한 확인 중…" />

  if (role === 'guest') {
    return (
      <div role="alert" className="rounded-2xl bg-white p-8 text-center shadow-md ring-1 ring-red-200">
        <p className="font-semibold text-red-800">접근 권한이 등록되지 않은 계정입니다.</p>
        <p className="mt-2 text-sm text-slate-600">
          {user.email} 로 로그인했습니다. 관리자가 회원 명단에 등록한 계정만 이용할 수 있습니다.
          {!adminEmail && ' (VITE_ADMIN_EMAIL 환경 변수가 비어 있습니다.)'}
        </p>
        <button type="button" onClick={() => signOutUser()} className={`${buttonClass} mt-5 bg-white text-slate-700 ring-1 ring-slate-300`}>
          로그아웃
        </button>
      </div>
    )
  }

  return role === 'admin' ? <AdminDashboard user={user} /> : <MemberDashboard user={user} />
}

export default function AdminPage() {
  usePageMeta('멤버 · 관리자')

  // 검색엔진에 관리자 페이지가 노출되지 않도록
  useEffect(() => {
    const meta = document.createElement('meta')
    meta.name = 'robots'
    meta.content = 'noindex'
    document.head.appendChild(meta)
    return () => meta.remove()
  }, [])

  return (
    <>
      <PageHeader
        title="멤버 · 관리자"
        description="조교 조언 기록을 Firestore에 저장하고, 관리자는 연구 업적·프로젝트·회원 권한을 관리합니다."
      />
      {isUsingFirestore ? (
        <AdminGate />
      ) : (
        <div role="alert" className="rounded-2xl bg-amber-50 p-6 text-amber-900 ring-1 ring-amber-200">
          <p className="font-semibold">Firebase가 연결되어 있지 않습니다.</p>
          <p className="mt-2 text-sm">
            .env.local (내 컴퓨터) 또는 Netlify 환경 변수에 VITE_FIREBASE_* 값을 넣어 주세요. 자세한 방법은 README를 참고하세요.
          </p>
          <Link to="/" className="mt-3 inline-block text-sm font-semibold underline">
            홈으로
          </Link>
        </div>
      )}
    </>
  )
}
