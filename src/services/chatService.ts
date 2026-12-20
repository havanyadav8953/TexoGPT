// Phase 3 Step 1: typed chat boundary; existing string[] storage stays intact.
export type ChatRole = 'user' | 'assistant'
export type ResponseStatus = 'idle' | 'queued' | 'streaming' | 'completed' | 'stopped' | 'error' | 'unavailable'
export interface MessageMetadata {
  createdAt: number
  editedAt?: number
  mode: string
}
export interface ChatMessage {
  id: string
  role: ChatRole
  content: string
  status: ResponseStatus
  metadata?: MessageMetadata
}
export interface ChatTurn {
  id: string
  user: ChatMessage
  assistant: ChatMessage
}
export interface ChatRequest {
  conversationId: string
  messages: ReadonlyArray<Pick<ChatMessage, 'role' | 'content'>>
  mode: string
  responsePreference: string
  webSearch: boolean
  tool: string | null
}
// Contract for a future streaming backend. No network calls in this step.
export interface ChatProvider {
  stream(request: ChatRequest, signal: AbortSignal): AsyncIterable<string>
}

const RESPONSE_DEMO = [
  '# Response formatting test',
  'This is a **local demonstration**, not an AI-generated answer.',
  '## Python example',
  '```python\nprint("Hello, TexoGPT!")\n```',
  '| Feature | Status |\n| --- | --- |\n| Markdown | Preview |\n| Tables | Preview |',
  '## Mathematics',
  '$$\\frac{1}{2} + \\frac{1}{2} = 1$$',
  '- **Bold** and *italic*\n- Inline `code`\n- [Python documentation](https://docs.python.org/)',
  '## Scientific notation',
  'Water: H₂O; carbon dioxide: CO₂; area: m².',
  'Inline equation: $E = mc^2$.',
  '$$\\mathrm{2H_2 + O_2 \\rightarrow 2H_2O}$$',
  '## Pharmacology example',
  '$$E = \\frac{E_{max} C}{EC_{50}+C}$$',
  '| Parameter | Meaning |\n| --- | --- |\n| $E_{max}$ | Maximum effect |\n| $EC_{50}$ | Half-maximal effective concentration |',
  '## Checklist\n- [x] Markdown\n- [ ] Browser validation',
  '---',
  '> This is a formatting test only.'
].join('\n\n')


export function buildChatTurns(conversationId: string, messages: readonly string[], metadata: Readonly<Record<string, MessageMetadata>> = {}): ChatTurn[] {
  return messages.map((content, index) => {
    const id = `${conversationId}-${index}`
    const demo = false
    return {
      id,
      user: { id: `${id}u`, role: 'user', content, status: 'completed', metadata: metadata[id] },
      assistant: { id: `${id}a`, role: 'assistant', content: demo ? RESPONSE_DEMO : 'Previous response is not stored. Regenerate to request it again.', status: demo ? 'completed' : 'unavailable', metadata: metadata[id] },
    }
  })
}

// Local preview only; the future provider can supply actual network chunks.
export async function* streamLocalResponse(text: string, signal: AbortSignal): AsyncGenerator<string> {
  const response = text.trim() === '/demo' ? RESPONSE_DEMO : 'TexoGPT engine is not connected yet.'
  const characters = Array.from(response)
  for (let i = 0; i < characters.length; i += 8) {
    if (signal.aborted) return
    await new Promise<void>(resolve => setTimeout(resolve, 35))
    if (signal.aborted) return
    yield characters.slice(i, i + 8).join('')
  }
}

// Keep recent complete turns together; the current prompt is never truncated.
export function buildContextRequest(options: Omit<ChatRequest, 'messages'>, history: readonly ChatTurn[], prompt: string): ChatRequest {
  const messages: Array<Pick<ChatMessage, 'role' | 'content'>> = [{ role: 'user', content: prompt }]
  let remaining = Math.max(0, 48000 - prompt.length)
  for (const turn of history.slice(-20).reverse()) {
    const user = turn.user.content
    const assistant = turn.assistant.status === 'completed' || turn.assistant.status === 'stopped' ? turn.assistant.content : ''
    const size = user.length + assistant.length
    if (size > remaining) break
    if (assistant) messages.unshift({ role: 'assistant', content: assistant })
    messages.unshift({ role: 'user', content: user })
    remaining -= size
  }
  return { ...options, messages }
}

