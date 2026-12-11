// Sleep timer for Listen mode: stop gently after a set number of minutes,
// or at the end of the current chapter. Lives only in memory while listening.

export type SleepChoice = 'off' | 'chapter' | 15 | 30 | 45
export const SLEEP_CHOICES: SleepChoice[] = ['off', 'chapter', 15, 30, 45]

export interface SleepState {
  choice: SleepChoice
  /** Epoch ms when a timed sleep expires, if timed. */
  until?: number
}

export function createSleepTimer(onExpire: () => void, onChange: () => void) {
  let state: SleepState = { choice: 'off' }
  let timer = 0
  let tick = 0

  const stopTimers = () => {
    clearTimeout(timer); timer = 0
    clearInterval(tick); tick = 0
  }

  const clear = () => {
    stopTimers()
    if (state.choice === 'off') return
    state = { choice: 'off' }
    onChange()
  }

  const check = (now = Date.now()): boolean => {
    if (state.until === undefined) return false
    if (now >= state.until) {
      stopTimers()
      state = { choice: 'off' }
      onExpire()
      onChange()
      return true
    }
    return false
  }

  const set = (choice: SleepChoice, now = Date.now()) => {
    stopTimers()
    if (choice === 'off' || choice === 'chapter') {
      state = { choice }
      onChange()
      return
    }
    const ms = choice * 60_000
    state = { choice, until: now + ms }
    timer = window.setTimeout(() => check(), ms)
    tick = window.setInterval(() => { if (!check()) onChange() }, 30_000)
    onChange()
  }

  /** Called at a chapter boundary: returns true when reading should pause here. */
  const atChapterEnd = (): boolean => {
    if (state.choice !== 'chapter') return false
    clear()
    return true
  }

  const status = (now = Date.now()): { active: boolean; choice: SleepChoice; remainingMin?: number } => {
    if (state.choice === 'off') return { active: false, choice: 'off' }
    if (state.choice === 'chapter') return { active: true, choice: 'chapter' }
    const left = Math.max(1, Math.ceil(((state.until ?? now) - now) / 60_000))
    return { active: true, choice: state.choice, remainingMin: left }
  }

  return { set, clear, check, atChapterEnd, status }
}
