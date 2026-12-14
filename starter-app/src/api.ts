import { auth } from './firebase'
export async function call<T = { ok: true }>(
  path: string,
  body: unknown = {},
): Promise<T> {
  const token = await auth.currentUser?.getIdToken()
  const res = await fetch('/local-api/' + path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    body: JSON.stringify(body),
  })
  if (!res.headers.get('content-type')?.includes('application/json'))
    throw Error('The local checker is unavailable.')
  const value = await res.json()
  if (!res.ok) throw new Error(value.error)
  return value
}
