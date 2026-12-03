/**
 * 조교 조언 Output (Firestore: assistantOutputs/{문서ID})
 */
export interface AssistantOutput {
  id: string
  title: string
  prompt: string
  advice: string
  model: string
  ownerUid: string
  ownerEmail: string
  ownerName?: string
  source: 'server' | 'migrated'
  createdAt: string
  updatedAt: string
}
