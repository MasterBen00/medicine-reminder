import assert from 'node:assert/strict'
import test from 'node:test'
import * as model from '../src/model.ts'
const { calendarText, checkKey, dayKey, parseSaved, parseSchedule, slotsFor } = model

const item = {
  id: 'fixture',
  name: 'পরীক্ষা, ওষুধ',
  instructions: 'নোট; \\ একটি লাইন\nদ্বিতীয় লাইন',
  times: ['08:00', '20:00'],
  start: '2026-11-23',
  end: '2026-11-25',
  refill: '2026-11-26',
}

test('a private backup round-trips schedules, old dose history and recorded refill dates', () => {
  const data = {
    medicines: [item],
    checks: { '2026-11-20/fixture/07:30': true },
    refills: { fixture: '2026-11-21' },
  }
  const backedUp = model.exportBackup({ ...data, notifications: true })
  assert.deepEqual(model.parseBackup(backedUp), data)
  assert.throws(() => parseSchedule(backedUp))
  assert.throws(() => model.parseBackup(JSON.stringify({ version: 1, medicines: [item] })))
})

test('a private backup rejects malformed or orphaned history', () => {
  const base = { medicines: [item], checks: {}, refills: {} }
  for (const invalid of [
    { checks: { '2026-02-30/fixture/08:00': true } },
    { checks: { '2026-02-01/missing/08:00': true } },
    { checks: { '2026-02-01/fixture/24:00': true } },
    { checks: { '2026-02-01/fixture/08:00': false } },
    { refills: { missing: '2026-02-01' } },
  ]) {
    const raw = JSON.stringify({ format: 'oshudh-sathi-backup', version: 1, ...base, ...invalid })
    assert.throws(() => model.parseBackup(raw))
  }
})

test('shows only doses scheduled that day and isolates each time', () => {
  assert.deepEqual(slotsFor([item], '2026-11-22'), [])
  assert.deepEqual(slotsFor([item], '2026-11-26'), [])
  assert.deepEqual(slotsFor([item], '2026-11-25').map(slot => checkKey(slot, '2026-11-25')), [
    '2026-11-25/fixture/08:00', '2026-11-25/fixture/20:00',
  ])
})

test('uses local civil dates', () => {
  assert.equal(dayKey(new Date(2026, 10, 23, 0, 15)), '2026-11-23')
})

test('finds newly due unchecked reminders across midnight and ignores stale times', () => {
  const medicine = { ...item, times: ['23:57', '23:59'], end: '2026-11-23' }
  const previous = new Date(2026, 10, 23, 23, 58, 30)
  const now = new Date(2026, 10, 24, 0, 0, 20)
  assert.equal(model.hasNewDueDose([medicine], {}, previous, now), true)
  assert.equal(model.hasNewDueDose([medicine], { '2026-11-23/fixture/23:59': true }, previous, now), false)
  assert.equal(model.hasNewDueDose([medicine], {}, new Date(2026, 10, 23, 23, 59, 5), now), false)
  assert.equal(model.hasNewDueDose([medicine], {}, previous, new Date(2026, 10, 24, 0, 1, 1)), false)
})

test('rejects impossible dates, injected IDs, and invalid or duplicate times', () => {
  for (const changes of [
    { start: '2026-02-30' }, { id: 'a\nb' }, { times: ['24:00'] }, { times: ['08:00', '08:00'] },
    { end: '2026-11-22' },
  ]) {
    assert.throws(() => parseSchedule(JSON.stringify({ version: 1, medicines: [{ ...item, ...changes }] })))
  }
})

test('calendar starts at the next occurrence, ends on the user-entered date, and minimizes exported details', () => {
  const calendar = calendarText([item], new Date(2026, 10, 23, 9, 0), false)
  assert.match(calendar, /DTSTART:20261124T080000\r\nRRULE:FREQ=DAILY;COUNT=2/)
  assert.match(calendar, /DTSTART:20261123T200000\r\nRRULE:FREQ=DAILY;COUNT=3/)
  assert.match(calendar, /BEGIN:VALARM\r\nTRIGGER:PT0M/)
  assert.doesNotMatch(calendar, /পরীক্ষা|দ্বিতীয়/)
  assert.equal((calendar.match(/BEGIN:VEVENT/g) ?? []).length, 2)
  assert.equal((calendarText([item], new Date(2026, 10, 26), false).match(/BEGIN:VEVENT/g) ?? []).length, 0)
})

test('details export escapes calendar syntax and folds by UTF-8 bytes', () => {
  const withDetails = calendarText([{ ...item, instructions: item.instructions.repeat(8) }], new Date(2026, 10, 23, 9), true)
  const unfolded = withDetails.replace(/\r\n /g, '')
  assert.ok(unfolded.includes('পরীক্ষা\\, ওষুধ'))
  assert.ok(unfolded.includes('নোট\\; \\\\ একটি লাইন\\n'))
  assert.ok(withDetails.split('\r\n').every(line => Buffer.byteLength(line) <= 75))
})

test('saved state keeps valid medicines when one entry is damaged and drops malformed history', () => {
  const raw = JSON.stringify({
    medicines: [item, { ...item, id: 'broken', times: ['25:00'] }, { ...item }],
    checks: { '2026-11-23/fixture/08:00': true, bad: 'yes' },
    refills: { fixture: '2026-11-20', other: 'never' },
    notifications: true,
  })
  const saved = parseSaved(raw)
  assert.deepEqual(saved.medicines.map(medicine => medicine.id), ['fixture'])
  assert.equal(saved.dropped, 2)
  assert.deepEqual(saved.checks, { '2026-11-23/fixture/08:00': true })
  assert.deepEqual(saved.refills, { fixture: '2026-11-20' })
  assert.equal(saved.notifications, true)
  assert.deepEqual(parseSaved(JSON.stringify({ medicines: [item], checks: ['x'], refills: null })).checks, {})
  assert.equal(parseSaved('{}').dropped, 0)
  assert.throws(() => parseSaved('null'))
  assert.throws(() => parseSaved('{oops'))
})

