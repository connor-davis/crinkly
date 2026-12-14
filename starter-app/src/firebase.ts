import { initializeApp } from 'firebase/app'
import {
  browserSessionPersistence,
  initializeAuth,
  connectAuthEmulator,
} from 'firebase/auth'
import { getFirestore, connectFirestoreEmulator } from 'firebase/firestore'
import { useEffect, useState } from 'react'
import { doc, onSnapshot } from 'firebase/firestore'
import { z } from 'zod'

const test = import.meta.env.MODE === 'e2e'
const app = initializeApp({
  projectId: test ? 'demo-crinkly-test' : 'demo-crinkly',
  apiKey: 'demo-key',
  appId: 'demo-crinkly',
})
export const auth = initializeAuth(app, {
  persistence: browserSessionPersistence,
})
connectAuthEmulator(
  auth,
  test ? 'http://127.0.0.1:19098' : 'http://127.0.0.1:19097',
  { disableWarnings: true },
)
export const db = getFirestore(app)
connectFirestoreEmulator(db, '127.0.0.1', test ? 18588 : 18587)
export function useRecord<T>(
  path: string | undefined,
  schema: z.ZodType<T>,
  { allowMissing = false } = {},
) {
  const [record, setRecord] = useState<{
    path: string
    value?: T
    cached?: boolean
    error?: boolean
  }>()
  useEffect(() => {
    setRecord(undefined)
    if (!path) return
    return onSnapshot(
      doc(db, path),
      { includeMetadataChanges: true },
      (snap) => {
        const result = schema.safeParse(snap.data())
        if (snap.metadata.hasPendingWrites) return
        setRecord({
          path,
          value: result.data,
          cached: snap.metadata.fromCache,
          error: !result.success && !(allowMissing && !snap.exists()),
        })
      },
      () => setRecord({ path, error: true }),
    )
  }, [path, schema, allowMissing])
  return record?.path === path ? record : undefined
}
