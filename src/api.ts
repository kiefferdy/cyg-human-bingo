import type { DeckIssue } from '../shared/domain'

export class ApiError extends Error {
  constructor(public status: number, message: string, public issues: DeckIssue[] = []) { super(message) }
}
export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  let response: Response
  try {
    response = await fetch(path, {
      method, credentials:'same-origin', cache:'no-store',
      headers: body === undefined ? undefined : {'Content-Type':'application/json'},
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    })
  } catch {
    throw new ApiError(0, 'Couldn’t reach the game. Check your connection and try again.')
  }
  const json: unknown = await response.json().catch(() => ({}))
  if (!response.ok) {
    const failure = json as { error?: string; issues?: DeckIssue[] } | null
    throw new ApiError(response.status, failure?.error || 'The request could not be completed.', failure?.issues)
  }
  return json as T
}
