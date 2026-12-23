<script setup lang="ts">
import ThemeToggle from './ThemeToggle.vue'
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue'
import {
  Bell, CalendarDays, Check, ChevronLeft, ChevronRight, ClipboardList, Clock3, Download, FileJson,
  FileUp, ListChecks, PackagePlus, Pencil, Pill, Plus, ShieldCheck, Trash2, X,
} from '@lucide/vue'
import {
  addPills, calendarText, checkKey, civilDate, dayKey, daysLeft, exportBackup, hasNewDueDose, isLowStock, isPillAmount,
  MAX_MEDICINES, MAX_PILLS, MAX_TIMES, moveDay, moveDoseTimes, newStock, parseBackup, parseSaved, parseSchedule, slotsFor,
  takeDose, timeKey, undoDose, type LocalBackup, type Medicine, type Slot, type Stock,
} from './model'

const storageKey = 'oshudh-sathi-v1'
const closedNotice = 'অ্যাপ বন্ধ থাকলে বা ব্রাউজার অ্যাপটি স্থগিত করলে অ্যাপের রিমাইন্ডার বাজবে না।'
const dateLabel = new Intl.DateTimeFormat('bn-BD', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
const briefDate = new Intl.DateTimeFormat('bn-BD', { day: 'numeric', month: 'long' })
const digits = new Intl.NumberFormat('bn-BD', { useGrouping: false })

interface Saved {
  medicines: Medicine[]
  checks: Record<string, true>
  refills: Record<string, string>
  stock: Record<string, Stock>
  notifications: boolean
}

const storageError = ref('')
// Keeps an unreadable copy so the next save cannot silently overwrite the only one.
function keepBackup(raw: string) {
  try { localStorage.setItem(`${storageKey}-backup`, raw) } catch { /* Best effort only. */ }
}

function readSaved(): Saved {
  const empty: Saved = { medicines: [], checks: {}, refills: {}, stock: {}, notifications: false }
  let raw: string | null = null
  try {
    raw = localStorage.getItem(storageKey)
    if (!raw) return empty
    const { dropped, ...saved } = parseSaved(raw)
    if (dropped) {
      keepBackup(raw)
      storageError.value = `সংরক্ষিত ${digits.format(dropped)}টি ওষুধের তথ্য পড়া যায়নি। বাকি তালিকা দেখানো হচ্ছে।`
    }
    return saved
  } catch {
    if (raw) keepBackup(raw)
    storageError.value = 'সংরক্ষিত তথ্য পড়তে সমস্যা হয়েছে।'
    return empty
  }
}

const data = reactive(readSaved())
function persist() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(data))
    storageError.value = ''
  } catch {
    storageError.value = 'এই ডিভাইসে তথ্য সংরক্ষণ করা যায়নি। পাতা বন্ধ করার আগে সময়সূচির ফাইল রাখুন।'
  }
}

const tabs = [
  { id: 'today', label: 'দৈনিক তালিকা', icon: ListChecks },
  { id: 'medicines', label: 'ওষুধের তালিকা', icon: ClipboardList },
  { id: 'sharing', label: 'শেয়ার ও সেটিংস', icon: ShieldCheck },
] as const
const active = ref<(typeof tabs)[number]['id']>('today')
const currentTime = ref(new Date())
const today = computed(() => dayKey(currentTime.value))
const pickedDay = ref(today.value)
const slots = computed(() => slotsFor(data.medicines, pickedDay.value))
const checkedCount = computed(() => slots.value.filter(slot => isChecked(slot)).length)
const dueCount = computed(() => slots.value.filter(slot => isDue(slot)).length)
const refills = computed(() => data.medicines.filter(medicine => medicine.refill)
  .sort((a, b) => a.refill.localeCompare(b.refill)))
const notice = ref('')
const permission = ref<NotificationPermission | 'unsupported'>(
  'Notification' in window ? Notification.permission : 'unsupported',
)
const includeDetails = ref(false)
const importPreview = ref<Medicine[] | null>(null)
const existingSchedules = computed(() => new Map(data.medicines.map(medicine => [medicine.id, medicine])))
const fileInput = ref<HTMLInputElement>()
const importMessage = ref('')
const backupInput = ref<HTMLInputElement>()
const backupPreview = ref<LocalBackup | null>(null)
const backupMessage = ref('')
let backupSelection = 0
const editor = ref<HTMLDialogElement>()
const removal = ref<HTMLDialogElement>()
const removeTarget = ref<Medicine>()
const editError = ref('')
const nameInput = ref<HTMLInputElement>()
const pillsDraft = ref<{ left: number | ''; perDose: number | '' }>({ left: '', perDose: '' })
let openedPills: number | '' = ''
const refillDialog = ref<HTMLDialogElement>()
const refillTarget = ref<Medicine>()
const refillAmount = ref<number | ''>('')
const refillError = ref('')
const lowMedicines = computed(() => data.medicines.filter(isLow))

function stockOf(id: string): Stock | undefined {
  return Object.hasOwn(data.stock, id) ? data.stock[id] : undefined
}

