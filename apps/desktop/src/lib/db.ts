import type { DbResponse } from '@/types'

/**
 * Database helper functions that communicate with Electron main process via IPC
 */

const db = window.electronAPI?.db

// Check if running in Electron
const isElectron = !!window.electronAPI

/**
 * Execute a query and return all matching rows
 */
export async function query<T = any>(sql: string, params?: any[]): Promise<T[]> {
  if (!isElectron) {
    console.warn('Not running in Electron, database not available')
    return []
  }

  const result: DbResponse<T[]> = await db.query(sql, params)

  if (!result.success) {
    console.error('Database query error:', result.error)
    throw new Error(result.error || 'Database query failed')
  }

  return result.data || []
}

/**
 * Execute a query and return a single row
 */
export async function getOne<T = any>(sql: string, params?: any[]): Promise<T | null> {
  if (!isElectron) {
    console.warn('Not running in Electron, database not available')
    return null
  }

  const result: DbResponse<T> = await db.get(sql, params)

  if (!result.success) {
    console.error('Database get error:', result.error)
    throw new Error(result.error || 'Database get failed')
  }

  return result.data || null
}

/**
 * Execute an insert/update/delete statement
 */
export async function run(sql: string, params?: any[]): Promise<{ lastInsertRowid: number; changes: number }> {
  if (!isElectron) {
    console.warn('Not running in Electron, database not available')
    return { lastInsertRowid: 0, changes: 0 }
  }

  const result: DbResponse<{ lastInsertRowid: number; changes: number }> = await db.run(sql, params)

  if (!result.success) {
    console.error('Database run error:', result.error)
    throw new Error(result.error || 'Database operation failed')
  }

  return result.data || { lastInsertRowid: 0, changes: 0 }
}

/**
 * Execute multiple statements in a transaction
 */
export async function transaction(queries: { sql: string; params?: any[] }[]): Promise<any[]> {
  if (!isElectron) {
    console.warn('Not running in Electron, database not available')
    return []
  }

  const result: DbResponse<any[]> = await db.transaction(queries)

  if (!result.success) {
    console.error('Database transaction error:', result.error)
    throw new Error(result.error || 'Database transaction failed')
  }

  return result.data || []
}

export { isElectron }