const daily = { ...item, start: '2026-11-01', end: '' }
const dose = (day, time = '08:00') => `${day}/fixture/${time}`

test('a pill count subtracts once per checked dose and restores exactly once', () => {
  const counted = model.newStock(10, 1.5, '2026-11-23', 'fixture', {})
  const taken = model.takeDose(counted, dose('2026-11-23'))
  assert.equal(taken.left, 8.5)
  assert.equal(model.takeDose(taken, dose('2026-11-23')), taken)
  const nextDay = model.takeDose(taken, dose('2026-11-24'))
  assert.equal(nextDay.left, 7)
  const undone = model.undoDose(nextDay, dose('2026-11-23'))
  assert.equal(undone.left, 8.5)
  assert.equal(model.undoDose(undone, dose('2026-11-23')), undone)
  assert.deepEqual(model.undoDose(taken, dose('2026-11-23')), counted)
})

test('doses from before the count neither subtract nor restore', () => {
  const counted = model.newStock(10, 1, '2026-11-23', 'fixture', {})
  assert.equal(model.takeDose(counted, dose('2026-11-22')), counted)
  assert.equal(model.undoDose(counted, dose('2026-11-23')), counted)
  const checked = { [dose('2026-11-23')]: true, [dose('2026-11-22')]: true, '2026-11-23/other/08:00': true }
  const recounted = model.newStock(10, 1, '2026-11-23', 'fixture', checked)
  assert.deepEqual(recounted.counted, [dose('2026-11-23')])
  assert.equal(model.takeDose(model.undoDose(recounted, dose('2026-11-23')), dose('2026-11-23')).left, 10)
  const moved = model.moveDoseTimes(recounted, ['08:00', '20:00'], ['09:00', '20:00'])
  assert.equal(model.takeDose(moved, dose('2026-11-23', '09:00')).left, 10)
})

test('a count stops at zero and restores only what was subtracted, even after changes', () => {
  const low = model.takeDose(model.newStock(1, 2, '2026-11-23', 'fixture', {}), dose('2026-11-23'))
  assert.equal(low.left, 0)
  const empty = model.takeDose(low, dose('2026-11-23', '20:00'))
  assert.equal(empty.left, 0)
  const refilled = { ...model.addPills(empty, 30), perDose: 3 }
  assert.equal(model.undoDose(refilled, dose('2026-11-23', '20:00')).left, 30)
  assert.equal(model.undoDose(refilled, dose('2026-11-23')).left, 31)
})

test('moving a checked dose to another time does not subtract it twice', () => {
  const taken = model.takeDose(model.newStock(10, 1, '2026-11-23', 'fixture', {}), dose('2026-11-23'))
  const moved = model.moveDoseTimes(taken, ['08:00', '20:00'], ['09:00', '20:00'])
  assert.equal(model.takeDose(moved, dose('2026-11-23', '09:00')).left, 9)
  assert.equal(model.takeDose(moved, dose('2026-11-23', '20:00')).left, 8)
  assert.deepEqual(model.moveDoseTimes(moved, ['09:00', '20:00'], ['08:00', '20:00']), taken)
  assert.equal(model.moveDoseTimes(taken, ['08:00', '20:00'], ['20:00']), taken)
})

test('low stock is estimated from the schedule and ignores courses the count already covers', () => {
  const stock = left => model.newStock(left, 1, '2026-11-23', 'fixture', {})
  assert.equal(model.daysLeft(daily, stock(11)), 5)
  assert.equal(model.isLowStock(daily, stock(12), {}, '2026-11-23'), false)
  assert.equal(model.isLowStock(daily, stock(11), {}, '2026-11-23'), true)
  assert.equal(model.isLowStock(item, stock(6), {}, '2026-11-23'), false)
  assert.equal(model.isLowStock(item, stock(5), {}, '2026-11-23'), true)
  assert.equal(model.isLowStock(item, stock(5), { [dose('2026-11-23')]: true }, '2026-11-23'), false)
  assert.equal(model.isLowStock(item, stock(0), {}, '2026-11-26'), false)
})

test('pill counts survive saves and backups, stay out of schedules, and old data loads without them', () => {
  const stock = { fixture: model.takeDose(model.newStock(10, 0.5, '2026-11-23', 'fixture', {}), dose('2026-11-23')) }
  const data = { medicines: [item], checks: { [dose('2026-11-23')]: true }, refills: {}, stock }
  assert.deepEqual(parseSaved(JSON.stringify(data)).stock, stock)
  assert.deepEqual(model.parseBackup(model.exportBackup(data)), data)
  assert.deepEqual(parseSaved(JSON.stringify({ medicines: [item] })).stock, {})
  assert.equal('stock' in model.parseBackup(model.exportBackup({ ...data, stock: {} })), false)
  assert.deepEqual(parseSchedule(JSON.stringify({ version: 1, medicines: [{ ...item, stock }] })), [item])
  for (const broken of [{ left: -1 }, { left: 0.1 }, { perDose: 0 }, { since: 'x' }, { taken: { [dose('2026-11-23', '99:00')]: 1 } }]) {
    const damaged = { ...data, stock: { fixture: { ...stock.fixture, ...broken } } }
    assert.throws(() => model.parseBackup(JSON.stringify({ format: 'oshudh-sathi-backup', version: 1, ...damaged })))
    const saved = parseSaved(JSON.stringify(damaged))
    assert.deepEqual([saved.stock, saved.medicines.length, saved.dropped], [{}, 1, 0])
  }
})