function isLow(medicine: Medicine): boolean {
  const stock = stockOf(medicine.id)
  return !!stock && isLowStock(medicine, stock, data.checks, today.value)
}

function stockText(medicine: Medicine): string {
  const stock = stockOf(medicine.id)
  if (!stock) return ''
  const count = `টিক অনুযায়ী আনুমানিক ${digits.format(stock.left)}টি বাকি`
  if (medicine.end && medicine.end < today.value) return count
  const days = daysLeft(medicine, stock)
  return count + (days ? ` · প্রায় ${digits.format(days)} দিনের` : ' · এক দিনের কম')
}

function emptyMedicine(): Medicine {
  return { id: '', name: '', instructions: '', times: [''], start: today.value, end: '', refill: '' }
}

const draft = ref<Medicine>(emptyMedicine())

function formatTime(time: string): string {
  return time.replace(/[0-9]/g, (digit) => digits.format(Number(digit)))
}

function isChecked(slot: Slot): boolean {
  return data.checks[checkKey(slot, pickedDay.value)] === true
}

function isDue(slot: Slot): boolean {
  return !isChecked(slot) && pickedDay.value === today.value && slot.time <= timeKey(currentTime.value)
}

function toggleCheck(slot: Slot) {
  const key = checkKey(slot, pickedDay.value)
  const { id } = slot.medicine
  const stock = stockOf(id)
  if (data.checks[key]) {
    delete data.checks[key]
    if (stock) data.stock[id] = undoDose(stock, key)
  } else {
    data.checks[key] = true
    if (stock) data.stock[id] = takeDose(stock, key)
  }
  persist()
}

function changeDay(amount: number) {
  pickedDay.value = moveDay(pickedDay.value, amount)
}

function openEditor(medicine?: Medicine) {
  draft.value = medicine ? { ...medicine, times: [...medicine.times] } : emptyMedicine()
  const stock = medicine && stockOf(medicine.id)
  pillsDraft.value = stock ? { left: stock.left, perDose: stock.perDose } : { left: '', perDose: '' }
  openedPills = pillsDraft.value.left
  editError.value = ''
  editor.value?.showModal()
  nameInput.value?.focus()
}

function removeTime(index: number) {
  draft.value.times.splice(index, 1)
}

function saveStock(id: string, before: string[] | undefined, times: string[]) {
  const { left, perDose } = pillsDraft.value
  if (left === '' || perDose === '') {
    delete data.stock[id]
    return
  }
  const stock = stockOf(id)
  // A changed number is a fresh count. Otherwise keep the record of doses already subtracted.
  data.stock[id] = !stock || left !== openedPills
    ? newStock(left, perDose, today.value, id, data.checks)
    : moveDoseTimes({ ...stock, perDose }, before ?? times, times)
}

function saveMedicine() {
  if (!draft.value.id && data.medicines.length >= MAX_MEDICINES) {
    editError.value = 'এই তালিকায় সর্বোচ্চ ১০০টি ওষুধ রাখা যায়।'
    return
  }
  const { left, perDose } = pillsDraft.value
  if ((left !== '' || perDose !== '') && (!isPillAmount(left) || left > MAX_PILLS || !isPillAmount(perDose) || !perDose || perDose > MAX_PILLS)) {
    editError.value = 'বাকি ওষুধের হিসাব রাখতে দুটি সংখ্যাই লিখুন। হিসাব না চাইলে দুটি ঘরই খালি রাখুন।'
    return
  }
  try {
    const [medicine] = parseSchedule(JSON.stringify({
      version: 1,
      medicines: [{ ...draft.value, id: draft.value.id || crypto.randomUUID() }],
    }))
    const index = data.medicines.findIndex(item => item.id === medicine.id)
    saveStock(medicine.id, data.medicines[index]?.times, medicine.times)
    if (index === -1) data.medicines.push(medicine)
    else data.medicines[index] = medicine
    persist()
    editor.value?.close()
    notice.value = 'সময়সূচি সংরক্ষণ করা হয়েছে।'
  } catch {
    editError.value = 'নাম, তারিখ ও সময় দেখুন। একই সময় একবার লিখুন এবং শেষ তারিখ শুরুর আগে দেবেন না।'
  }
}

function confirmRemoval(medicine: Medicine) {
  removeTarget.value = medicine
  removal.value?.showModal()
}

function removeMedicine() {
  const id = removeTarget.value?.id
  if (!id) return
  data.medicines = data.medicines.filter(medicine => medicine.id !== id)
  for (const key of Object.keys(data.checks)) {
    if (key.split('/')[1] === id) delete data.checks[key]
  }
  delete data.refills[id]
  delete data.stock[id]
  persist()
  removal.value?.close()
  notice.value = 'ওষুধ ও তার নেওয়ার ইতিহাস মুছে ফেলা হয়েছে।'
}

