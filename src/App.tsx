import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import rehypeHighlight from 'rehype-highlight'
import 'katex/dist/katex.min.css'
import 'highlight.js/styles/github-dark.css'
import { Copy, ThumbsUp, ThumbsDown, RefreshCw, ArrowDown, Upload, FileText, Image, Video, ChartBar } from 'lucide-react'

import { useState, useEffect, useRef, useMemo } from 'react'
import {
  PanelLeft, Plus, Search, Library,
  FolderOpen, Globe, ChevronDown,
  ArrowUp, Square, Mic, Paperclip, SlidersHorizontal,
  Code2, GraduationCap, FlaskConical,
  Sparkles, Sun, Moon, Settings, Monitor,
  UserRound, ShieldCheck, LogOut, KeyRound, Smartphone, Database, MicOff, FolderPlus
} from 'lucide-react'
import './App.css'
import {
  AccountControls,
  loadAccountSessions,
  logoutAccountSession,
  logoutAllAccountSessions,
  type AccountSession,
  type AccountSessionInfo
} from './services/AccountControls'
import {
  loadChats,
  saveChats,
  createChat,
  generateTitle,
  getDateGroup
} from './services/chatStorage'

import type { Chat } from './services/chatStorage'
import { buildChatTurns, buildContextRequest, backendChatProvider, analyzeFiles } from './services/chatService'
import type { MessageMetadata } from './services/chatService'
import {
  addLibraryFiles, deleteLibraryFile, getLibraryFile, listLibraryFiles,
  createProject, loadProjects, saveProjects,
  type LibraryFileMeta, type TexoProject
} from './services/workspaceStorage'

import {
  Ellipsis, Pencil, Trash2, X,
  Zap, Brain, Check
} from 'lucide-react'

type FeedbackEntry = { rating: string; reason: string; comment: string; updatedAt: number }
const FEEDBACK_KEY = 'havengrid-feedback-v1'
function loadFeedback(): Record<string, FeedbackEntry> {
  try { const data = JSON.parse(localStorage.getItem(FEEDBACK_KEY) || '{}'); return data && typeof data === 'object' && !Array.isArray(data) ? data : {} } catch { return {} }
}

const intelligenceModes = [
  {
    id: 'auto',
    name: 'Auto',
    description: 'Automatically selects the appropriate mode',
    icon: Sparkles
  },
  {
    id: 'instant',
    name: 'Instant',
    description: 'Fast answers for everyday questions',
    icon: Zap
  },
  {
    id: 'thinking',
    name: 'Thinking',
    description: 'Complex reasoning and problem solving',
    icon: Brain
  },
  {
    id: 'coding',
    name: 'Coding',
    description: 'Programming and software development',
    icon: Code2
  },
  {
    id: 'academic',
    name: 'Academic',
    description: 'Education and academic assistance',
    icon: GraduationCap
  },
  {
    id: 'research',
    name: 'Research',
    description: 'Detailed research and analysis',
    icon: FlaskConical
  }
]

const havenTools = [
  { id: 'web', name: 'Web search', icon: Globe },
  { id: 'research', name: 'Deep research', icon: Search },
  { id: 'image', name: 'Create image', icon: Image },
  { id: 'video', name: 'Create video', icon: Video },
  { id: 'code', name: 'Code assistant', icon: Code2 },
  { id: 'study', name: 'Study and learn', icon: GraduationCap },
  { id: 'data', name: 'Data analysis', icon: ChartBar },
  { id: 'document', name: 'Document analysis', icon: FileText }
]
const MAX_MESSAGE_LENGTH = 30000

async function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    try { await navigator.clipboard.writeText(text); return } catch { /* Try legacy fallback. */ }
  }
  const focused = document.activeElement as HTMLElement | null
  const selection = window.getSelection()
  const ranges = selection ? Array.from({ length: selection.rangeCount }, (_, i) => selection.getRangeAt(i).cloneRange()) : []
  const field = document.createElement('textarea')
  field.value = text
  field.readOnly = true
  field.style.cssText = 'position:fixed;left:0;top:0;opacity:0;font-size:16px;pointer-events:none;'
  document.body.appendChild(field)
  try {
    field.focus(); field.select(); field.setSelectionRange(0, field.value.length)
    if (!document.execCommand('copy')) throw new Error('Clipboard unavailable')
  } finally {
    field.remove(); focused?.focus({ preventScroll: true })
    if (selection) { selection.removeAllRanges(); ranges.forEach(range => selection.addRange(range)) }
  }
}

function CopyableCode({ children }: { children?: React.ReactNode }) {
  const ref = useRef<HTMLPreElement>(null)
  const [status, setStatus] = useState('')
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const copy = async () => {
    try { await copyText(ref.current?.textContent ?? ''); setStatus('Copied') }
    catch { setStatus('Copy failed') }
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setStatus(''), 2000)
  }
  return <div className="response-code">
    <div className="response-code-header"><span>Code</span>
      <button type="button" aria-label="Copy code" onClick={copy}>{status === 'Copied' ? <Check size={14}/> : <Copy size={14}/>}<span role="status">{status || 'Copy code'}</span></button>
    </div><pre ref={ref} tabIndex={0} aria-label="Programming code">{children}</pre>
  </div>
}

const markdownRemarkPlugins = [remarkGfm, remarkMath]
const markdownRehypePlugins = [rehypeKatex, rehypeHighlight]

const markdownComponents: import('react-markdown').Components = {
  pre: ({ children }) => <CopyableCode>{children}</CopyableCode>,
  table: ({ children }) => <div className="response-table" role="region" aria-label="Response table" tabIndex={0}><table>{children}</table></div>,
  a: ({ children, href }) => <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>
}
const GROUNDING_PREFIX = '<!--TEXOGPT_GROUNDING_B64:'
const GROUNDING_SUFFIX = '-->'

function splitGroundedContent(content: string): { answer: string; suggestionsHtml: string } {
  const markerStart = content.indexOf(GROUNDING_PREFIX)
  if (markerStart < 0) return { answer: content, suggestionsHtml: '' }

  const answer = content.slice(0, markerStart).trimEnd()
  const encodedStart = markerStart + GROUNDING_PREFIX.length
  const markerEnd = content.indexOf(GROUNDING_SUFFIX, encodedStart)
  if (markerEnd < 0) return { answer, suggestionsHtml: '' }

  const encoded = content.slice(encodedStart, markerEnd).trim()
  if (!encoded) return { answer, suggestionsHtml: '' }

  try {
    const bytes = Uint8Array.from(atob(encoded), char => char.charCodeAt(0))
    return { answer, suggestionsHtml: new TextDecoder().decode(bytes) }
  } catch {
    return { answer, suggestionsHtml: '' }
  }
}

function ResponseMarkdown({ content }: { content: string }) {
  const grounded = splitGroundedContent(content)
  return <div className="response-markdown">
    <ReactMarkdown remarkPlugins={markdownRemarkPlugins} rehypePlugins={markdownRehypePlugins} components={markdownComponents}>{grounded.answer}</ReactMarkdown>
    {grounded.suggestionsHtml && (
      <div
        className="google-search-suggestions"
        aria-label="Google Search suggestions"
        dangerouslySetInnerHTML={{ __html: grounded.suggestionsHtml }}
      />
    )}
  </div>
}

function Logo() {
  return (
    <div className="brand-logo">
      {Array.from({ length: 9 }, (_, i) => (
        <span key={i} />
      ))}
    </div>
  )
}

const MOBILE_VIEWPORT = '(max-width: 768px)'

