import { useState, useRef, useEffect } from 'react'
import type { FormEvent } from 'react'

export type AccountSession = {
  id: string
  name: string
  email: string
  accessToken: string
}

export type AccountSessionInfo = {
  id: string
  device_name: string | null
  created_at: string
  last_used_at: string
  expires_at: string
  is_current: boolean
}

const API = 'http://127.0.0.1:8000/api/v1/auth'

async function call(
  path: string,
  options: { method?: 'GET' | 'POST'; body?: object; token?: string } = {}
) {
  const method = options.method ?? 'POST'
  const response = await fetch(`${API}/${path}`, {
    method,
    headers: {
      ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {})
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {})
  })

  const data = await response.json().catch(() => null)
  if (!response.ok) {
    throw new Error(
      data?.error?.message ||
      (typeof data?.detail === 'string'
        ? data.detail
        : `Request failed (HTTP ${response.status}).`)
    )
  }
  return data
}

export async function loadAccountSessions(account: AccountSession): Promise<AccountSessionInfo[]> {
  const result = await call('sessions', { method: 'GET', token: account.accessToken })
  return Array.isArray(result?.sessions) ? result.sessions : []
}

export async function logoutAccountSession(account: AccountSession): Promise<void> {
  await call('logout', { token: account.accessToken })
}

export async function logoutAllAccountSessions(account: AccountSession): Promise<number> {
  const result = await call('logout-all', { token: account.accessToken })
  return typeof result?.revoked_sessions === 'number' ? result.revoked_sessions : 0
}

export function AccountControls({
  account,
  onAccount
}: {
  account: AccountSession | null
  onAccount: (account: AccountSession | null) => void
}) {
  const [mode, setMode] = useState<'login' | 'register' | null>(null)
  const [email, setEmail] = useState('')
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    if (mode && !dialog.current?.open) dialog.current?.showModal()
    else if (!mode && dialog.current?.open) dialog.current.close()
  }, [mode])

  function open(next: 'login' | 'register') {
    setError('')
    setPassword('')
    setMode(next)
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')

    try {
      if (mode === 'register') {
        await call('register', {
          body: {
            display_name: name.trim(),
            email: email.trim(),
            password
          }
        })
        setMode('login')
      }

      const result = await call('login', {
        body: {
          email: email.trim(),
          password,
          device_name: 'TexoGPT Web'
        }
      })
      const user = result?.user

      if (typeof result?.access_token !== 'string' || !user || typeof user.id !== 'string') {
        throw new Error('Unexpected login response. Check backend authentication schema.')
      }

      setPassword('')
      setMode(null)
      onAccount({
        id: user.id,
        name: user.display_name || user.profile?.display_name || email.split('@')[0],
        email: user.email || email,
        accessToken: result.access_token
      })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Authentication failed.')
    } finally {
      setBusy(false)
    }
  }

  // When signed in, the account controls live in the sidebar profile menu.
  if (account) return null

  return (
    <div className="texo-account-controls">
      <button className="texo-auth-button" onClick={() => open('login')}>Log in</button>
      <button className="texo-auth-button primary" onClick={() => open('register')}>Sign up</button>

      <dialog
        ref={dialog}
        className="texo-auth-dialog"
        onCancel={e => {
          if (busy) e.preventDefault()
          else {
            setMode(null)
            setPassword('')
          }
        }}
        aria-labelledby="texo-auth-title"
      >
        <form onSubmit={submit}>
          <button
            type="button"
            className="texo-auth-close"
            aria-label="Close"
            disabled={busy}
            onClick={() => {
              setMode(null)
              setPassword('')
            }}
          >
            ×
          </button>

          <h2 id="texo-auth-title">{mode === 'register' ? 'Create your account' : 'Welcome back'}</h2>
          <p>Continue to TexoGPT</p>

          {mode === 'register' && (
            <label>
              Full name
              <input required minLength={2} maxLength={100} autoComplete="name" value={name} onChange={e => setName(e.target.value)} />
            </label>
          )}

          <label>
            Email address
            <input type="email" required autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} />
          </label>

          <label>
            Password
            <input
              type="password"
              required
              minLength={mode === 'register' ? 15 : 1}
              maxLength={128}
              autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
              value={password}
              onChange={e => setPassword(e.target.value)}
            />
          </label>

          {mode === 'register' && <small>Use at least 15 characters.</small>}
          {error && <p role="alert" className="texo-auth-error">{error}</p>}

          <button className="texo-auth-button primary" disabled={busy} type="submit">
            {busy ? 'Please wait…' : 'Continue'}
          </button>

          <button type="button" disabled={busy} onClick={() => open(mode === 'register' ? 'login' : 'register')}>
            {mode === 'register' ? 'Already have an account? Log in' : 'New to TexoGPT? Sign up'}
          </button>
        </form>
      </dialog>
    </div>
  )
}
