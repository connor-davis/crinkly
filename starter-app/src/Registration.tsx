import { Label } from './components/ui/label'
import { Choice } from './components/Choice'
import { Checkbox } from './components/ui/checkbox'
import { useState } from 'react'
import {
  doc,
  runTransaction,
  serverTimestamp,
  Timestamp,
} from 'firebase/firestore'
import { z } from 'zod'
import { db, useRecord } from './firebase'
import { Button } from './components/ui/button'
import { calendar } from './domain/calendar'

const windowSchema = z.object({
  monday: z.string(),
  close: z.instanceof(Timestamp),
  open: z.literal(true),
})
const entry = z.object({
  available: z.array(z.string()),
  preferred: z.string().nullable(),
  friday: z.literal(true),
  receivedAt: z.instanceof(Timestamp),
})
const fmt = new Intl.DateTimeFormat('en-ZA', {
  timeZone: 'Africa/Johannesburg',
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})
export function Registration({ uid }: { uid: string }) {
  const dates = useRecord('registrationWindows/practice', windowSchema)
  const path = 'events/practice/applications/' + uid
  const claim = useRecord(path, entry, { allowMissing: true })
  const [slots, setSlots] = useState<string[]>([])
  const [friday, setFriday] = useState(false)
  const [preferred, setPreferred] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  if (!dates || !claim) return <p role="status">Checking registration…</p>
  if (!dates.value || claim.error) return <p>Registration unavailable</p>
  const c = calendar(dates.value.monday)
  async function submit() {
    if (pending || !friday || !slots.length) return
    setPending(true)
    setError('')
    try {
      await runTransaction(db, async (tx) => {
        const ref = doc(db, path)
        if ((await tx.get(ref)).exists()) throw Error('Already submitted')
        tx.set(ref, {
          available: [...slots].sort(),
          preferred: preferred || null,
          friday,
          receivedAt: serverTimestamp(),
        })
      })
    } catch {
      setError(
        'Could not confirm submission. Check the registration window and connection before retrying.',
      )
    } finally {
      setPending(false)
    }
  }
  return (
    <section className="my-3">
      <h2>Practice registration</h2>
      <p className="text-sm text-neutral-300">
        Separate demo event · Week of {c.monday} · R100 entry
      </p>
      {claim.value ? (
        <div className="note mt-5" role="status">
          <strong>Application received</strong>
          <p>{claim.value.available.join(', ')} · Awaiting the draw</p>
        </div>
      ) : (
        <>
          <p className="mt-4 text-sm">
            Returning reserve window from {fmt.format(c.priorityOpen)} to{' '}
            {fmt.format(c.priorityClose)}. Public entry from{' '}
            {fmt.format(c.publicOpen)} to {fmt.format(c.close)}.
          </p>
          <fieldset className="my-6">
            <legend className="mb-3 font-semibold">
              Select every slot you can attend
            </legend>
            <div className="grid grid-cols-2 gap-2">
              {c.qualifiers.map((q) => (
                <Label className="choice" key={q.id}>
                  <Checkbox
                    checked={slots.includes(q.id)}
                    onCheckedChange={(value) => {
                      setSlots(
                        value === true
                          ? [...slots, q.id]
                          : slots.filter((s) => s !== q.id),
                      )
                      if (preferred === q.id) setPreferred('')
                    }}
                  />
                  {q.id} · {fmt.format(q.kickoff)}
                </Label>
              ))}
            </div>
          </fieldset>
          <Label className="grid gap-2 my-3">
            Preferred slot
            <Choice
              label="Preferred slot"
              value={preferred}
              onChange={setPreferred}
              options={[
                { label: 'No preference', value: '' },
                ...slots.map((id) => ({ label: id, value: id })),
              ]}
            />
          </Label>
          <Label className="choice">
            <Checkbox
              checked={friday}
              onCheckedChange={(value) => setFriday(value === true)}
            />
            I can check in on Friday by 17:00
          </Label>
          <Button
            className="mt-4 w-full"
            onClick={submit}
            disabled={
              !slots.length ||
              !friday ||
              pending ||
              dates.cached ||
              claim.cached
            }
          >
            {pending ? 'Submitting…' : 'Submit practice entry'}
          </Button>
          {error && <p role="alert">{error}</p>}
        </>
      )}
    </section>
  )
}