export const localChatProvider: ChatProvider = {
  stream(request, signal) {
    const latest = request.messages[request.messages.length - 1]
    return latest?.content.trim() === "/demo-error" ? demoFailure(signal) : streamLocalResponse(latest?.content ?? '', signal)
  }
}

// Explicit local failure test; no network connection required.
async function* demoFailure(signal: AbortSignal): AsyncGenerator<string> {
  if (signal.aborted) return
  yield "This is a simulated partial response."
  await new Promise<void>(resolve => setTimeout(resolve, 500))
  if (!signal.aborted) throw new Error("Simulated provider failure")
}

// Phase 4 Step 11: real HTTP/SSE transport to the local FastAPI backend.
const API_BASE = 'http://127.0.0.1:8000/api/v1'

export const backendChatProvider: ChatProvider = {
  async *stream(request, signal) {
    const latest = request.messages[request.messages.length - 1]
    if (!latest || latest.role !== 'user') throw new Error('No user message to send.')
    let response: Response
    try {
      response = await fetch(`${API_BASE}/chat/stream`, {
        method: 'POST', signal,
        headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
        body: JSON.stringify({
          conversation_id: request.conversationId,
          message: latest.content,
          history: request.messages.slice(0, -1),
          mode: request.mode,
          stream: true
        })
      })
    } catch (error) {
      if (signal.aborted) throw error
      throw new Error('Cannot connect to TexoGPT backend. Start python run.py and retry.')
    }
    if (!response.ok) {
      const body = await response.json().catch(() => null)
      throw new Error(body?.error?.message || `Backend request failed (HTTP ${response.status}).`)
    }
    if (!response.body || !response.headers.get('content-type')?.includes('text/event-stream')) {
      throw new Error('Backend did not return an SSE stream.')
    }
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    let completed = false
    try {
      while (!completed && !signal.aborted) {
        const { value, done } = await reader.read()
        buffer += decoder.decode(value, { stream: !done })
        if (done) buffer += '\n\n'
        let boundary: RegExpMatchArray | null
        while ((boundary = buffer.match(/\r?\n\r?\n/)) !== null) {
          const index = boundary.index!
          const frame = buffer.slice(0, index)
          buffer = buffer.slice(index + boundary[0].length)
          const lines = frame.split(/\r?\n/)
          const event = lines.find(line => line.startsWith('event:'))?.slice(6).trim()
          const data = lines.filter(line => line.startsWith('data:')).map(line => line.slice(5).replace(/^ /, '')).join('\n')
          if (!data) continue
          if (data === '[DONE]') { completed = true; break }
          const payload = JSON.parse(data)
          const type = event === 'message' || !event ? (payload.type ?? payload.event ?? payload.event_type) : event
          if (type === 'error') throw new Error(payload.error?.message ?? payload.message ?? 'Backend streaming failed.')
          if (type === 'complete' || type === 'done') { completed = true; break }
          if (type === 'chunk') {
            const chunk = payload.content ?? payload.chunk ?? payload.delta ?? payload.text ?? payload.data?.content ?? payload.data?.chunk ?? payload.data?.text ?? (typeof payload.data === 'string' ? payload.data : undefined)
            if (typeof chunk !== 'string') throw new Error('Unexpected backend chunk format.')
            yield chunk
          }
        }
        if (done) break
      }
      if (!completed && !signal.aborted) throw new Error('Backend stream ended before completion. Please retry.')
    } finally {
      await reader.cancel().catch(() => undefined)
      reader.releaseLock()
    }
  }
}


export interface FileAnalysisResponse {
  success: boolean
  content: string
  model: string
  files: string[]
  input_tokens: number
  output_tokens: number
  total_tokens: number
}

export async function analyzeFiles(prompt: string, files: readonly File[], signal: AbortSignal): Promise<FileAnalysisResponse> {
  const form = new FormData()
  form.append('prompt', prompt)
  files.forEach(file => form.append('files', file, file.name))

  let response: Response
  try {
    response = await fetch(`${API_BASE}/files/analyze`, {
      method: 'POST',
      signal,
      body: form,
    })
  } catch (error) {
    if (signal.aborted) throw error
    throw new Error('Cannot connect to TexoGPT file service. Start python run.py and retry.')
  }

  const body = await response.json().catch(() => null)
  if (!response.ok) {
    throw new Error(body?.error?.message || body?.detail || `File analysis failed (HTTP ${response.status}).`)
  }
  if (!body || typeof body.content !== 'string') {
    throw new Error('TexoGPT file service returned an unexpected response.')
  }
  return body as FileAnalysisResponse
}
