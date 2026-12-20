export interface LibraryFileMeta {
  id: string
  name: string
  type: string
  size: number
  lastModified: number
  addedAt: number
}

type StoredLibraryFile = LibraryFileMeta & { blob: Blob }

const DB_NAME = 'texogpt-library-v1'
const STORE = 'files'

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' })
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('Unable to open TexoGPT Library.'))
  })
}

export async function listLibraryFiles(): Promise<LibraryFileMeta[]> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly')
    const request = tx.objectStore(STORE).getAll()
    request.onsuccess = () => {
      const rows = (request.result as StoredLibraryFile[]).map(row => ({
        id: row.id, name: row.name, type: row.type, size: row.size,
        lastModified: row.lastModified, addedAt: row.addedAt,
      }))
      resolve(rows.sort((a, b) => b.addedAt - a.addedAt))
    }
    request.onerror = () => reject(request.error ?? new Error('Unable to read TexoGPT Library.'))
    tx.oncomplete = () => db.close()
  })
}

export async function addLibraryFiles(files: readonly File[]): Promise<void> {
  const db = await openDb()
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite')
    const store = tx.objectStore(STORE)
    for (const file of files) {
      const record: StoredLibraryFile = {
        id: crypto.randomUUID(),
        name: file.name,
        type: file.type,
        size: file.size,
        lastModified: file.lastModified,
        addedAt: Date.now(),
        blob: file.slice(0, file.size, file.type),
      }
      store.put(record)
    }
    tx.oncomplete = () => { db.close(); resolve() }
    tx.onerror = () => { db.close(); reject(tx.error ?? new Error('Unable to save file to TexoGPT Library.')) }
    tx.onabort = () => { db.close(); reject(tx.error ?? new Error('Library save was cancelled.')) }
  })
}

export async function getLibraryFile(id: string): Promise<File> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly')
    const request = tx.objectStore(STORE).get(id)
    request.onsuccess = () => {
      const row = request.result as StoredLibraryFile | undefined
      if (!row) { reject(new Error('Library file was not found.')); return }
      resolve(new File([row.blob], row.name, { type: row.type, lastModified: row.lastModified }))
    }
    request.onerror = () => reject(request.error ?? new Error('Unable to load library file.'))
    tx.oncomplete = () => db.close()
  })
}

export async function deleteLibraryFile(id: string): Promise<void> {
  const db = await openDb()
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite')
    tx.objectStore(STORE).delete(id)
    tx.oncomplete = () => { db.close(); resolve() }
    tx.onerror = () => { db.close(); reject(tx.error ?? new Error('Unable to delete library file.')) }
  })
}

export interface TexoProject {
  id: string
  name: string
  description: string
  createdAt: number
  updatedAt: number
}

const PROJECTS_KEY = 'texogpt-projects-v1'

export function loadProjects(): TexoProject[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(PROJECTS_KEY) || '[]')
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export function saveProjects(projects: readonly TexoProject[]): void {
  localStorage.setItem(PROJECTS_KEY, JSON.stringify(projects))
}

export function createProject(name: string, description: string): TexoProject {
  const now = Date.now()
  return { id: crypto.randomUUID(), name: name.trim(), description: description.trim(), createdAt: now, updatedAt: now }
}
