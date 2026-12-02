import { useState } from 'react'
import { renderElement } from '@ui-sdk/react/primitive'
import { Minus, Plus, Settings2, Volume2, VolumeX } from 'lucide-react'
import { BottomSheet, SheetChips, SheetSection } from '@/components/BottomSheet'
import { TimerFaceIcon } from '@/components/FocusRing'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Switch } from '@/components/ui/switch'
import { useFocusPrefs } from '@/hooks/useFocusPrefs'
import { useIsDesktop } from '@/hooks/useMediaQuery'
import { playChime, unlockAudio } from '@/lib/chime'
import { formatDuration } from '@/lib/focus'
import { FOCUS_LIMITS, setFocusPrefs, type TimerFace } from '@/lib/focus-prefs'
import { previewRunningSound } from '@/lib/running-sound'
import type { AlarmSound, RunningSound } from '@/lib/soundscapes'
import type { FocusMode } from '@/lib/types'

// The values a stepper walks through: a minute at a time while short, fives up
// to the hour, then quarter hours. A stored value between two of them (27, say)
// steps to its neighbours.
const MINUTES = [1, 2, 3, 4, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 75, 90, 105, 120, 135, 150, 165, 180]
const QUARTER_HOURS = Array.from({ length: 48 }, (_, i) => (i + 1) * 15)
const SESSIONS = [2, 3, 4, 5, 6, 7, 8]

const minutes = (n: number) => `${n} min`

// The timer's settings, for this device: countdown or stopwatch, the Pomodoro
// rhythm, the sounds, what happens when a phase ends, and the daily goal. They
// live here rather than on the Focus screen, which keeps to the timer itself.
// Each change applies at once; a session already running keeps the length it
// started with.
export function FocusSettings() {
  return (
    <SettingsButton label="Focus settings">
      <SettingsBody />
    </SettingsButton>
  )
}

// The countdown Timer's settings: the same sounds and the same screen switch.
export function TimerSettings() {
  const prefs = useFocusPrefs()
  return (
    <SettingsButton label="Timer settings">
      <FaceSection />
      <SoundSection />
      <SheetSection>
        <SwitchRow
          label="Keep the screen on"
          checked={prefs.keepScreenOn}
          onChange={(keepScreenOn) => setFocusPrefs({ keepScreenOn })}
        />
      </SheetSection>
    </SettingsButton>
  )
}

// Sound on or off in one tap, mid-session, without going through the settings.
export function SoundToggle() {
  const { sound } = useFocusPrefs()
  return (
    <Button
      variant="outline"
      size="icon"
      aria-label={sound ? 'Turn sound off' : 'Turn sound on'}
      title={sound ? 'Turn sound off' : 'Turn sound on'}
      className="relative after:absolute after:-inset-1"
      onClick={() => {
        // Turning it on is a tap, which is when iOS lets it play.
        if (!sound) unlockAudio()
        setFocusPrefs({ sound: !sound })
      }}
    >
      {sound ? <Volume2 className="size-4" /> : <VolumeX className="size-4" />}
    </Button>
  )
}

function SettingsButton({ label, children }: { label: string; children: React.ReactNode }) {
  const desktop = useIsDesktop()
  const [open, setOpen] = useState(false)
  // The after: overlay grows the 36px button to a 44px touch target.
  const trigger = (
    <Button variant="outline" size="icon" aria-label={label} className="relative after:absolute after:-inset-1">
      <Settings2 className="size-4" />
    </Button>
  )
  if (desktop) {
    return (
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger render={trigger} />
        <PopoverContent align="end" className="max-h-[80dvh] w-88 overflow-y-auto p-0 py-1" aria-label={label}>
          {children}
        </PopoverContent>
      </Popover>
    )
  }
  return (
    <>
      {renderElement('button', { onClick: () => setOpen(true) }, trigger)}
      <BottomSheet open={open} onOpenChange={setOpen} title={label}>
        {open && children}
      </BottomSheet>
    </>
  )
}

// How the time is drawn, on Focus and the Timer alike. It changes behind the
// popover as you pick, so there's no preview to show.
const FACES: { value: TimerFace; label: string }[] = [
  { value: 'ring', label: 'Ring' },
  { value: 'ticks', label: 'Ticks' },
  { value: 'bar', label: 'Bar' },
  { value: 'digits', label: 'Digits' },
]

function FaceSection() {
  const { timerFace } = useFocusPrefs()
  return (
    <SheetSection label="Style">
      <SheetChips
        wrap
        value={timerFace}
        choices={FACES.map((f) => ({ ...f, icon: <TimerFaceIcon face={f.value} /> }))}
        onSelect={(value) => setFocusPrefs({ timerFace: value as TimerFace })}
      />
    </SheetSection>
  )
}

