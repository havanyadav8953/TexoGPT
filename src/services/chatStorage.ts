
export interface Chat {
  id: string
  title: string
  messages: string[]
  createdAt: number
  updatedAt: number
  projectId?: string
}

const STORAGE_KEY = 'havengrid-chat-history-v1'

export function loadChats(): Chat[] {
  try {
    const data = localStorage.getItem(STORAGE_KEY)

    if (!data) return []

    const parsed = JSON.parse(data)

    return Array.isArray(parsed) ? parsed : []
  } catch (error) {
    console.error('Chat loading failed:', error)
    return []
  }
}

export function saveChats(chats: Chat[]): void {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(chats)
    )
  } catch (error) {
    console.error('Chat saving failed:', error)
  }
}

export function createChat(projectId?: string): Chat {
  return {
    id: crypto.randomUUID(),
    title: 'New chat',
    messages: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
    ...(projectId ? { projectId } : {})
  }
}

export function generateTitle(message: string): string {
  const text = message.trim().replace(/\s+/g, ' ')

  return text.length > 40
    ? text.slice(0, 40) + '...'
    : text || 'New chat'
}

export function getDateGroup(timestamp: number): string {
  const date = new Date(timestamp)
  const today = new Date()
  const yesterday = new Date()

  yesterday.setDate(today.getDate() - 1)

  if (date.toDateString() === today.toDateString()) {
    return 'Today'
  }

  if (date.toDateString() === yesterday.toDateString()) {
    return 'Yesterday'
  }

  return 'Earlier'
}