function recordRefill(medicine: Medicine) {
  data.refills = { ...data.refills, [medicine.id]: today.value }
  medicine.refill = ''
  persist()
  notice.value = 'রিফিলের তারিখ রাখা হয়েছে। পরের তারিখ ওষুধের তালিকা থেকে দিতে পারেন।'
}

function openRefill(medicine: Medicine) {
  if (!stockOf(medicine.id)) {
    recordRefill(medicine)
    return
  }
  refillTarget.value = medicine
  refillAmount.value = ''
  refillError.value = ''
  refillDialog.value?.showModal()
}

function saveRefill() {
  const medicine = data.medicines.find(item => item.id === refillTarget.value?.id)
  const stock = medicine && stockOf(medicine.id)
  const amount = refillAmount.value
  if (!medicine || !stock || !isPillAmount(amount) || !amount || amount > MAX_PILLS) {
    refillError.value = 'কতটি ওষুধ যোগ হলো তা লিখুন।'
    return
  }
  data.stock[medicine.id] = addPills(stock, amount)
  recordRefill(medicine)
  refillDialog.value?.close()
  notice.value = 'রিফিল যোগ হয়েছে। হাতে থাকা ওষুধ গুনে সংখ্যাটি মিলিয়ে নিন।'
}

function recordedRefill(history: Record<string, string>, id: string) {
  const date = Object.hasOwn(history, id) ? history[id] : undefined
  return date ? dateLabel.format(civilDate(date)) : ''
}

