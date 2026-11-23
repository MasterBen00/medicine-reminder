export interface Medicine {
  id: string
  name: string
  instructions: string
  times: string[]
  start: string
  end: string
  refill: string
}

export interface Slot {
  medicine: Medicine
  time: string
}

export const MAX_MEDICINES = 100
export const MAX_TIMES = 12

const validTime = /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/
const validId = /^[a-zA-Z0-9_-]{1,80}$/

export function dayKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${String(date.getFullYear()).padStart(4, '0')}-${month}-${day}`
}

export function timeKey(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

export function civilDate(date: string): Date {
  return new Date(`${date}T12:00:00`)
}

export function moveDay(day: string, amount: number): string {
  const date = civilDate(day)
  date.setDate(date.getDate() + amount)
  return dayKey(date)
}

function isDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}$/.test(value)) return false
  return dayKey(civilDate(value)) === value
}

function isOptionalDate(value: unknown): value is string {
  return value === '' || isDate(value)
}

export function slotsFor(medicines: Medicine[], day: string): Slot[] {
  return medicines
    .filter(medicine => medicine.start <= day && (!medicine.end || day <= medicine.end))
    .flatMap(medicine => medicine.times.map(time => ({ medicine, time })))
    .sort((a, b) => a.time.localeCompare(b.time) || a.medicine.name.localeCompare(b.medicine.name, 'bn'))
}

export function checkKey(slot: Slot, day: string): string {
  return `${day}/${slot.medicine.id}/${slot.time}`
}

export function parseSchedule(raw: string): Medicine[] {
  const file = JSON.parse(raw) as { version?: unknown, medicines?: unknown }
  if (file?.version !== 1 || !Array.isArray(file.medicines) || file.medicines.length > MAX_MEDICINES) {
    throw new Error('Invalid schedule format')
  }

  const ids = new Set<string>()
  return file.medicines.map((item: unknown) => {
    if (typeof item !== 'object' || item === null) throw new Error('Invalid medicine')
    const { id, name, instructions, times, start, end, refill } = item as Record<string, unknown>
    if (
      typeof id !== 'string' || !validId.test(id) || ids.has(id)
      || typeof name !== 'string' || !name.trim() || name.length > 100
      || typeof instructions !== 'string' || instructions.length > 500
      || !Array.isArray(times) || times.length === 0 || times.length > MAX_TIMES
      || times.some(time => typeof time !== 'string' || !validTime.test(time)) || new Set(times).size !== times.length
      || !isDate(start) || !isOptionalDate(end) || !isOptionalDate(refill) || (end && end < start)
    ) {
      throw new Error('Invalid medicine')
    }
    ids.add(id)
    return { id, name: name.trim(), instructions, times: [...times].sort(), start, end, refill }
  })
}

export interface SavedState {
  medicines: Medicine[]
  checks: Record<string, true>
  refills: Record<string, string>
  notifications: boolean
  dropped: number
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

// Restores saved state item by item so one damaged entry cannot erase the whole schedule.
export function parseSaved(raw: string): SavedState {
  const saved: unknown = JSON.parse(raw)
  if (!isRecord(saved)) throw new Error('Invalid saved state')
  const list = Array.isArray(saved.medicines) ? saved.medicines.slice(0, MAX_MEDICINES) : []
  const medicines: Medicine[] = []
  for (const item of list) {
    try {
      const [medicine] = parseSchedule(JSON.stringify({ version: 1, medicines: [item] }))
      if (!medicines.some(existing => existing.id === medicine.id)) medicines.push(medicine)
    } catch { /* Skip only the damaged entry. */ }
  }
  const checks: Record<string, true> = {}
  if (isRecord(saved.checks)) {
    for (const [key, value] of Object.entries(saved.checks)) if (value === true) checks[key] = true
  }
  const refills: Record<string, string> = {}
  if (isRecord(saved.refills)) {
    for (const [key, value] of Object.entries(saved.refills)) if (isDate(value)) refills[key] = value
  }
  const total = Array.isArray(saved.medicines) ? saved.medicines.length : saved.medicines === undefined ? 0 : 1
  return { medicines, checks, refills, notifications: saved.notifications === true, dropped: total - medicines.length }
}

function escapeText(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\r\n|\n|\r/g, '\\n').replace(/([,;])/g, '\\$1')
}

function foldLine(line: string): string {
  const encoder = new TextEncoder()
  let output = ''
  let length = 0
  for (const character of line) {
    const bytes = encoder.encode(character).length
    if (length + bytes > 75) {
      output += '\r\n '
      length = 1
    }
    output += character
    length += bytes
  }
  return output
}

function occurrenceCount(first: string, last: string): number {
  return (Date.parse(last) - Date.parse(first)) / 86_400_000 + 1
}

export function calendarText(medicines: Medicine[], now: Date, includeDetails: boolean): string {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Medicine Reminder//Schedule//BN', 'CALSCALE:GREGORIAN']
  const today = dayKey(now)
  const utcStamp = now.toISOString().slice(0, 19).replace(/[-:]/g, '') + 'Z'
  for (const medicine of medicines) {
    for (const time of medicine.times) {
      const first = medicine.start > today ? medicine.start : time <= timeKey(now) ? moveDay(today, 1) : today
      if (medicine.end && first > medicine.end) continue
      const start = first.replaceAll('-', '') + 'T' + time.replace(':', '') + '00'
      lines.push(
        'BEGIN:VEVENT',
        `UID:${medicine.id}-${time.replace(':', '')}@oshudh.local`,
        `DTSTAMP:${utcStamp}`,
        `DTSTART:${start}`,
        `RRULE:FREQ=DAILY${medicine.end ? `;COUNT=${occurrenceCount(first, medicine.end)}` : ''}`,
        `SUMMARY:${includeDetails ? escapeText(medicine.name) : 'ওষুধের সময়'}`,
      )
      if (includeDetails && medicine.instructions) lines.push(`DESCRIPTION:${escapeText(medicine.instructions)}`)
      lines.push('BEGIN:VALARM', 'TRIGGER:PT0M', 'ACTION:DISPLAY', 'DESCRIPTION:ওষুধের সময়', 'END:VALARM', 'END:VEVENT')
    }
  }
  lines.push('END:VCALENDAR')
  return lines.map(foldLine).join('\r\n') + '\r\n'
}
