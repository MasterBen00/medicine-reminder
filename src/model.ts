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
const backupFormat = 'oshudh-sathi-backup'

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

export function hasNewDueDose(medicines: Medicine[], checks: Record<string, true>, previous: Date, now: Date): boolean {
  const previousMinute = Math.floor(previous.getTime() / 60_000) * 60_000
  const earliest = now.getTime() - 120_000
  const days = new Set([dayKey(new Date(earliest)), dayKey(now)])
  for (const day of days) {
    if (slotsFor(medicines, day).some((slot) => {
      const scheduled = new Date(day + 'T' + slot.time + ':00').getTime()
      return scheduled > previousMinute && scheduled >= earliest && scheduled <= now.getTime() && !checks[checkKey(slot, day)]
    })) return true
  }
  return false
}

export function parseSchedule(raw: string): Medicine[] {
  const file: unknown = JSON.parse(raw)
  if (!isRecord(file) || file.version !== 1 || file.format === backupFormat) throw new Error('Invalid schedule format')
  return readMedicines(file.medicines)
}

function readMedicines(value: unknown): Medicine[] {
  if (!Array.isArray(value) || value.length > MAX_MEDICINES) {
    throw new Error('Invalid schedule format')
  }

  const ids = new Set<string>()
  return value.map((item: unknown) => {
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

// Optional pill count, kept apart from the medicine so shared schedules never include it.
export interface Stock {
  left: number
  perDose: number
  // The day the user counted. Doses from earlier days had already left the box.
  since: string
  // Doses already checked when the user counted. Rechecking one must not subtract it.
  counted: string[]
  // What each checked dose really subtracted, so unchecking gives back exactly that.
  taken: Record<string, number>
}

export const LOW_STOCK_DAYS = 5
export const MAX_PILLS = 10_000

// Quarter pills are exact in binary, so repeated sums cannot drift.
export function isPillAmount(value: unknown): value is number {
  return typeof value === 'number' && value >= 0 && Number.isSafeInteger(value * 4)
}

export function newStock(left: number, perDose: number, today: string, id: string, checks: Record<string, true>): Stock {
  const counted = Object.keys(checks).filter(key => checks[key] && key >= today && key.split('/')[1] === id)
  return { left, perDose, since: today, counted, taken: {} }
}

export function takeDose(stock: Stock, key: string): Stock {
  if (Object.hasOwn(stock.taken, key) || stock.counted.includes(key) || key.split('/')[0] < stock.since) return stock
  const amount = Math.min(stock.left, stock.perDose)
  return { ...stock, left: stock.left - amount, taken: { ...stock.taken, [key]: amount } }
}

export function undoDose(stock: Stock, key: string): Stock {
  if (!Object.hasOwn(stock.taken, key)) return stock
  const { [key]: amount, ...taken } = stock.taken
  return { ...stock, left: stock.left + amount, taken }
}

export function addPills(stock: Stock, amount: number): Stock {
  return { ...stock, left: stock.left + amount }
}

// A rescheduled dose shows as unchecked at its new time. Carry over what it already
// subtracted so checking it again does not count the same dose twice.
export function moveDoseTimes(stock: Stock, before: string[], after: string[]): Stock {
  const removed = before.filter(time => !after.includes(time)).sort()
  const added = after.filter(time => !before.includes(time)).sort()
  const renamed = new Map(removed.slice(0, added.length).map((time, index) => [time, added[index]]))
  if (!renamed.size) return stock
  const move = (key: string) => {
    const [day, id, time] = key.split('/')
    const moved = renamed.has(time) ? `${day}/${id}/${renamed.get(time)}` : key
    return Object.hasOwn(stock.taken, moved) || stock.counted.includes(moved) ? key : moved
  }
  const taken = Object.fromEntries(Object.entries(stock.taken).map(([key, amount]) => [move(key), amount]))
  return { ...stock, counted: stock.counted.map(move), taken }
}

export function daysLeft(medicine: Medicine, stock: Stock): number {
  return Math.floor(stock.left / (stock.perDose * medicine.times.length))
}

export function isLowStock(medicine: Medicine, stock: Stock, checks: Record<string, true>, today: string): boolean {
  if (medicine.end && medicine.end < today) return false
  if (daysLeft(medicine, stock) > LOW_STOCK_DAYS) return false
  if (!medicine.end) return true
  const first = medicine.start > today ? medicine.start : today
  const checkedToday = slotsFor([medicine], today).filter(slot => checks[checkKey(slot, today)]).length
  const dosesToGo = occurrenceCount(first, medicine.end) * medicine.times.length - checkedToday
  return stock.left < dosesToGo * stock.perDose
}

function readStock(value: unknown, id: string): Stock {
  if (!isRecord(value) || !isPillAmount(value.left) || !isPillAmount(value.perDose) || value.perDose === 0 ||
      !isDate(value.since) || !Array.isArray(value.counted) || !isRecord(value.taken)) throw new Error('Invalid pill count')
  const ids = new Set([id])
  if (!value.counted.every(key => typeof key === 'string' && validCheck(key, ids))) throw new Error('Invalid pill count')
  const taken: Record<string, number> = {}
  for (const [key, amount] of Object.entries(value.taken)) {
    if (!validCheck(key, ids) || !isPillAmount(amount)) throw new Error('Invalid pill count')
    taken[key] = amount
  }
  return { left: value.left, perDose: value.perDose, since: value.since, counted: [...value.counted], taken }
}

export interface SavedState {
  medicines: Medicine[]
  checks: Record<string, true>
  refills: Record<string, string>
  stock: Record<string, Stock>
  notifications: boolean
  dropped: number
}

export type LocalBackup = Pick<SavedState, 'medicines' | 'checks' | 'refills'> & Partial<Pick<SavedState, 'stock'>>

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function validCheck(key: string, ids: Set<string>) {
  const parts = key.split('/')
  return parts.length === 3 && isDate(parts[0]) && ids.has(parts[1]) && validTime.test(parts[2])
}

export function exportBackup({ medicines, checks, refills, stock = {} }: LocalBackup): string {
  const ids = new Set(medicines.map(medicine => medicine.id))
  const counted = Object.entries(stock).filter(([id]) => ids.has(id))
  return JSON.stringify({
    format: backupFormat,
    version: 1,
    medicines,
    checks: Object.fromEntries(Object.entries(checks).filter(([key, value]) => value === true && validCheck(key, ids))),
    refills: Object.fromEntries(Object.entries(refills).filter(([id, date]) => ids.has(id) && isDate(date))),
    ...(counted.length ? { stock: Object.fromEntries(counted) } : {}),
  }, null, 2)
}

export function parseBackup(raw: string): LocalBackup {
  const file: unknown = JSON.parse(raw)
  if (!isRecord(file) || file.format !== backupFormat || file.version !== 1 ||
      !isRecord(file.checks) || !isRecord(file.refills)) throw new Error('Invalid backup format')

  const medicines = readMedicines(file.medicines)
  const ids = new Set(medicines.map(medicine => medicine.id))
  const checks: Record<string, true> = {}
  const refills: Record<string, string> = Object.create(null)
  // History can belong to times or dates since removed from a medicine's schedule.
  for (const [key, value] of Object.entries(file.checks)) {
    if (value !== true || !validCheck(key, ids)) throw new Error('Invalid dose history')
    checks[key] = true
  }
  for (const [id, date] of Object.entries(file.refills)) {
    if (!ids.has(id) || !isDate(date)) throw new Error('Invalid refill history')
    refills[id] = date
  }
  // Backups made before pill counts existed have no stock.
  if (file.stock === undefined) return { medicines, checks, refills: { ...refills } }
  if (!isRecord(file.stock)) throw new Error('Invalid pill count')
  const stock = Object.fromEntries(Object.entries(file.stock).map(([id, value]) => {
    if (!ids.has(id)) throw new Error('Invalid pill count')
    return [id, readStock(value, id)]
  }))
  return { medicines, checks, refills: { ...refills }, stock }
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
  const refills = Object.fromEntries(Object.entries(isRecord(saved.refills) ? saved.refills : {})
    .filter((entry): entry is [string, string] => isDate(entry[1])))
  const stock = Object.fromEntries(medicines.flatMap(({ id }) => {
    if (!isRecord(saved.stock) || !Object.hasOwn(saved.stock, id)) return []
    try { return [[id, readStock(saved.stock[id], id)]] } catch { return [] }
  }))
  const total = Array.isArray(saved.medicines) ? saved.medicines.length : saved.medicines === undefined ? 0 : 1
  return { medicines, checks, refills, stock, notifications: saved.notifications === true, dropped: total - medicines.length }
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
