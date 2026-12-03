/**
 * 일반 회원 정보 (Firestore: members/{소문자이메일})
 */
export interface Member {
  /** 문서 ID (소문자 이메일과 동일) */
  id: string
  email: string
  name: string
  note?: string
  addedAt: string
}