function ChatApp({ account, onAccount }: { account: AccountSession | null; onAccount: (account: AccountSession | null) => void }) {
  useEffect(() => { document.title = "TexoGPT" }, [])
  const [desktopSidebar, setDesktopSidebar] = useState(() =>
    localStorage.getItem('havengrid-sidebar') !== 'closed'
  )
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [isMobile, setIsMobile] = useState(() => window.matchMedia(MOBILE_VIEWPORT).matches)
  const sidebar = isMobile ? drawerOpen : desktopSidebar
  const setSidebar = isMobile ? setDrawerOpen : setDesktopSidebar
  const drawerTrigger = useRef<HTMLButtonElement>(null)
  const drawerClose = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const viewport = window.matchMedia(MOBILE_VIEWPORT)
    const handleResize = () => {
      setIsMobile(viewport.matches)
      setDrawerOpen(false)
    }
    if (typeof viewport.addEventListener === 'function') {
      viewport.addEventListener('change', handleResize)
      return () => viewport.removeEventListener('change', handleResize)
    }
    viewport.addListener(handleResize)
    return () => viewport.removeListener(handleResize)
  }, [])

  useEffect(() => {
    localStorage.setItem('havengrid-sidebar', desktopSidebar ? 'open' : 'closed')
  }, [desktopSidebar])

  useEffect(() => {
    if (!isMobile || !drawerOpen) return
    drawerClose.current?.focus()
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('dialog[open]')) {
        setDrawerOpen(false)
        requestAnimationFrame(() => drawerTrigger.current?.focus())
      }
    }
    document.addEventListener('keydown', onEscape)
    return () => document.removeEventListener('keydown', onEscape)
  }, [isMobile, drawerOpen])
  const [theme, setTheme] = useState<'dark' | 'light' | 'system'>(() => {
    const saved = localStorage.getItem('havengrid-theme')
    return saved === 'light' || saved === 'system' ? saved : 'dark'
  })
  const [systemDark, setSystemDark] = useState(() =>
    window.matchMedia('(prefers-color-scheme: dark)').matches
  )
  const dark = theme === 'system' ? systemDark : theme === 'dark'
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const update = () => setSystemDark(media.matches)
    update()
    if (typeof media.addEventListener === 'function') {
      media.addEventListener('change', update)
      return () => media.removeEventListener('change', update)
    }
    media.addListener(update)
    return () => media.removeListener(update)
  }, [])
  useEffect(() => {
    localStorage.setItem('havengrid-theme', theme)
  }, [theme])

  const [selectedMode, setSelectedMode] = useState(() => {
    const savedMode = localStorage.getItem(
      'havengrid-intelligence-mode'
    )

    return intelligenceModes.some(
      mode => mode.id === savedMode
    ) ? savedMode! : 'auto'
  })

  const [modelMenuOpen, setModelMenuOpen] = useState(false)

  const currentMode = intelligenceModes.find(
    mode => mode.id === selectedMode
  ) || intelligenceModes[0]

  useEffect(() => {
    localStorage.setItem(
      'havengrid-intelligence-mode',
      selectedMode
    )
  }, [selectedMode])

  useEffect(() => {
    const closeMenu = (event: MouseEvent) => {
      const target = event.target

      if (
        target instanceof Element &&
        !target.closest('.model-dropdown')
      ) {
        setModelMenuOpen(false)
      }
    }

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setModelMenuOpen(false)
      }
    }

    document.addEventListener('mousedown', closeMenu)
    document.addEventListener('keydown', handleEscape)

    return () => {
      document.removeEventListener('mousedown', closeMenu)
      document.removeEventListener('keydown', handleEscape)
    }
  }, [])

  const [message, setMessage] = useState('')
  
  const [chats, setChats] = useState<Chat[]>(() => account ? [] : loadChats())
  const [activeChatId, setActiveChatId] = useState<string | null>(null)
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [menuChatId, setMenuChatId] = useState<string | null>(null)
  // Close history options without affecting the selected conversation.
  useEffect(() => {
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Element && !event.target.closest('.history-more, .history-menu')) setMenuChatId(null)
    }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setMenuChatId(null) }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [])


  const [settingsOpen, setSettingsOpen] = useState(false)
  const [accountMenuOpen, setAccountMenuOpen] = useState(false)
  const [accountSessions, setAccountSessions] = useState<AccountSessionInfo[]>([])
  const [securityBusy, setSecurityBusy] = useState(false)
  const [securityNotice, setSecurityNotice] = useState('')
  const [libraryOpen, setLibraryOpen] = useState(false)
  const [libraryItems, setLibraryItems] = useState<LibraryFileMeta[]>([])
  const [libraryBusy, setLibraryBusy] = useState(false)
  const [libraryNotice, setLibraryNotice] = useState('')
  const libraryInputRef = useRef<HTMLInputElement>(null)
  const [projectsOpen, setProjectsOpen] = useState(false)
  const [projects, setProjects] = useState<TexoProject[]>(loadProjects)
  const [projectName, setProjectName] = useState('')
  const [projectDescription, setProjectDescription] = useState('')
  const [activeProjectId, setActiveProjectId] = useState<string | null>(() => localStorage.getItem('texogpt-active-project'))
  const activeProject = projects.find(project => project.id === activeProjectId) ?? null
  const [isListening, setIsListening] = useState(false)
  const [speechNotice, setSpeechNotice] = useState('')
  const speechRecognitionRef = useRef<any>(null)
  const [saveLocalHistory, setSaveLocalHistory] = useState(() => localStorage.getItem('texogpt-save-local-history') !== 'false')
  const [fontSize, setFontSize] = useState(() => {
    const n = Number(localStorage.getItem('havengrid-font-size') || 15)
    return [14, 15, 17, 19].includes(n) ? n : 15
  })
  const [responsePreference, setResponsePreference] = useState(() => localStorage.getItem('havengrid-response-preference') || 'balanced')
  const settingsRef = useRef<HTMLDialogElement>(null)
  useEffect(() => { localStorage.setItem('havengrid-font-size', String(fontSize)) }, [fontSize])
  useEffect(() => { localStorage.setItem('havengrid-response-preference', responsePreference) }, [responsePreference])
  useEffect(() => { localStorage.setItem('texogpt-save-local-history', String(saveLocalHistory)) }, [saveLocalHistory])
  useEffect(() => { saveProjects(projects) }, [projects])
  useEffect(() => {
    if (activeProjectId) localStorage.setItem('texogpt-active-project', activeProjectId)
    else localStorage.removeItem('texogpt-active-project')
  }, [activeProjectId])
  useEffect(() => {
    setAccountMenuOpen(false)
    setAccountSessions([])
    setSecurityNotice('')
  }, [account])
  useEffect(() => {
    const closeAccountMenu = (event: PointerEvent) => {
      if (event.target instanceof Element && !event.target.closest('.account-profile')) setAccountMenuOpen(false)
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setAccountMenuOpen(false)
    }
    document.addEventListener('pointerdown', closeAccountMenu)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeAccountMenu)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [])
  useEffect(() => {
    const dialog = settingsRef.current
    if (settingsOpen && dialog && !dialog.open) dialog.showModal()
    if (!settingsOpen && dialog?.open) dialog.close()
  }, [settingsOpen])

  const refreshLibrary = async () => {
    setLibraryBusy(true)
    try { setLibraryItems(await listLibraryFiles()); setLibraryNotice('') }
    catch (error) { setLibraryNotice(error instanceof Error ? error.message : 'Unable to load Library.') }
    finally { setLibraryBusy(false) }
  }

  const openLibrary = () => {
    setLibraryOpen(true)
    void refreshLibrary()
    if (isMobile) setSidebar(false)
  }

  const addFilesToLibrary = async (files: FileList | null) => {
    if (!files?.length) return
    setLibraryBusy(true)
    try {
      await addLibraryFiles(Array.from(files))
      setLibraryItems(await listLibraryFiles())
      setLibraryNotice('Saved to this device.')
    } catch (error) { setLibraryNotice(error instanceof Error ? error.message : 'Unable to save file.') }
    finally { setLibraryBusy(false) }
  }

  const removeLibraryItem = async (id: string) => {
    await deleteLibraryFile(id)
    setLibraryItems(previous => previous.filter(item => item.id !== id))
  }

  const toggleMicrophone = () => {
    if (isListening) { speechRecognitionRef.current?.stop?.(); return }
    const Recognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
    if (!Recognition) {
      setSpeechNotice('Voice input is not supported in this browser. Use Chrome or Edge.')
      window.setTimeout(() => setSpeechNotice(''), 3500)
      return
    }
    const recognition = new Recognition()
    speechRecognitionRef.current = recognition
    recognition.lang = navigator.language || 'en-US'
    const baseMessage = message.trim()
    recognition.interimResults = true
    recognition.continuous = false
    let finalText = ''
    recognition.onstart = () => { setIsListening(true); setSpeechNotice('Listening…') }
    recognition.onresult = (event: any) => {
      let interim = ''
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const transcript = event.results[i][0]?.transcript ?? ''
        if (event.results[i].isFinal) finalText += transcript
        else interim += transcript
      }
      const spoken = `${finalText}${interim}`.trim()
      if (spoken) setMessage(baseMessage ? `${baseMessage} ${spoken}` : spoken)
    }
    recognition.onerror = (event: any) => {
      setSpeechNotice(event?.error === 'not-allowed' ? 'Microphone permission was blocked.' : 'Voice input failed. Please retry.')
    }
    recognition.onend = () => {
      setIsListening(false)
      speechRecognitionRef.current = null
      setSpeechNotice(previous => previous === 'Listening…' ? '' : previous)
    }
    try { recognition.start() } catch { setIsListening(false) }
  }

  const activateDeepResearch = () => {
    setSelectedMode('research')
    setSelectedTool('research')
    setMessage(previous => previous || '')
    if (isMobile) setSidebar(false)
    requestAnimationFrame(() => inputRef.current?.focus())
  }

  const openSettings = (sectionId?: string) => {
    setAccountMenuOpen(false)
    setSettingsOpen(true)
    if (sectionId) window.setTimeout(() => document.getElementById(sectionId)?.scrollIntoView({ block: 'start' }), 30)
  }

  const refreshAccountSessions = async () => {
    if (!account || securityBusy) return
    setSecurityBusy(true)
    setSecurityNotice('')
    try {
      const sessions = await loadAccountSessions(account)
      setAccountSessions(sessions)
      setSecurityNotice(`${sessions.length} active session${sessions.length === 1 ? '' : 's'} found.`)
    } catch (error) {
      setSecurityNotice(error instanceof Error ? error.message : 'Unable to load active sessions.')
    } finally {
      setSecurityBusy(false)
    }
  }

  const logoutCurrentAccount = async () => {
    if (!account || securityBusy) return
    setSecurityBusy(true)
    try { await logoutAccountSession(account) } catch { /* local logout still proceeds */ }
    finally { setSecurityBusy(false); onAccount(null) }
  }

  const logoutEverywhere = async () => {
    if (!account || securityBusy) return
    if (!window.confirm('Log out TexoGPT on all active devices?')) return
    setSecurityBusy(true)
    setSecurityNotice('')
    try {
      await logoutAllAccountSessions(account)
      onAccount(null)
    } catch (error) {
      setSecurityNotice(error instanceof Error ? error.message : 'Unable to log out all devices.')
    } finally {
      setSecurityBusy(false)
    }
  }

  const exportHistory = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(chats, null, 2)], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'havengrid-chat-history.json'
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  const clearHistory = () => {
    if (!window.confirm('Permanently delete all local chat history?')) return
    if (streamController.current) { streamController.current.abort(); streamController.current = null; setStream(null) }
    setFailures({})
    setCompletedResponses({})
    setFileAttachments({})
    setStoppedResponses({})
    setVersions({})
    setVersionIndex({})
    setChats([])
    if (!account) saveChats([])
    setFeedback({})
    setFeedbackDraft(null)
    setFeedbackNotice('')
    setMessageMetadata({})
    setActiveChatId(null)
    setMessage('')
    setMenuChatId(null)
  }

  const activeChat = chats.find(
    chat => chat.id === activeChatId
  )

  const messages = activeChat?.messages ?? []
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const conversationRef = useRef<HTMLDivElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [attachments, setAttachments] = useState<File[]>([])
  const [fileAttachments, setFileAttachments] = useState<Record<string, File[]>>({})
  const [attachmentError, setAttachmentError] = useState('')
  const [toolsOpen, setToolsOpen] = useState(false)
  const [selectedTool, setSelectedTool] = useState<string | null>(null)
  const [webSearch, setWebSearch] = useState(false)
  const [showScrollBottom, setShowScrollBottom] = useState(false)
  const [copied, setCopied] = useState('')
  const [feedback, setFeedback] = useState(() => account ? {} : loadFeedback())
  const [feedbackDraft, setFeedbackDraft] = useState<{ key: string; rating: string; reason: string; comment: string } | null>(null)
  const [feedbackNotice, setFeedbackNotice] = useState('')
  useEffect(() => { if (account) return; try { localStorage.setItem(FEEDBACK_KEY, JSON.stringify(feedback)) } catch { setFeedbackNotice('Feedback could not be saved locally.') } }, [feedback])
  const [editingIndex, setEditingIndex] = useState<number | null>(null)
  const [editingText, setEditingText] = useState('')
  const [messageMetadata, setMessageMetadata] = useState<Record<string, MessageMetadata>>({})
  const [stream, setStream] = useState<{ id: string; content: string } | null>(null)
  const [failures, setFailures] = useState<Record<string, { content: string; message: string }>>({})
  const [completedResponses, setCompletedResponses] = useState<Record<string, string>>({})
  const [stoppedResponses, setStoppedResponses] = useState<Record<string, string>>({})
  const [versions, setVersions] = useState<Record<string, { content: string; stopped: boolean }[]>>({})
  const [versionIndex, setVersionIndex] = useState<Record<string, number>>({})
  const stopStream = () => streamController.current?.abort()
  const streamController = useRef<AbortController | null>(null)
  useEffect(() => () => streamController.current?.abort(), [])
  const startFileAnalysis = async (id: string, text: string, files: File[], regenerate = false) => {
    if (streamController.current) return
    const controller = new AbortController()
    streamController.current = controller
    setStream({ id, content: '' })
    let content = ''
    let failed = false
    setFailures(previous => { const next = { ...previous }; delete next[id]; return next })
    try {
      const project = projects.find(item => item.id === (chats.find(chat => id.startsWith(`${chat.id}-`))?.projectId ?? activeProjectId))
      const prompt = project?.description ? `[Project: ${project.name}]\nProject context: ${project.description}\n\n${text}` : text
      const result = await analyzeFiles(prompt, files, controller.signal)
      if (controller.signal.aborted || streamController.current !== controller) return
      content = result.content
      setStream({ id, content })
    } catch (error) {
      if (!controller.signal.aborted) {
        failed = true
        if (streamController.current === controller) {
          setFailures(previous => ({ ...previous, [id]: { content, message: error instanceof Error ? error.message : 'File analysis failed. Please retry.' } }))
        }
      }
    } finally {
      if (streamController.current === controller) {
        if (!failed && regenerate) {
          setVersions(previous => ({ ...previous, [id]: [...(previous[id] ?? []), { content, stopped: controller.signal.aborted }] }))
        } else if (!failed && controller.signal.aborted) {
          setStoppedResponses(previous => ({ ...previous, [id]: content }))
        } else if (!failed) {
          setCompletedResponses(previous => ({ ...previous, [id]: content }))
          setStoppedResponses(previous => { const next = { ...previous }; delete next[id]; return next })
        }
        streamController.current = null
        setStream(null)
      }
    }
  }
  const startStream = async (id: string, text: string, regenerate = false, filesOverride?: File[]) => {
    const turnFiles = filesOverride ?? fileAttachments[id]
    if (turnFiles?.length) { await startFileAnalysis(id, text, turnFiles, regenerate); return }
    const separator = id.lastIndexOf('-')
    const conversationId = id.slice(0, separator)
    const index = Number(id.slice(separator + 1))
    const prior = chats.find(chat => chat.id === conversationId)
    const history = buildChatTurns(conversationId, prior?.messages.slice(0, index) ?? [], messageMetadata).map(turn => {
      if (failures[turn.id]) return { ...turn, assistant: { ...turn.assistant, content: "", status: "error" as const } }
      const alternatives = versions[turn.id]
      const selected = alternatives?.[Math.min(versionIndex[turn.id] ?? alternatives.length - 1, alternatives.length - 1)]
      if (selected) return { ...turn, assistant: { ...turn.assistant, content: selected.content, status: selected.stopped ? 'stopped' as const : 'completed' as const } }
      if (Object.prototype.hasOwnProperty.call(stoppedResponses, turn.id)) return { ...turn, assistant: { ...turn.assistant, content: stoppedResponses[turn.id], status: 'stopped' as const } }
      if (Object.prototype.hasOwnProperty.call(completedResponses, turn.id)) return { ...turn, assistant: { ...turn.assistant, content: completedResponses[turn.id], status: "completed" as const } }
      return turn
    })
    const project = projects.find(item => item.id === (prior?.projectId ?? activeProjectId))
    const promptForModel = project?.description ? `[Project: ${project.name}]\nProject context: ${project.description}\n\nUser message: ${text}` : text
    const request = buildContextRequest({ conversationId, mode: selectedMode, responsePreference, webSearch, tool: selectedTool }, history, promptForModel)
    if (streamController.current) return
    const controller = new AbortController()
    streamController.current = controller
    setStream({ id, content: '' })
    let content = ''
    let failed = false
    setFailures(previous => { const next = { ...previous }; delete next[id]; return next })
    try {
      for await (const chunk of backendChatProvider.stream(request, controller.signal)) {
        if (controller.signal.aborted || streamController.current !== controller) break
        content += chunk
        setStream({ id, content })
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        failed = true
        if (streamController.current === controller) setFailures(previous => ({ ...previous, [id]: { content, message: error instanceof Error ? error.message : "Response generation failed. Please retry." } }))
      }
    } finally {
      if (streamController.current === controller) {
        if (!failed && regenerate) {
          setVersions(previous => ({ ...previous, [id]: [...(previous[id] ?? []), { content, stopped: controller.signal.aborted }] }))
        } else if (!failed && controller.signal.aborted) setStoppedResponses(previous => ({ ...previous, [id]: content }))
        else if (!failed) {
          setCompletedResponses(previous => ({ ...previous, [id]: content }))
          setStoppedResponses(previous => { const next = { ...previous }; delete next[id]; return next })
        }
        streamController.current = null
        setStream(null)
      }
    }
  }
  useEffect(() => {
    if (stream && !showScrollBottom && stream.id.startsWith(`${activeChatId}-`)) {
      const el = conversationRef.current
      if (el) el.scrollTop = el.scrollHeight
    }
  }, [stream, activeChatId, showScrollBottom])
  const chatTurns = useMemo(() => buildChatTurns(activeChat?.id ?? '', activeChat?.messages ?? [], messageMetadata), [activeChat, messageMetadata])
  // Phase 2 Step 7: track the visible viewport while a mobile keyboard is open.
  const appRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const viewport = window.visualViewport
    const app = appRef.current
    if (!viewport || !app) return
    const update = () => {
      const editing = document.activeElement instanceof HTMLTextAreaElement || document.activeElement instanceof HTMLInputElement
      const keyboard = editing && window.matchMedia('(pointer: coarse)').matches && viewport.scale === 1 && window.innerHeight - viewport.height > 100
      if (keyboard) app.style.setProperty('--hg-visible-height', `${Math.round(viewport.height)}px`)
      else app.style.removeProperty('--hg-visible-height')
      app.classList.toggle('hg-keyboard-open', keyboard)
    }
    let frame = 0
    const schedule = () => {
      if (frame) return
      frame = requestAnimationFrame(() => { frame = 0; update() })
    }
    viewport.addEventListener('resize', schedule)
    window.addEventListener('resize', schedule)
    document.addEventListener('focusin', schedule)
    document.addEventListener('focusout', schedule)
    update()
    return () => {
      if (frame) cancelAnimationFrame(frame)
      viewport.removeEventListener('resize', schedule)
      window.removeEventListener('resize', schedule)
      document.removeEventListener('focusin', schedule)
      document.removeEventListener('focusout', schedule)
      app.style.removeProperty('--hg-visible-height')
      app.classList.remove('hg-keyboard-open')
    }
  }, [])
  useEffect(() => {
    const el = inputRef.current
    if (!el) return
    const resize = () => {
      el.style.height = 'auto'
      const style = window.getComputedStyle(el)
      const max = Math.min(180, parseFloat(style.maxHeight) || 180)
      const height = el.scrollHeight + (parseFloat(style.borderTopWidth) || 0) + (parseFloat(style.borderBottomWidth) || 0)
      el.style.height = `${Math.min(height, max)}px`
      el.style.overflowY = height > max ? 'auto' : 'hidden'
    }
    let frame = 0
    const schedule = () => {
      if (frame) return
      frame = requestAnimationFrame(() => { frame = 0; resize() })
    }
    resize()
    window.addEventListener('resize', schedule)
    window.visualViewport?.addEventListener('resize', schedule)
    return () => {
      if (frame) cancelAnimationFrame(frame)
      window.removeEventListener('resize', schedule)
      window.visualViewport?.removeEventListener('resize', schedule)
    }
  }, [message, activeChatId])
  useEffect(() => {
    const el = conversationRef.current
    if (el) el.scrollTop = el.scrollHeight
    setShowScrollBottom(false)
    setEditingIndex(null)
  }, [activeChatId, messages.length])
  useEffect(() => {
    setAttachments([]); setAttachmentError(''); setToolsOpen(false)
  }, [activeChatId])
  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (e.target instanceof Element && !e.target.closest('.tools-wrapper')) setToolsOpen(false)
    }
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') setToolsOpen(false) }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', escape) }
  }, [])
  const addAttachments = (incoming: File[]) => {
    const allowed = new Set(['pdf', 'docx', 'txt', 'md', 'csv', 'png', 'jpg', 'jpeg', 'webp'])
    const unsupported = incoming.find(file => !allowed.has(file.name.split('.').pop()?.toLowerCase() ?? ''))
    if (unsupported) { setAttachmentError(`Unsupported file: ${unsupported.name}. Use PDF, DOCX, TXT, MD, CSV, PNG, JPG/JPEG or WEBP.`); return false }
    if (incoming.some(f => f.size > 10 * 1024 * 1024)) { setAttachmentError('Maximum 10 MB per file.'); return false }
    if (attachments.length + incoming.length > 5) { setAttachmentError('Maximum 5 files at once.'); return false }
    const total = [...attachments, ...incoming].reduce((sum, file) => sum + file.size, 0)
    if (total > 15 * 1024 * 1024) { setAttachmentError('Maximum 15 MB total attachments.'); return false }
    setAttachmentError(''); setAttachments(prev => [...prev, ...incoming]); return true
  }
  const handleFiles = (files: FileList | null) => { if (files) addAttachments(Array.from(files)) }
  const copyMessage = async (text: string, id: string) => {
    try { await copyText(text); setCopied(id); window.setTimeout(() => setCopied(prev => prev === id ? '' : prev), 1800) }
    catch { window.alert('Unable to copy message.') }
  }
  const rate = (key: string, rating: string) => {
    setFeedbackNotice('')
    if (feedback[key]?.rating === rating) { setFeedback(prev => { const next = { ...prev }; delete next[key]; return next }); setFeedbackDraft(null); return }
    setFeedbackDraft({ key, rating, reason: '', comment: '' })
  }
  const submitFeedback = () => {
    if (!feedbackDraft) return
    const { key, rating, reason, comment } = feedbackDraft
    setFeedback(prev => ({ ...prev, [key]: { rating, reason, comment: comment.trim(), updatedAt: Date.now() } }))
    setFeedbackDraft(null)
    setFeedbackNotice('Feedback recorded on this device.')
  }
  const saveEdit = () => {
    const text = editingText.trim()
    if (!activeChat || editingIndex === null || !text || streamController.current) return
    const index = editingIndex
    if (index < 0 || index >= activeChat.messages.length) return
    if (text === activeChat.messages[index]) { setEditingIndex(null); return }
    const turnId = `${activeChat.id}-${index}`
    setChats(prev => prev.map(chat => chat.id === activeChat.id ? { ...chat, messages: chat.messages.map((old, i) => i === index ? text : old), updatedAt: Date.now() } : chat))
    setFailures(previous => { const next = { ...previous }; delete next[turnId]; return next })
    setCompletedResponses(previous => { const next = { ...previous }; delete next[turnId]; return next })
    setVersions(previous => { const next = { ...previous }; delete next[turnId]; return next })
    setVersionIndex(previous => { const next = { ...previous }; delete next[turnId]; return next })
    setStoppedResponses(previous => { const next = { ...previous }; delete next[turnId]; return next })
    setFeedback(previous => Object.fromEntries(Object.entries(previous).filter(([key]) => !key.startsWith(`${turnId}:`))))
    setFeedbackDraft(null)
    setMessageMetadata(previous => ({ ...previous, [turnId]: { ...(previous[turnId] ?? { createdAt: Date.now(), mode: selectedMode }), editedAt: Date.now() } }))
    setEditingIndex(null)
    setEditingText('')
    void startStream(turnId, text)
  }

  useEffect(() => {
    if (!account && saveLocalHistory) saveChats(chats)
  }, [chats, account, saveLocalHistory])

  const filteredChats = useMemo(() => {
    const query = searchQuery.toLowerCase().trim()
    return chats.filter(chat => (!activeProjectId || chat.projectId === activeProjectId) && (!query || chat.title.toLowerCase().includes(query) ||
      chat.messages.some(text => text.toLowerCase().includes(query))))
      .sort((a, b) => b.updatedAt - a.updatedAt)
  }, [chats, searchQuery, activeProjectId])

    const sendMessage = () => {
    const outgoingFiles = [...attachments]
    const text = message.trim() || (outgoingFiles.length ? 'Read and explain the attached file(s).' : '')

    if (!text || streamController.current) return

    if (!activeChat) {
      const chat = createChat(activeProjectId ?? undefined)
      const turnId = `${chat.id}-0`

      chat.title = generateTitle(text)
      chat.messages = [text]
      setMessageMetadata(previous => ({ ...previous, [turnId]: { createdAt: Date.now(), mode: selectedMode } }))
      if (outgoingFiles.length) setFileAttachments(previous => ({ ...previous, [turnId]: outgoingFiles }))

      setChats(previous => [chat, ...previous])
      setActiveChatId(chat.id)
      void startStream(turnId, text, false, outgoingFiles)
    } else {
      const turnId = `${activeChat.id}-${activeChat.messages.length}`
      if (outgoingFiles.length) setFileAttachments(previous => ({ ...previous, [turnId]: outgoingFiles }))
      void startStream(turnId, text, false, outgoingFiles)
      setMessageMetadata(previous => ({ ...previous, [turnId]: { createdAt: Date.now(), mode: selectedMode } }))
      setChats(previous =>
        previous.map(chat =>
          chat.id === activeChatId
            ? {
                ...chat,
                messages: [...chat.messages, text],
                updatedAt: Date.now()
              }
            : chat
        )
      )
    }

    setMessage('')
    setAttachments([])
    setAttachmentError('')
    requestAnimationFrame(() => inputRef.current?.focus())
  }

  const newChat = () => {
    setActiveChatId(null)
    setMessage('')
    setMenuChatId(null)
  }

  const openChat = (id: string) => {
    const target = chats.find(chat => chat.id === id)
    if (target?.projectId) setActiveProjectId(target.projectId)
    setActiveChatId(id)
    setMessage('')
    setMenuChatId(null)

    if (isMobile) {
      setSidebar(false)
    }
  }

  const renameChat = (id: string) => {
    const chat = chats.find(item => item.id === id)

    if (!chat) return

    const title = window.prompt(
      'Rename conversation',
      chat.title
    )

    if (title?.trim()) {
      setChats(previous =>
        previous.map(item =>
          item.id === id
            ? { ...item, title: title.trim() }
            : item
        )
      )
    }

    setMenuChatId(null)
  }

  const deleteChat = (id: string) => {
    if (!window.confirm('Delete this conversation?')) {
      return
    }

    if (stream?.id.startsWith(`${id}-`)) { streamController.current?.abort(); streamController.current = null; setStream(null) }
    setFeedback(previous => Object.fromEntries(Object.entries(previous).filter(([key]) => !key.startsWith(`${id}-`))))
    setFeedbackDraft(null)
    setFailures(previous => Object.fromEntries(Object.entries(previous).filter(([key]) => !key.startsWith(`${id}-`))))
    setCompletedResponses(previous => Object.fromEntries(Object.entries(previous).filter(([key]) => !key.startsWith(`${id}-`))))
    setFileAttachments(previous => Object.fromEntries(Object.entries(previous).filter(([key]) => !key.startsWith(`${id}-`))))
    setVersions(previous => Object.fromEntries(Object.entries(previous).filter(([key]) => !key.startsWith(`${id}-`))))
    setVersionIndex(previous => Object.fromEntries(Object.entries(previous).filter(([key]) => !key.startsWith(`${id}-`))))
    setStoppedResponses(previous => Object.fromEntries(Object.entries(previous).filter(([key]) => !key.startsWith(`${id}-`))))
    setChats(previous =>
      previous.filter(chat => chat.id !== id)
    )

    setMessageMetadata(previous => Object.fromEntries(Object.entries(previous).filter(([key]) => !key.startsWith(`${id}-`))))

    if (activeChatId === id) {
      setActiveChatId(null)
      setMessage('')
    }

    setMenuChatId(null)
  }


  return (
    <div ref={appRef} className={`app ${dark ? 'dark' : 'light'}`} style={{ '--chat-font-size': `${fontSize}px` } as React.CSSProperties}>
      <dialog ref={settingsRef} className="hg-settings" onClose={() => setSettingsOpen(false)} aria-labelledby="hg-settings-title">
        <header><h2 id="hg-settings-title">Settings</h2><button aria-label="Close settings" onClick={() => setSettingsOpen(false)}><X size={22}/></button></header>
        <div className="hg-settings-body">
          <section id="hg-account-section" className="hg-settings-section">
            <h3>Account</h3>
            {account ? <div className="hg-account-summary"><div className="avatar">{account.name.charAt(0).toUpperCase()}</div><div><strong>{account.name}</strong><small>{account.email}</small></div></div> : <p>You are using TexoGPT as a guest. Log in to manage account security and sessions.</p>}
          </section>
          <section className="hg-settings-section">
            <h3>General</h3>
            <label>Intelligence mode<select value={selectedMode} onChange={e => setSelectedMode(e.target.value)}>{intelligenceModes.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
          </section>
          <section className="hg-settings-section">
            <h3>Appearance</h3>
            <label>Theme<select value={theme} onChange={e => setTheme(e.target.value as 'dark' | 'light' | 'system')}><option value="light">Light</option><option value="dark">Dark</option><option value="system">System</option></select></label>
            <label>Chat font size<select value={fontSize} onChange={e => setFontSize(Number(e.target.value))}>{[14,15,17,19].map(n => <option key={n} value={n}>{n} px</option>)}</select></label>
          </section>
          <section className="hg-settings-section">
            <h3>Personalization</h3>
            <label>Response preference<select value={responsePreference} onChange={e => setResponsePreference(e.target.value)}><option value="concise">Concise</option><option value="balanced">Balanced</option><option value="detailed">Detailed</option></select></label>
            <p>Response preference is saved locally; AI integration is pending.</p>
          </section>
          <section id="hg-privacy-section" className="hg-settings-section">
            <h3>Privacy &amp; data</h3>
            {!account && <label className="hg-toggle-row"><span><strong>Save chat history</strong><small>Store guest conversations in this browser.</small></span><input type="checkbox" checked={saveLocalHistory} onChange={e => setSaveLocalHistory(e.target.checked)} /></label>}
            <div className="hg-settings-actions"><button onClick={exportHistory}><Database size={15}/> Export chat history</button><button className="hg-danger" onClick={clearHistory}><Trash2 size={15}/> Clear chat history</button></div>
            <p>{account ? 'Account data is handled through the authenticated backend. ' : 'Guest history and preferences are stored only in this browser when history saving is enabled. '}Exported history may contain personal information.</p>
          </section>
          <section id="hg-security-section" className="hg-settings-section hg-security-section">
            <h3>Security</h3>
            {account ? <>
              <div className="hg-security-row"><span><ShieldCheck size={18}/><span><strong>Active sessions</strong><small>Review devices currently signed in to this account.</small></span></span><button disabled={securityBusy} onClick={refreshAccountSessions}>{securityBusy ? 'Checking…' : 'View sessions'}</button></div>
              {accountSessions.length > 0 && <div className="hg-session-list">{accountSessions.map(session => <div className="hg-session-item" key={session.id}><Smartphone size={17}/><div><strong>{session.device_name || 'TexoGPT session'}{session.is_current ? ' · Current' : ''}</strong><small>Last used {new Date(session.last_used_at).toLocaleString()}</small></div></div>)}</div>}
              <div className="hg-security-row"><span><KeyRound size={18}/><span><strong>Change password</strong><small>Available after the production account API is added.</small></span></span><button disabled>Coming later</button></div>
              <div className="hg-security-row"><span><LogOut size={18}/><span><strong>Log out all devices</strong><small>Revoke every active TexoGPT login session.</small></span></span><button className="hg-danger" disabled={securityBusy} onClick={logoutEverywhere}>Log out all</button></div>
              <div className="hg-security-row"><span><Trash2 size={18}/><span><strong>Delete account</strong><small>Available after the production account API is added.</small></span></span><button className="hg-danger" disabled>Coming later</button></div>
              {securityNotice && <p role="status" className="hg-security-notice">{securityNotice}</p>}
            </> : <p>Log in to review active sessions and account security controls.</p>}
          </section>
          <section className="hg-settings-section"><h3>About</h3><p>TexoGPT Version 1.0 · GUI and backend shell · AI engine not connected.</p></section>
        </div>
      </dialog>

      {libraryOpen && <div className="feature-modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setLibraryOpen(false) }}>
        <section className="feature-modal" role="dialog" aria-modal="true" aria-labelledby="library-title">
          <header><div><h2 id="library-title">Library</h2><p>Files saved locally on this device. Attach any saved file to a chat.</p></div><button className="icon-button" aria-label="Close Library" onClick={() => setLibraryOpen(false)}><X size={20}/></button></header>
          <input ref={libraryInputRef} type="file" multiple hidden accept=".pdf,.docx,.txt,.md,.csv,.png,.jpg,.jpeg,.webp" onChange={event => { void addFilesToLibrary(event.target.files); event.target.value = '' }}/>
          <div className="feature-modal-actions"><button className="feature-primary" disabled={libraryBusy} onClick={() => libraryInputRef.current?.click()}><Plus size={17}/> Add files</button><span>{libraryItems.length} saved</span></div>
          {libraryNotice && <p className="feature-notice" role="status">{libraryNotice}</p>}
          <div className="library-list">{libraryBusy && !libraryItems.length ? <p>Loading Library…</p> : libraryItems.length ? libraryItems.map(item => <div className="library-row" key={item.id}><FileText size={21}/><div><strong>{item.name}</strong><small>{item.size < 1048576 ? `${(item.size/1024).toFixed(1)} KB` : `${(item.size/1048576).toFixed(1)} MB`} · saved {new Date(item.addedAt).toLocaleDateString()}</small></div><button onClick={async () => { try { const file = await getLibraryFile(item.id); if (addAttachments([file])) { setLibraryOpen(false); requestAnimationFrame(() => inputRef.current?.focus()) } } catch (error) { setLibraryNotice(error instanceof Error ? error.message : 'Unable to attach file.') } }}>Attach</button><button className="icon-button feature-delete" aria-label={`Delete ${item.name}`} onClick={() => void removeLibraryItem(item.id)}><Trash2 size={16}/></button></div>) : <div className="feature-empty"><Library size={34}/><strong>Your Library is empty</strong><span>Add a file once, then reuse it in future chats.</span></div>}</div>
        </section>
      </div>}

      {projectsOpen && <div className="feature-modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setProjectsOpen(false) }}>
        <section className="feature-modal" role="dialog" aria-modal="true" aria-labelledby="projects-title">
          <header><div><h2 id="projects-title">Projects</h2><p>Group chats and give TexoGPT a persistent project context.</p></div><button className="icon-button" aria-label="Close Projects" onClick={() => setProjectsOpen(false)}><X size={20}/></button></header>
          <div className="project-create"><input placeholder="Project name" maxLength={80} value={projectName} onChange={event => setProjectName(event.target.value)}/><textarea placeholder="Optional project context or goal" maxLength={1000} rows={3} value={projectDescription} onChange={event => setProjectDescription(event.target.value)}/><button className="feature-primary" disabled={!projectName.trim()} onClick={() => { const project = createProject(projectName, projectDescription); setProjects(previous => [project, ...previous]); setActiveProjectId(project.id); setProjectName(''); setProjectDescription('') }}><FolderPlus size={17}/> Create project</button></div>
          {activeProject && <div className="active-project-card"><div><strong>Active: {activeProject.name}</strong><small>{activeProject.description || 'No project description.'}</small></div><button onClick={() => setActiveProjectId(null)}>Use all chats</button></div>}
          <div className="project-list">{projects.length ? projects.map(project => <div className={`project-row ${activeProjectId === project.id ? 'active' : ''}`} key={project.id}><FolderOpen size={20}/><div><strong>{project.name}</strong><small>{project.description || 'No description'}</small></div><button onClick={() => { setActiveProjectId(project.id); setProjectsOpen(false); newChat() }}>{activeProjectId === project.id ? 'Active' : 'Open'}</button><button className="icon-button feature-delete" aria-label={`Delete ${project.name}`} onClick={() => { if (!window.confirm(`Delete project "${project.name}"? Chats will remain in history.`)) return; setProjects(previous => previous.filter(item => item.id !== project.id)); if (activeProjectId === project.id) setActiveProjectId(null) }}><Trash2 size={16}/></button></div>) : <div className="feature-empty"><FolderOpen size={34}/><strong>No projects yet</strong><span>Create a project for a topic, course, app, or research task.</span></div>}</div>
        </section>
      </div>}

      {isMobile && sidebar && (
        <div
          className="sidebar-overlay"
          aria-hidden="true"
          onClick={() => { setSidebar(false); requestAnimationFrame(() => drawerTrigger.current?.focus()) }}
        />
      )}

      {(!isMobile || sidebar) && (
        <aside
          id="havengrid-navigation"
          aria-label="Main navigation"
          className={`sidebar ${sidebar ? 'expanded' : 'collapsed'}`}
        >
          <div className="brand">
            <Logo />
            <div className="brand-text">
              <strong>TexoGPT</strong>
              <small>Version 1.0</small>
            </div>
            <button
              className="icon-button"
              ref={drawerClose}
              aria-label={sidebar ? "Close sidebar" : "Expand sidebar"}
              aria-expanded={sidebar}
              onClick={() => { setSidebar(previous => !previous); if (isMobile) requestAnimationFrame(() => drawerTrigger.current?.focus()) }}
            >
              <PanelLeft size={19} />
            </button>
          </div>

          <button
            className="new-chat"
            onClick={() => {
              newChat()
              if (isMobile) setSidebar(false)
            }}
            title="New chat"
            aria-label="New chat"
          >
            <Plus size={19} />
            <span>New chat</span>
          </button>

          <nav className="navigation">
            <button
              title="Search chats"
              aria-label="Search chats"
              onClick={() => {
                setSidebar(true)
                setSearchOpen(previous => !previous)
                setSearchQuery('')
              }}
            >
              <Search size={18} />
              <span>Search chats</span>
            </button>


            <button title="Library" aria-label="Library" onClick={openLibrary}>
              <Library size={18} />
              <span>Library</span>
            </button>

            <button title="Deep Research" aria-label="Deep Research" onClick={activateDeepResearch}>
              <Globe size={18} />
              <span>Deep Research</span>
            </button>

            <button title="Projects" aria-label="Projects" onClick={() => { setProjectsOpen(true); if (isMobile) setSidebar(false) }}>
              <FolderOpen size={18} />
              <span>Projects</span>
            </button>
          </nav>

          {activeProject && <div className="sidebar-project"><FolderOpen size={15}/><button title={`Active project: ${activeProject.name}`} onClick={() => setProjectsOpen(true)}>{activeProject.name}</button><button aria-label="Leave project" onClick={() => setActiveProjectId(null)}><X size={14}/></button></div>}

          <div className="history">

            {searchOpen && (
              <div className="chat-search">
                <Search size={16} />

                <input
                  autoFocus
                  placeholder="Search conversations..."
                  value={searchQuery}
                  onChange={event =>
                    setSearchQuery(event.target.value)
                  }
                />

                <button
                  aria-label="Close search"
                  onClick={() => {
                    setSearchOpen(false)
                    setSearchQuery('')
                  }}
                >
                  <X size={16} />
                </button>
              </div>
            )}

            {filteredChats.length === 0 && (
              <p>
                {searchQuery
                  ? 'No matching conversations'
                  : 'No conversations yet'}
              </p>
            )}

            {['Today', 'Yesterday', 'Earlier'].map(group => {
              const groupChats = filteredChats.filter(
                chat => getDateGroup(chat.updatedAt) === group
              )

              if (!groupChats.length) return null

              return (
                <div className="history-group" key={group}>

                  <h4>{group}</h4>

                  {groupChats.map(chat => (
                    <div
                      key={chat.id}
                      className={`history-item ${
                        activeChatId === chat.id
                          ? 'selected'
                          : ''
                      }`}
                    >

                      <button
                        className="history-title"
                        title={chat.title}
                        onClick={() => openChat(chat.id)}
                      >
                        {chat.title}
                      </button>

                      <button
                        className="history-more"
                        title="Conversation options"
                        aria-label="Conversation options"
                        aria-expanded={menuChatId === chat.id}
                        onClick={() =>
                          setMenuChatId(previous =>
                            previous === chat.id
                              ? null
                              : chat.id
                          )
                        }
                      >
                        <Ellipsis size={17} />
                      </button>

                      {menuChatId === chat.id && (
                        <div className="history-menu">

                          <button onClick={() => renameChat(chat.id)}>
                            <Pencil size={15} />
                            Rename
                          </button>

                          <button
                            className="delete-option"
                            onClick={() => deleteChat(chat.id)}
                          >
                            <Trash2 size={15} />
                            Delete
                          </button>

                        </div>
                      )}

                    </div>
                  ))}

                </div>
              )
            })}

          </div>
          <div className="profile account-profile">
            <button className="profile-main" aria-label="Open account menu" aria-expanded={accountMenuOpen} onClick={() => setAccountMenuOpen(open => !open)}>
              <div className="avatar">{account ? account.name.charAt(0).toUpperCase() : "G"}</div>
              <div className="profile-text"><strong>{account?.name || "Guest"}</strong><small>{account?.email || "TexoGPT Free"}</small></div>
              <ChevronDown size={16} className={accountMenuOpen ? 'dropdown-arrow rotated' : 'dropdown-arrow'} />
            </button>
            <button className="icon-button" aria-label="Settings" onClick={() => openSettings()}><Settings size={19} /></button>
            {accountMenuOpen && <div className="account-menu" role="menu">
              <div className="account-menu-header"><div className="avatar">{account ? account.name.charAt(0).toUpperCase() : "G"}</div><div><strong>{account?.name || 'Guest'}</strong><small>{account?.email || 'Not signed in'}</small></div></div>
              <button role="menuitem" onClick={() => openSettings('hg-account-section')}><UserRound size={17}/><span>My profile</span></button>
              <button role="menuitem" onClick={() => openSettings()}><Settings size={17}/><span>Settings</span></button>
              <button role="menuitem" onClick={() => openSettings('hg-privacy-section')}><Database size={17}/><span>Privacy &amp; data</span></button>
              <button role="menuitem" onClick={() => { openSettings('hg-security-section'); if (account) void refreshAccountSessions() }}><ShieldCheck size={17}/><span>Security &amp; sessions</span></button>
              {account ? <button role="menuitem" className="account-menu-danger" disabled={securityBusy} onClick={() => void logoutCurrentAccount()}><LogOut size={17}/><span>Log out</span></button> : <div className="account-menu-note">Use Log in or Sign up at the top-right to create a secure account session.</div>}
            </div>}
          </div>
        </aside>
      )}

      <main className="main">
        <header className="topbar">
          <div className="topbar-left">
            {isMobile && !sidebar && (
              <button
                className="icon-button"
                ref={drawerTrigger}
                aria-label="Open sidebar"
                aria-expanded={false}
                onClick={() => setSidebar(true)}
              >
                <PanelLeft size={22} />
              </button>
            )}
            <div className="model-dropdown">

              <button
                className="model-selector"
                aria-label="Select intelligence mode"
                aria-expanded={modelMenuOpen}
                onClick={() =>
                  setModelMenuOpen(previous => !previous)
                }
              >
                <div className="model-label">
                  <span>TexoGPT 1.0</span>
                  <small>{currentMode.name}</small>
                </div>

                <ChevronDown
                  size={17}
                  className={
                    modelMenuOpen ? 'dropdown-arrow rotated'
                    : 'dropdown-arrow'
                  }
                />
              </button>

              {modelMenuOpen && (
                <div className="model-menu">

                  <div className="model-menu-header">
                    <strong>Intelligence modes</strong>
                    <small>Choose how TexoGPT responds</small>
                  </div>

                  {intelligenceModes.map(mode => {
                    const ModeIcon = mode.icon

                    return (
                      <button
                        key={mode.id}
                        className={`model-option ${
                          selectedMode === mode.id
                            ? 'selected-mode'
                            : ''
                        }`}
                        onClick={() => {
                          setSelectedMode(mode.id)
                          setModelMenuOpen(false)
                        }}
                      >
                        <div className="model-option-icon">
                          <ModeIcon size={21} />
                        </div>

                        <div className="model-option-text">
                          <strong>{mode.name}</strong>
                          <small>{mode.description}</small>
                        </div>

                        {selectedMode === mode.id && (
                          <Check
                            size={18}
                            className="model-check"
                          />
                        )}

                      </button>
                    )
                  })}

                  <div className="model-menu-footer">
                    TexoGPT · Version 1.0
                  </div>

                </div>
              )}

            </div>
          </div>

          <div className="texo-top-actions"><AccountControls account={account} onAccount={onAccount}/><div className="theme-control">
            {theme === 'system' ? <Monitor size={19} /> : dark ? <Moon size={19} /> : <Sun size={19} />}
            <select aria-label="Appearance theme" value={theme}
              onChange={event => setTheme(event.target.value as 'dark' | 'light' | 'system')}>
              <option value="light">Light</option>
              <option value="dark">Dark</option>
              <option value="system">System</option>
            </select>
          </div></div>
        </header>

        <section className={`workspace ${messages.length ? 'active-chat' : ''}`}>

          {messages.length === 0 ? (
            <div className="welcome">
              <div className="welcome-logo"><Logo /></div>
              <h1>How can I help you today?</h1>
              <p>Your intelligent companion for learning and creating.</p>
            </div>
          ) : (
            <div className="conversation-container">
              {feedbackNotice && <div className="hg-feedback-notice" role="status">{feedbackNotice}<button aria-label="Dismiss feedback notice" onClick={() => setFeedbackNotice('')}><X size={14}/></button></div>}
              <div className="conversation" ref={conversationRef} onScroll={() => { const el = conversationRef.current; if (el) setShowScrollBottom(el.scrollHeight - el.scrollTop - el.clientHeight > 100) }}>
                {chatTurns.map(({ id, user, assistant }, index) => {
                  const text = user.content
                  const streaming = stream?.id === id
                  const originalStopped = Object.prototype.hasOwnProperty.call(stoppedResponses, id)
                  const alternatives = versions[id] ?? [{ content: originalStopped ? stoppedResponses[id] : (completedResponses[id] ?? assistant.content), stopped: originalStopped }]
                  const selected = Math.min(versionIndex[id] ?? alternatives.length - 1, alternatives.length - 1)
                  const stopped = alternatives[selected].stopped
                  const failure = failures[id]
                  const response = streaming ? stream.content : failure ? failure.content : alternatives[selected].content
                  const retry = () => { if (streamController.current) return; if (versions[id]) { setVersionIndex(previous => ({ ...previous, [id]: alternatives.length })); void startStream(id, text, true) } else void startStream(id, text) }
                  const feedbackKey = `${id}:${selected}:${encodeURIComponent(response)}`
                  const regenerate = () => {
                    if (streamController.current) return
                    setVersions(previous => ({ ...previous, [id]: alternatives }))
                    setVersionIndex(previous => ({ ...previous, [id]: alternatives.length }))
                    void startStream(id, text, true)
                  }
                  return <div className="message-group" key={id} data-turn-id={id}>
                    <div className="user-message-wrapper" data-message-id={user.id} data-role={user.role}>
                      {editingIndex === index ? <div className="message-editor"><textarea value={editingText} onChange={e => setEditingText(e.target.value)} maxLength={MAX_MESSAGE_LENGTH} autoFocus rows={4} onKeyDown={e => { if (e.nativeEvent.isComposing) return; if (e.key === "Escape") { e.preventDefault(); setEditingIndex(null) } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); saveEdit() } }}/><div className="edit-actions"><button onClick={() => setEditingIndex(null)}>Cancel</button><button disabled={!editingText.trim() || !!stream} onClick={saveEdit}>Save &amp; Resend</button></div></div> : <div className="user-message">{text}</div>}
                      {fileAttachments[id]?.length ? <div className="turn-attachments">{fileAttachments[id].map((file, fileIndex) => <span key={`${file.name}-${fileIndex}`}><FileText size={14}/>{file.name}</span>)}</div> : null}
                      <div className="message-actions"><button title={copied === id+'u' ? "Copied" : "Copy message"} aria-label={copied === id+'u' ? "Copied" : "Copy message"} onClick={() => copyMessage(text, id+'u')}>{copied === id+'u' ? <Check size={16}/> : <Copy size={16}/>}</button><button title="Edit message" disabled={!!stream} onClick={() => { setEditingIndex(index); setEditingText(text) }}><Pencil size={16}/></button></div>
                    </div>
                    <div className="assistant-message" data-message-id={assistant.id} data-role={assistant.role} data-status={streaming ? "streaming" : failure ? "error" : stopped ? "stopped" : assistant.status}><Logo/><div className="assistant-content"><strong>TexoGPT</strong><div className="assistant-text"><ResponseMarkdown content={response}/>{streaming && <span className="hg-stream-indicator" role="status">{response ? "Generating response…" : "Preparing response…"}</span>}{!streaming && failure && <div className="hg-generation-error" role="alert"><span>{failure.message}</span><button disabled={!!stream} onClick={retry}><RefreshCw size={14}/> Retry response</button></div>}{!streaming && !failure && stopped && <span className="hg-stream-indicator" role="status">Generation stopped.</span>}</div><div className="message-actions">
                      <button title={copied === id+'a' ? "Copied" : "Copy response"} aria-label={copied === id+'a' ? "Copied" : "Copy response"} onClick={() => copyMessage(splitGroundedContent(response).answer, id+'a')}>{copied === id+'a' ? <Check size={16}/> : <Copy size={16}/>}</button>
                      <button disabled={streaming || !!failure} title="Like" aria-pressed={feedback[feedbackKey]?.rating === 'like'} onClick={() => rate(feedbackKey,'like')}><ThumbsUp size={16}/></button><button disabled={streaming || !!failure} title="Dislike" aria-pressed={feedback[feedbackKey]?.rating === 'dislike'} onClick={() => rate(feedbackKey,'dislike')}><ThumbsDown size={16}/></button><button title="Regenerate" disabled={!!stream || !!failure} onClick={regenerate}><RefreshCw size={16}/></button>
                      {alternatives.length > 1 && !streaming && !failure && <span className="hg-response-versions"><button title="Previous response" aria-label="Previous response" disabled={selected === 0} onClick={() => setVersionIndex(previous => ({ ...previous, [id]: selected - 1 }))}>‹</button><span aria-live="polite">{selected + 1}/{alternatives.length}</span><button title="Next response" aria-label="Next response" disabled={selected === alternatives.length - 1} onClick={() => setVersionIndex(previous => ({ ...previous, [id]: selected + 1 }))}>›</button></span>}
                    </div>{!streaming && feedbackDraft?.key === feedbackKey && <div className="hg-feedback-panel" onKeyDown={e => { if (e.key === 'Escape') setFeedbackDraft(null) }}>
                      <strong>Tell us about this response</strong>
                      <label>Reason (optional)<select value={feedbackDraft.reason} onChange={e => setFeedbackDraft(prev => prev ? { ...prev, reason: e.target.value } : null)}><option value="">Choose a reason</option>{(feedbackDraft.rating === 'like' ? ['Accurate', 'Helpful', 'Clear explanation', 'Other'] : ['Incorrect', 'Incomplete', 'Unclear', 'Not relevant', 'Other']).map(reason => <option key={reason}>{reason}</option>)}</select></label>
                      <label>Additional feedback (optional)<textarea rows={3} maxLength={1000} value={feedbackDraft.comment} onChange={e => setFeedbackDraft(prev => prev ? { ...prev, comment: e.target.value } : null)}/></label>
                      <div className="edit-actions"><button onClick={() => setFeedbackDraft(null)}>Cancel</button><button onClick={submitFeedback}>Submit feedback</button></div>
                      <small>Stored locally on this device; not sent to an AI engine.</small>
                    </div>}</div></div>
                  </div>
                })}
              </div>
              {showScrollBottom && <button className="scroll-bottom-button" title="Scroll to bottom" onClick={() => conversationRef.current?.scrollTo({top: conversationRef.current.scrollHeight, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'})}><ArrowDown size={19}/></button>}
            </div>
          )}

          <div className="composer">
            <input ref={fileInputRef} type="file" multiple hidden accept=".pdf,.docx,.txt,.md,.csv,.png,.jpg,.jpeg,.webp" onChange={e => { handleFiles(e.target.files); e.target.value = '' }}/>
            {attachmentError && <div className="attachment-error">{attachmentError}</div>}
            {attachments.length > 0 && <div className="attachment-list">{attachments.map((file,index) => <div className="attachment-card" key={`${file.name}-${index}`}><FileText size={22}/><div className="attachment-info"><strong>{file.name}</strong><small>{file.size < 1048576 ? `${(file.size/1024).toFixed(1)} KB` : `${(file.size/1048576).toFixed(1)} MB`}</small></div><button title="Remove attachment" onClick={() => { setAttachments(prev => prev.filter((_,i) => i !== index)); setAttachmentError('') }}><X size={15}/></button></div>)}</div>}
            {selectedTool && <div className="selected-tool-chip">{selectedTool === 'research' ? 'Deep research · AI knowledge' : havenTools.find(t => t.id === selectedTool)?.name}<button title="Remove tool" onClick={() => { if (selectedTool === 'web') setWebSearch(false); setSelectedTool(null) }}><X size={14}/></button></div>}
            <textarea
              ref={inputRef}
              maxLength={MAX_MESSAGE_LENGTH}
              placeholder="Ask TexoGPT anything..."
              value={message}
              rows={1}
              onChange={event => setMessage(event.target.value)}
              onKeyDown={event => {
                if (
                  event.key === 'Enter' &&
                  !event.shiftKey &&
                  !event.nativeEvent.isComposing
                ) {
                  event.preventDefault()
                  sendMessage()
                }
              }}
            />

            {message.length > 0 && <div className="input-information">{message.length.toLocaleString()} / 30,000 <button title="Clear message" onClick={() => { setMessage(''); inputRef.current?.focus() }}><X size={14}/></button></div>}
            {speechNotice && <div className="speech-notice" role="status">{speechNotice}</div>}
            <div className="composer-toolbar">
              <div className="tools">
                <button className="icon-button" aria-label="Attach file" onClick={() => fileInputRef.current?.click()}>
                  <Paperclip size={20} />
                </button>
                <div className="tools-wrapper"><button className="tool-button" aria-expanded={toolsOpen} onClick={() => setToolsOpen(v => !v)}><SlidersHorizontal size={18}/> Tools</button>
                {toolsOpen && <div className="advanced-tools-menu"><div className="tools-menu-heading">TexoGPT Tools</div><button className="advanced-tool-option" onClick={() => { fileInputRef.current?.click(); setToolsOpen(false) }}><Upload size={19}/><span>Upload files</span></button>{havenTools.map(t => { const Icon = t.icon; return <button key={t.id} className={`advanced-tool-option ${selectedTool === t.id ? 'active-tool' : ''}`} onClick={() => { if (t.id === 'research') { activateDeepResearch(); setToolsOpen(false); return } setSelectedTool(t.id); if(t.id === 'web') setWebSearch(true); setToolsOpen(false) }}><Icon size={19}/><span>{t.name}</span>{selectedTool === t.id && <Check size={15}/>}</button> })}</div>}</div>

              </div>

              <div className="tools">
                <button className={`icon-button ${isListening ? 'mic-listening' : ''}`} aria-label={isListening ? "Stop microphone" : "Microphone"} aria-pressed={isListening} onClick={toggleMicrophone}>
                  {isListening ? <MicOff size={20} /> : <Mic size={20} />}
                </button>
                <button
                  className="send-button"
                  onClick={stream ? stopStream : sendMessage}
                  disabled={stream ? false : (!message.trim() && attachments.length === 0)}
                  title={stream ? "Stop generating" : "Send message"}
                  aria-label={stream ? "Stop generating" : "Send message"}
                >
                  {stream ? <Square size={17} fill="currentColor"/> : <ArrowUp size={23} />}
                </button>
              </div>
            </div>
          </div>

          {messages.length === 0 && (
            <div className="suggestions">
              <button onClick={() => setMessage('Help me write code')}>
                <Code2 size={17} /> Write code
              </button>
              <button onClick={() => setMessage('Help me study')}>
                <GraduationCap size={17} /> Study
              </button>
              <button onClick={() => setMessage('Help me with research')}>
                <FlaskConical size={17} /> Research
              </button>
              <button onClick={() => setMessage('Help me create something')}>
                <Sparkles size={17} /> Create
              </button>
            </div>
          )}

        </section>

        <footer>
          TexoGPT V1.0 can make mistakes.
          Verify important information.
        </footer>
      </main>
    </div>
  )
}

function App() {
  const [account, setAccount] = useState<AccountSession | null>(null)
  return <ChatApp key={account?.id ?? 'guest'} account={account} onAccount={setAccount}/>
}
export default App