// Every choice plays what it picks, since a name doesn't say what rain sounds
// like here. A tap is also when iOS allows it.
function SoundSection() {
  const prefs = useFocusPrefs()
  const caption = 'px-4 pt-2 text-[13px] text-muted-foreground'
  return (
    <SheetSection label="Sound">
      <SwitchRow label="Play sounds" checked={prefs.sound} onChange={(sound) => setFocusPrefs({ sound })} />
      {prefs.sound && (
        <>
          <p className={caption}>While it runs</p>
          <SheetChips
            wrap
            value={prefs.runningSound}
            choices={[
              { value: 'none', label: 'Off' },
              { value: 'tick', label: 'Ticking' },
              { value: 'rain', label: 'Rain' },
              { value: 'waves', label: 'Waves' },
              { value: 'brown', label: 'Brown noise' },
            ]}
            onSelect={(value) => {
              const runningSound = value as RunningSound
              unlockAudio()
              setFocusPrefs({ runningSound })
              previewRunningSound(runningSound)
            }}
          />
          <p className={caption}>When time's up</p>
          <SheetChips
            value={prefs.alarmSound}
            choices={[
              { value: 'bell', label: 'Bell' },
              { value: 'gong', label: 'Gong' },
              { value: 'beeps', label: 'Beeps' },
            ]}
            onSelect={(value) => {
              const alarmSound = value as AlarmSound
              unlockAudio()
              setFocusPrefs({ alarmSound })
              playChime('focus', alarmSound)
            }}
          />
        </>
      )}
    </SheetSection>
  )
}

function SettingsBody() {
  const prefs = useFocusPrefs()
  return (
    <>
      <SheetSection label="Timer">
        <SheetChips
          value={prefs.mode}
          choices={[
            { value: 'timer', label: 'Countdown' },
            { value: 'stopwatch', label: 'Stopwatch' },
          ]}
          onSelect={(mode) => setFocusPrefs({ mode: mode as FocusMode })}
        />
        <StepperRow
          label="Focus"
          value={prefs.focusMinutes}
          steps={MINUTES}
          limits={FOCUS_LIMITS.focusMinutes}
          format={minutes}
          onChange={(focusMinutes) => setFocusPrefs({ focusMinutes })}
        />
        <StepperRow
          label="Short break"
          value={prefs.shortBreakMinutes}
          steps={MINUTES}
          limits={FOCUS_LIMITS.shortBreakMinutes}
          format={minutes}
          onChange={(shortBreakMinutes) => setFocusPrefs({ shortBreakMinutes })}
        />
        <StepperRow
          label="Long break"
          value={prefs.longBreakMinutes}
          steps={MINUTES}
          limits={FOCUS_LIMITS.longBreakMinutes}
          format={minutes}
          onChange={(longBreakMinutes) => setFocusPrefs({ longBreakMinutes })}
        />
        <StepperRow
          label="Long break after"
          value={prefs.longBreakEvery}
          steps={SESSIONS}
          limits={FOCUS_LIMITS.longBreakEvery}
          format={(n) => `${n} sessions`}
          onChange={(longBreakEvery) => setFocusPrefs({ longBreakEvery })}
        />
      </SheetSection>
      <FaceSection />
      <SoundSection />
      <SheetSection label="Daily goal">
        <StepperRow
          label="Focus a day"
          value={prefs.dailyGoalMinutes}
          steps={QUARTER_HOURS}
          limits={FOCUS_LIMITS.dailyGoalMinutes}
          format={(n) => formatDuration(n * 60)}
          onChange={(dailyGoalMinutes) => setFocusPrefs({ dailyGoalMinutes })}
        />
      </SheetSection>
      <SheetSection>
        <SwitchRow
          label="Start breaks automatically"
          checked={prefs.autoStartBreak}
          onChange={(autoStartBreak) => setFocusPrefs({ autoStartBreak })}
        />
        <SwitchRow
          label="Keep the screen on"
          checked={prefs.keepScreenOn}
          onChange={(keepScreenOn) => setFocusPrefs({ keepScreenOn })}
        />
      </SheetSection>
    </>
  )
}

function StepperRow({
  label,
  value,
  steps,
  limits: [lo, hi],
  format,
  onChange,
}: {
  label: string
  value: number
  steps: number[]
  limits: readonly [number, number]
  format: (n: number) => string
  onChange: (n: number) => void
}) {
  const down = [...steps].reverse().find((n) => n < value && n >= lo)
  const up = steps.find((n) => n > value && n <= hi)
  const step = 'relative flex size-9 shrink-0 items-center justify-center rounded-full border border-border transition-[scale] duration-150 ease-out-quint active:scale-[0.97] active:bg-accent disabled:opacity-40 after:absolute after:-inset-1 [&_svg]:size-4'
  return (
    <div className="flex h-12 items-center gap-2 px-4">
      <span className="min-w-0 flex-1 truncate text-[15px] md:text-sm">{label}</span>
      <button
        type="button"
        className={step}
        disabled={down === undefined}
        onClick={() => down !== undefined && onChange(down)}
        aria-label={`Less: ${label}`}
      >
        <Minus />
      </button>
      <span className="num w-24 text-center text-sm font-medium" aria-live="polite">
        {format(value)}
      </span>
      <button
        type="button"
        className={step}
        disabled={up === undefined}
        onClick={() => up !== undefined && onChange(up)}
        aria-label={`More: ${label}`}
      >
        <Plus />
      </button>
    </div>
  )
}

// A label wrapped round the switch, so the whole row toggles it.
function SwitchRow({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex h-12 cursor-pointer items-center gap-3 px-4">
      <span className="min-w-0 flex-1 truncate text-[15px] md:text-sm">{label}</span>
      <Switch checked={checked} onCheckedChange={onChange} />
    </label>
  )
}