function download(name: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function exportCalendar() {
  const content = calendarText(data.medicines, new Date(), includeDetails.value)
  if (!content.includes('BEGIN:VEVENT')) {
    notice.value = 'ক্যালেন্ডারে দেওয়ার মতো পরবর্তী কোনো সময় নেই।'
    return
  }
  download('oshudh-reminders.ics', content, 'text/calendar;charset=utf-8')
  notice.value = 'ক্যালেন্ডারের ফাইল তৈরি হয়েছে। ফোনে আমদানি করে সময় ও অ্যালার্ম মিলিয়ে নিন।'
}

function exportSchedule() {
  const content = JSON.stringify({ version: 1, medicines: data.medicines }, null, 2)
  download('oshudh-schedule.json', content, 'application/json;charset=utf-8')
  notice.value = 'সময়সূচির ফাইল তৈরি হয়েছে। ফাইলে ব্যক্তিগত তথ্য রয়েছে।'
}

function downloadBackup() {
  download('oshudh-backup-' + today.value + '.json', exportBackup(data), 'application/json;charset=utf-8')
  backupMessage.value = 'ব্যক্তিগত ব্যাকআপ তৈরি হয়েছে। ফাইলটি নিরাপদ জায়গায় রাখুন।'
}

async function pickBackup(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  const selection = ++backupSelection
  backupPreview.value = null
  backupMessage.value = ''
  try {
    const backup = parseBackup(await file.text())
    if (selection === backupSelection) backupPreview.value = backup
  } catch {
    if (selection === backupSelection) backupMessage.value = 'এই ফাইলটি পড়া যায়নি। ওষুধসাথীর ব্যক্তিগত ব্যাকআপ ফাইল বেছে নিন।'
  }
}

function restoreBackup() {
  const backup = backupPreview.value
  if (!backup) return
  // An older backup has no pill counts, so none may be left over from this device.
  const restored = { ...backup, stock: backup.stock ?? {} }
  try {
    localStorage.setItem(storageKey, JSON.stringify({ ...restored, notifications: data.notifications }))
  } catch {
    backupMessage.value = 'এই ডিভাইসে ব্যাকআপ সংরক্ষণ করা যায়নি। বর্তমান তথ্য আগের মতো আছে।'
    return
  }
  Object.assign(data, restored)
  storageError.value = ''
  backupPreview.value = null
  backupMessage.value = 'ব্যাকআপ থেকে সময়সূচি ও ইতিহাস ফিরিয়ে আনা হয়েছে।'
}

async function pickImport(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  importMessage.value = ''
  importPreview.value = null
  try {
    if (file.size > 1_000_000) throw new Error('File too large')
    importPreview.value = parseSchedule(await file.text())
    if (!importPreview.value.length) importMessage.value = 'এই ফাইলে কোনো ওষুধ নেই।'
  } catch {
    importMessage.value = 'ফাইলটি পড়া যায়নি। ওষুধসাথী থেকে রপ্তানি করা সঠিক JSON ফাইল বেছে নিন।'
  }
}

function addImported() {
  if (!importPreview.value) return
  // Keep a shared schedule's ID so importing it again cannot create a second checklist.
  const signature = ({ name, times, start, end }: Medicine) => JSON.stringify([name, times, start, end])
  const existing = new Set(data.medicines.map(signature))
  const ids = new Set(data.medicines.map(medicine => medicine.id))
  const additions = []
  for (const medicine of importPreview.value) {
    const key = signature(medicine)
    if (!ids.has(medicine.id) && !existing.has(key)) {
      additions.push(medicine)
      existing.add(key)
    }
  }
  if (data.medicines.length + additions.length > MAX_MEDICINES) {
    importMessage.value = 'সব ওষুধ যোগ করলে তালিকায় ১০০টির বেশি হয়ে যাবে।'
    return
  }
  data.medicines.push(...additions)
  persist()
  const skipped = importPreview.value.length - additions.length
  importMessage.value = `${digits.format(additions.length)}টি সময়সূচি যোগ হয়েছে।`
  if (skipped) importMessage.value += ` আগে থাকা ${digits.format(skipped)}টি বাদ গেছে। বদলাতে ওষুধের তালিকা থেকে সম্পাদনা করুন।`
  importPreview.value = null
}

let lastTick = new Date()
let tickId: number | undefined

function tick() {
  const now = new Date()
  const wasFollowingToday = pickedDay.value === today.value
  currentTime.value = now
  if (wasFollowingToday) pickedDay.value = today.value
  const previous = lastTick
  lastTick = now
  // Follow permission changes made in browser settings while the app is open.
  if (permission.value !== 'unsupported' && 'Notification' in window) permission.value = Notification.permission
  if (!data.notifications || permission.value !== 'granted') return
  if (!hasNewDueDose(data.medicines, data.checks, previous, now)) return
  try {
    new Notification('ওষুধের সময় হয়েছে', { body: 'ওষুধসাথীতে আপনার দৈনিক তালিকা দেখুন।', tag: 'oshudh-due' })
  } catch {
    permission.value = 'unsupported'
    data.notifications = false
    persist()
  }
}

async function toggleNotifications() {
  if (data.notifications && permission.value === 'granted') {
    data.notifications = false
    persist()
    return
  }
  if (permission.value === 'unsupported') return
  try {
    permission.value = await Notification.requestPermission()
    if (permission.value === 'granted') {
      const test = new Notification('ওষুধসাথীর বিজ্ঞপ্তি চালু', { body: 'অ্যাপ খোলা থাকলে সময়ের বিজ্ঞপ্তি পাবেন।', tag: 'oshudh-test' })
      window.setTimeout(() => test.close(), 4000)
      lastTick = new Date()
      data.notifications = true
      persist()
    }
  } catch {
    permission.value = 'unsupported'
  }
}

function onStorage(event: StorageEvent) {
  if (event.key === storageKey || event.key === null) Object.assign(data, readSaved())
}

onMounted(() => {
  tickId = window.setInterval(tick, 1000)
  document.addEventListener('visibilitychange', tick)
  window.addEventListener('storage', onStorage)
})

onUnmounted(() => {
  clearInterval(tickId)
  document.removeEventListener('visibilitychange', tick)
  window.removeEventListener('storage', onStorage)
})
</script>

<template>
  <a class="skip" href="#main">মূল অংশে যান</a>
  <header class="topbar">
    <div class="topbar-inner">
      <button type="button" class="brand" @click="active = 'today'">
        <span class="brand-mark"><Pill aria-hidden="true" /></span>
        ওষুধসাথী
      </button>
      <div class="header-actions">
        <span class="private"><ShieldCheck aria-hidden="true" :size="19" /> তথ্য এই ডিভাইসে থাকে</span>
        <ThemeToggle light-label="হালকা থিম চালু করুন" dark-label="গাঢ় থিম চালু করুন" />
      </div>
    </div>
  </header>
  <main id="main" class="shell">
    <nav class="navigation" aria-label="মূল নেভিগেশন">
      <button v-for="tab in tabs" :key="tab.id" type="button" class="nav-item"
        :aria-current="active === tab.id ? 'page' : undefined" @click="active = tab.id">
        <component :is="tab.icon" :size="22" aria-hidden="true" />
        {{ tab.label }}
      </button>
    </nav>
    <p v-if="storageError" class="alert" role="alert">{{ storageError }}</p>
    <p v-if="notice" class="message" role="status">
      {{ notice }}
      <button class="icon quiet" type="button" aria-label="বার্তা বন্ধ করুন" @click="notice = ''"><X :size="20" /></button>
    </p>

    <section v-if="active === 'today'" aria-labelledby="day-heading">
      <div class="heading">
        <div>
          <p class="date-header">{{ dateLabel.format(civilDate(pickedDay)) }}</p>
          <h1 id="day-heading">{{ pickedDay === today ? 'আজকের ওষুধ' : 'দিনের ওষুধ' }}</h1>
        </div>
        <button class="button primary" type="button" @click="openEditor()"><Plus aria-hidden="true" /> নতুন ওষুধ</button>
      </div>

      <div class="daily-grid">
        <section class="panel itinerary" aria-labelledby="checklist-heading">
          <div class="panel-heading">
            <h2 id="checklist-heading"><Clock3 aria-hidden="true" /> সময়ের তালিকা</h2>
            <div class="day-controls">
              <button class="icon outline" type="button" aria-label="আগের দিন" @click="changeDay(-1)"><ChevronLeft /></button>
              <button class="button outline today-button" type="button" @click="pickedDay = today">আজ</button>
              <button class="icon outline" type="button" aria-label="পরের দিন" @click="changeDay(1)"><ChevronRight /></button>
            </div>
          </div>
          <div v-if="slots.length" class="progress-block">
            <div class="progress-label">
              <span>{{ digits.format(slots.length) }} বারের মধ্যে {{ digits.format(checkedCount) }} বার নেওয়া হয়েছে</span>
              <strong v-if="dueCount">{{ digits.format(dueCount) }} বারের সময় হয়েছে</strong>
            </div>
            <progress :value="checkedCount" :max="slots.length" aria-label="ওষুধ নেওয়ার অগ্রগতি" />
          </div>
          <ul v-if="slots.length" class="slots">
            <li v-for="slot in slots" :key="checkKey(slot, pickedDay)" class="slot"
              :class="{ checked: isChecked(slot), due: isDue(slot) }">
              <time :datetime="slot.time">{{ formatTime(slot.time) }}</time>
              <div class="slot-copy">
                <strong>{{ slot.medicine.name }}</strong>
                <p v-if="slot.medicine.instructions">{{ slot.medicine.instructions }}</p>
                <span v-if="isDue(slot)" class="slot-status">সময় হয়েছে</span>
                <p v-if="stockOf(slot.medicine.id)" class="stock" :class="{ 'stock-low': isLow(slot.medicine) }">{{ stockText(slot.medicine) }}</p>
              </div>
              <button v-if="pickedDay <= today" class="button check-button" type="button"
                :aria-pressed="isChecked(slot)"
                :aria-label="`${slot.medicine.name}, ${formatTime(slot.time)} · ${isChecked(slot) ? 'নেওয়া হয়েছে' : 'নেওয়া হয়েছে হিসেবে টিক দিন'}`"
                @click="toggleCheck(slot)">
                <Check v-if="isChecked(slot)" aria-hidden="true" :size="20" />
                {{ isChecked(slot) ? 'নেওয়া হয়েছে' : 'টিক দিন' }}
              </button>
            </li>
          </ul>
          <div v-else class="empty">
            <span class="empty-icon"><ClipboardList aria-hidden="true" :size="31" /></span>
            <h3>এই দিনের তালিকা খালি</h3>
            <p>{{ data.medicines.length ? 'আগের বা পরের দিন দেখতে তীর ব্যবহার করুন।' : 'ওষুধের নাম ও আপনার নির্ধারিত সময় যোগ করলে এখানে দেখা যাবে।' }}</p>
            <button v-if="!data.medicines.length" class="button outline empty-action" type="button" @click="openEditor()"><Plus aria-hidden="true" /> প্রথম ওষুধ যোগ করুন</button>
          </div>
        </section>

        <aside class="sidebar">
          <section class="panel side-panel" aria-labelledby="refill-heading">
            <div class="side-icon refill-icon"><PackagePlus aria-hidden="true" /></div>
            <h2 id="refill-heading">রিফিলের হিসাব</h2>
            <ul v-if="refills.length" class="refills">
              <li v-for="medicine in refills" :key="medicine.id">
                <strong>{{ medicine.name }}</strong>
                <p :class="{ 'refill-due': medicine.refill <= today }">
                  {{ medicine.refill <= today ? 'রিফিলের তারিখ হয়েছে · ' : '' }}{{ briefDate.format(civilDate(medicine.refill)) }}
                </p>
                <button type="button" class="button outline" @click="openRefill(medicine)"><Check aria-hidden="true" :size="18" /> রিফিল করেছি</button>
              </li>
            </ul>
            <p v-else>ওষুধ যোগ বা সম্পাদনার সময় পরের রিফিলের তারিখ দিতে পারেন।</p>
            <template v-if="lowMedicines.length">
              <h3 class="low-heading">ওষুধ কমে এসেছে</h3>
              <ul class="refills">
                <li v-for="medicine in lowMedicines" :key="medicine.id">
                  <strong>{{ medicine.name }}</strong>
                  <p class="refill-due">{{ stockText(medicine) }}</p>
                  <button type="button" class="button outline" :aria-label="`${medicine.name} · রিফিল যোগ করুন`" @click="openRefill(medicine)"><PackagePlus aria-hidden="true" :size="18" /> রিফিল যোগ করুন</button>
                </li>
              </ul>
            </template>
          </section>
          <section class="panel side-panel note-panel" aria-labelledby="reminder-heading">
            <div class="side-icon reminder-icon"><Bell aria-hidden="true" /></div>
            <h2 id="reminder-heading">রিমাইন্ডার</h2>
            <p>{{ closedNotice }}</p>
            <button type="button" class="button outline" @click="active = 'sharing'">রিমাইন্ডার সেটিংস</button>
          </section>
        </aside>
      </div>
    </section>

    <section v-else-if="active === 'medicines'" aria-labelledby="list-heading">
      <div class="heading">
        <h1 id="list-heading">ওষুধের তালিকা</h1>
        <button class="button primary" type="button" @click="openEditor()"><Plus aria-hidden="true" /> নতুন ওষুধ</button>
      </div>
      <ul v-if="data.medicines.length" class="medicine-list">
        <li v-for="medicine in data.medicines" :key="medicine.id" class="panel medicine">
          <div>
            <h2>{{ medicine.name }}</h2>
            <p v-if="medicine.instructions" class="instructions">{{ medicine.instructions }}</p>
            <p>প্রতিদিন {{ medicine.times.map(formatTime).join(' · ') }}</p>
            <p>শুরু {{ briefDate.format(civilDate(medicine.start)) }}<template v-if="medicine.end"> · শেষ {{ briefDate.format(civilDate(medicine.end)) }}</template></p>
            <p v-if="medicine.refill">পরের রিফিল {{ briefDate.format(civilDate(medicine.refill)) }}</p>
            <p v-if="stockOf(medicine.id)" :class="{ 'stock-low': isLow(medicine) }">{{ isLow(medicine) ? 'কমে এসেছে · ' : '' }}{{ stockText(medicine) }}</p>
            <p v-if="recordedRefill(data.refills, medicine.id)">শেষ রিফিল {{ recordedRefill(data.refills, medicine.id) }}</p>
          </div>
          <div class="medicine-actions">
            <button v-if="stockOf(medicine.id)" class="button outline" type="button" @click="openRefill(medicine)"><PackagePlus :size="18" aria-hidden="true" /> রিফিল যোগ করুন</button>
            <button class="button outline" type="button" @click="openEditor(medicine)"><Pencil :size="18" aria-hidden="true" /> সম্পাদনা</button>
            <button class="button danger-outline" type="button" @click="confirmRemoval(medicine)"><Trash2 :size="18" aria-hidden="true" /> মুছুন</button>
          </div>
        </li>
      </ul>
      <div v-else class="panel empty">
        <span class="empty-icon"><Pill aria-hidden="true" :size="30" /></span>
        <h2>এখনো কোনো ওষুধ যোগ করা হয়নি</h2>
        <p>নতুন ওষুধ বোতাম থেকে প্রতিদিনের সময় লিখুন।</p>
      </div>
    </section>

    <section v-else aria-labelledby="sharing-heading">
      <div class="heading"><h1 id="sharing-heading">শেয়ার ও সেটিংস</h1></div>
      <div class="settings-grid">
        <section class="panel settings-panel">
          <h2><Bell aria-hidden="true" /> ব্রাউজার বিজ্ঞপ্তি</h2>
          <p>সময় হলে দৈনিক তালিকায় দেখা যাবে। চাইলে এই ব্রাউজারে সাধারণ বিজ্ঞপ্তিও চালু করুন।</p>
          <p class="boundary">{{ closedNotice }}</p>
          <p v-if="permission === 'unsupported'" role="status">এই ব্রাউজারে অ্যাপ খোলা অবস্থার বিজ্ঞপ্তি ব্যবহার করা যাচ্ছে না।</p>
          <p v-else-if="permission === 'denied'" role="status">ব্রাউজার বিজ্ঞপ্তির অনুমতি দেয়নি। ব্রাউজারের সাইট সেটিংস থেকে অনুমতি বদলাতে পারেন।</p>
          <button v-else class="button outline" type="button" :aria-pressed="data.notifications && permission === 'granted'" @click="toggleNotifications">
            {{ data.notifications && permission === 'granted' ? 'বিজ্ঞপ্তি বন্ধ করুন' : 'বিজ্ঞপ্তি চালু করুন' }}
          </button>
        </section>

        <section class="panel settings-panel">
          <h2><CalendarDays aria-hidden="true" /> ফোনের ক্যালেন্ডার</h2>
          <p>পরবর্তী সময়গুলোর জন্য .ics ফাইল তৈরি করুন। আমদানি করে ফোনে সময়, পুনরাবৃত্তি ও অ্যালার্ম ঠিক আছে কিনা মিলিয়ে নিন।</p>
          <p class="boundary">{{ closedNotice }} আমদানি করা অ্যালার্ম ফোনের ক্যালেন্ডার চালায়। ক্যালেন্ডারটি অন্যদের সাথে শেয়ার করা বা ক্লাউডে সিঙ্ক হতে পারে।</p>
          <label class="check-label"><input v-model="includeDetails" type="checkbox" /> ওষুধের নাম ও লেখা নির্দেশনা ফাইলে রাখুন</label>
          <p class="hint">সাধারণ ফাইলেও ওষুধ নেওয়ার সময়গুলো থাকে। সময়সূচি বদলালে ফোনের ক্যালেন্ডারেও আলাদা করে বদলান।</p>
          <button class="button outline" type="button" :disabled="!data.medicines.length" @click="exportCalendar"><Download aria-hidden="true" :size="20" /> ক্যালেন্ডার ফাইল</button>
        </section>

        <section class="panel settings-panel schedule-sharing">
          <h2><FileJson aria-hidden="true" /> পরিবারের সাথে সময়সূচি শেয়ার</h2>
          <p>JSON ফাইলে ওষুধের নাম, লেখা নির্দেশনা, সময় এবং রিফিলের পরের তারিখ থাকে। ফাইলটি শুধু বিশ্বস্ত ব্যক্তিকে দিন। নেওয়ার টিক, বাকি ওষুধের সংখ্যা ও শেষ রিফিলের ইতিহাস এই ডিভাইসে থাকে।</p>
          <p class="boundary">অন্য ডিভাইসে ফাইল খুলে সময়সূচি যোগ করতে হবে। দুই ডিভাইসে পরের পরিবর্তনগুলো আলাদা থাকবে।</p>
          <div class="button-row">
            <button class="button outline" type="button" :disabled="!data.medicines.length" @click="exportSchedule"><Download aria-hidden="true" :size="20" /> সময়সূচি রপ্তানি</button>
            <button class="button outline" type="button" @click="fileInput?.click()"><FileUp aria-hidden="true" :size="20" /> সময়সূচি আমদানি</button>
            <input ref="fileInput" type="file" accept=".json,application/json" hidden @change="pickImport" />
          </div>
          <p v-if="importMessage" role="status">{{ importMessage }}</p>
          <div v-if="importPreview?.length" class="import-preview">
            <h3>ফাইলে {{ digits.format(importPreview.length) }}টি ওষুধ</h3>
            <ul>
              <li v-for="medicine in importPreview" :key="medicine.id">
                {{ medicine.name }} · {{ medicine.times.map(formatTime).join(' · ') }}
                <template v-if="existingSchedules.has(medicine.id)">
                  <strong> · আগে থেকেই আছে</strong>
                  <span v-if="existingSchedules.get(medicine.id)?.times.join() !== medicine.times.join()">
                    · বর্তমানে {{ existingSchedules.get(medicine.id)?.times.map(formatTime).join(' · ') }}
                  </span>
                </template>
              </li>
            </ul>
            <p class="hint">নতুন সময়সূচি যোগ হবে। আগে থাকা সময়সূচি বদলাতে ওষুধের তালিকা থেকে সম্পাদনা করুন।</p>
            <div class="button-row">
              <button type="button" class="button primary" @click="addImported">সময়সূচি যোগ করুন</button>
              <button type="button" class="button outline" @click="importPreview = null">বাতিল</button>
            </div>
          </div>
        </section>

        <section class="panel settings-panel">
          <h2><FileJson aria-hidden="true" /> ব্যক্তিগত ব্যাকআপ</h2>
          <p>ওষুধের সময়সূচি, নেওয়ার টিক, বাকি ওষুধের সংখ্যা এবং শেষ রিফিলের তারিখ একটি ফাইলে রাখুন। ফাইলটি নিরাপদ জায়গায় রাখুন।</p>
          <div class="button-row">
            <button class="button outline" type="button" @click="downloadBackup"><Download aria-hidden="true" :size="20" /> ব্যাকআপ ডাউনলোড</button>
            <button class="button outline" type="button" @click="backupInput?.click()"><FileUp aria-hidden="true" :size="20" /> ব্যাকআপ বেছে নিন</button>
            <input ref="backupInput" type="file" accept=".json,application/json" hidden @change="pickBackup" />
          </div>
          <p v-if="backupMessage" role="status">{{ backupMessage }}</p>
          <div v-if="backupPreview" class="import-preview">
            <h3>ব্যাকআপে যা আছে</h3>
            <p>{{ digits.format(backupPreview.medicines.length) }}টি ওষুধ · {{ digits.format(Object.keys(backupPreview.checks).length) }}টি নেওয়ার টিক · {{ digits.format(Object.keys(backupPreview.refills).length) }}টি শেষ রিফিলের তারিখ<template v-if="backupPreview.stock"> · {{ digits.format(Object.keys(backupPreview.stock).length) }}টি ওষুধের বাকি সংখ্যা</template></p>
            <ul v-if="backupPreview.medicines.length">
              <li v-for="medicine in backupPreview.medicines" :key="medicine.id">
                {{ medicine.name }} · {{ medicine.times.map(formatTime).join(' · ') }}
                <template v-if="recordedRefill(backupPreview.refills, medicine.id)"> · শেষ রিফিল {{ recordedRefill(backupPreview.refills, medicine.id) }}</template>
              </li>
            </ul>
            <p class="boundary">ফিরিয়ে আনলে এই ডিভাইসের বর্তমান ওষুধের তালিকা ও ইতিহাস ফাইলের তথ্য দিয়ে প্রতিস্থাপিত হবে।</p>
            <div class="button-row">
              <button type="button" class="button primary" @click="restoreBackup">ব্যাকআপ ফিরিয়ে আনুন</button>
              <button type="button" class="button outline" @click="backupPreview = null">বাতিল</button>
            </div>
          </div>
        </section>
      </div>
    </section>
  </main>

  <dialog ref="editor" aria-labelledby="editor-heading">
    <form @submit.prevent="saveMedicine">
      <div class="dialog-top">
        <h2 id="editor-heading">{{ draft.id ? 'ওষুধ সম্পাদনা' : 'নতুন ওষুধ' }}</h2>
        <button type="button" class="icon quiet" aria-label="বন্ধ করুন" @click="editor?.close()"><X /></button>
      </div>
      <p class="hint">আপনার কাছে থাকা সময় ও নির্দেশনা হুবহু লিখুন। {{ closedNotice }}</p>
      <label class="field">ওষুধের নাম <input ref="nameInput" v-model="draft.name" required maxlength="100" /></label>
      <label class="field">আপনার লেখা নির্দেশনা (ঐচ্ছিক) <textarea v-model="draft.instructions" rows="2" maxlength="500"></textarea></label>
      <fieldset>
        <legend>প্রতিদিনের সময়</legend>
        <div v-for="(_, i) in draft.times" :key="i" class="time-field">
          <input v-model="draft.times[i]" :aria-label="`ওষুধের সময় ${digits.format(i + 1)}`" type="time" required />
          <button v-if="draft.times.length > 1" type="button" class="icon outline" :aria-label="`সময় ${digits.format(i + 1)} বাদ দিন`" @click="removeTime(i)"><X :size="19" /></button>
        </div>
        <button v-if="draft.times.length < MAX_TIMES" class="button outline" type="button" @click="draft.times.push('')"><Plus :size="18" aria-hidden="true" /> আরেকটি সময়</button>
      </fieldset>
      <div class="dates">
        <label class="field">শুরুর তারিখ <input v-model="draft.start" type="date" required /></label>
        <label class="field">শেষের তারিখ (ঐচ্ছিক) <input v-model="draft.end" type="date" :min="draft.start" /></label>
      </div>
      <label class="field">পরের রিফিলের তারিখ (ঐচ্ছিক) <input v-model="draft.refill" type="date" /></label>
      <fieldset>
        <legend>বাকি ওষুধের হিসাব (ঐচ্ছিক)</legend>
        <p id="pills-hint" class="hint">এখন হাতে থাকা ওষুধ গুনে লিখুন। এরপর টিক দিলে সংখ্যা কমবে। গোনার আগে দেওয়া টিক ও আগের দিনের টিকে সংখ্যা বদলাবে না। এটি শুধু টিকের ভিত্তিতে একটি আনুমানিক হিসাব। খালি রাখলে কোনো হিসাব হবে না।</p>
        <div class="dates">
          <label class="field">এখন কতটি আছে <input v-model.number="pillsDraft.left" type="number" inputmode="decimal" min="0" :max="MAX_PILLS" step="0.25" aria-describedby="pills-hint" /></label>
          <label class="field">প্রতিবারে কতটি লেখা আছে <input v-model.number="pillsDraft.perDose" type="number" inputmode="decimal" min="0.25" :max="MAX_PILLS" step="0.25" aria-describedby="pills-hint" /></label>
        </div>
      </fieldset>
      <p v-if="editError" class="alert" role="alert">{{ editError }}</p>
      <div class="button-row">
        <button type="submit" class="button primary">সংরক্ষণ করুন</button>
        <button type="button" class="button outline" @click="editor?.close()">বাতিল</button>
      </div>
    </form>
  </dialog>

  <dialog ref="refillDialog" aria-labelledby="add-refill-heading">
    <form @submit.prevent="saveRefill">
      <div class="dialog-top">
        <h2 id="add-refill-heading">রিফিল যোগ করুন</h2>
        <button type="button" class="icon quiet" aria-label="বন্ধ করুন" @click="refillDialog?.close()"><X /></button>
      </div>
      <p v-if="refillTarget" class="hint">{{ refillTarget.name }} · {{ stockText(refillTarget) }}</p>
      <label class="field">কতটি নতুন ওষুধ যোগ হলো <input v-model.number="refillAmount" type="number" inputmode="decimal" min="0.25" :max="MAX_PILLS" step="0.25" required /></label>
      <p class="hint">আগের সংখ্যার সাথে যোগ হবে এবং আজকের তারিখ শেষ রিফিল হিসেবে থাকবে।</p>
      <p v-if="refillError" class="alert" role="alert">{{ refillError }}</p>
      <div class="button-row">
        <button type="submit" class="button primary">যোগ করুন</button>
        <button type="button" class="button outline" @click="refillDialog?.close()">বাতিল</button>
      </div>
    </form>
  </dialog>

  <dialog ref="removal" aria-labelledby="remove-heading">
    <div class="dialog-top"><h2 id="remove-heading">ওষুধটি মুছবেন?</h2></div>
    <p>{{ removeTarget?.name }} ও এর নেওয়া এবং রিফিলের ইতিহাস এই ডিভাইস থেকে মুছে যাবে।</p>
    <div class="button-row">
      <button type="button" class="button outline" autofocus @click="removal?.close()">বাতিল</button>
      <button type="button" class="button danger-outline" @click="removeMedicine">মুছে ফেলুন</button>
    </div>
  </dialog>
</template>
