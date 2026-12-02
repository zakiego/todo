import type { CSSProperties, HTMLAttributes, ReactNode } from 'react'
import { CalendarClock, CalendarDays, Check, Flag, Inbox, Plus, Search, Sun, Timer } from 'lucide-react'
import { Text } from '../stageshow/window'
import './parts.css'

// Todo's own pieces, drawn from the app's markup (TaskRow, TaskCheckbox,
// SectionHeader, the desktop sidebar) at the app's sizes, for the landing
// page's demos. Icons are lucide, the app's own pack.

export type Prio = 'high' | 'medium' | 'none'

export function Checkbox({ done, prio = 'none', live, ...rest }: { done?: boolean; prio?: Prio; live?: boolean } & HTMLAttributes<HTMLSpanElement>) {
  return (
    <span className="o-check" data-done={done || undefined} data-prio={prio} data-live={live || undefined} {...rest}>
      <Check className="o-check__tick" strokeWidth={3.5} />
      <span className="o-check__dot" />
    </span>
  )
}

export function TagPill({ name, hue }: { name: string; hue: string }) {
  return (
    <span className="o-tag" style={{ '--o-tag-hue': hue } as CSSProperties}>
      #{name}
    </span>
  )
}

export function PrioFlag({ prio }: { prio: Exclude<Prio, 'none'> }) {
  return (
    <span className="o-flag" data-prio={prio}>
      <Flag className="o-flag__icon" />
      {prio === 'high' ? 'High' : 'Medium'}
    </span>
  )
}

export function TaskRow({
  title,
  time,
  meta,
  prio = 'none',
  done,
  live,
  target,
  className,
  style,
}: {
  title: string
  time?: string
  meta?: ReactNode
  prio?: Prio
  done?: boolean
  live?: boolean
  target?: string
  className?: string
  style?: CSSProperties
}) {
  return (
    <div className={['o-row', className].filter(Boolean).join(' ')} data-done={done || undefined} data-live={live || undefined} style={style}>
      <Checkbox done={done} prio={prio} live={live} data-target={target} data-cursor="pointer" />
      <div className="o-row__body">
        <div className="o-row__line">
          <Text className="o-row__title">{title}</Text>
          {time && <span className="o-row__time">{time}</span>}
        </div>
        {meta && <div className="o-row__meta">{meta}</div>}
      </div>
    </div>
  )
}

export function Section({ label, tone, count, live, children }: { label: string; tone: string; count?: ReactNode; live?: boolean; children?: ReactNode }) {
  return (
    <div className="o-section">
      <div className="o-section__head">
        <span className="o-section__dot" data-live={live || undefined} style={{ background: tone }} />
        <span className="o-section__label">{label}</span>
        {count != null && <span className="o-section__count">{count}</span>}
      </div>
      {children}
    </div>
  )
}

export function Brand() {
  return (
    <div className="o-brand">
      <span className="o-brand__dot" />
      <span className="o-brand__name">Todo</span>
    </div>
  )
}

const NAV = [
  { label: 'Today', icon: Sun },
  { label: 'Upcoming', icon: CalendarClock },
  { label: 'Calendar', icon: CalendarDays },
  { label: 'Inbox', icon: Inbox },
  { label: 'Focus', icon: Timer },
]

/** The desktop sidebar: brand, New task, Search, the main lists, projects. */
export function Sidebar({ active = 'Today', newTarget }: { active?: string; newTarget?: string }) {
  return (
    <div className="o-side">
      <Brand />
      <span className="o-new" data-target={newTarget} data-cursor="pointer">
        <Plus className="o-icon" size={16} />
        New task
      </span>
      <span className="o-nav o-nav--search">
        <Search className="o-icon" size={16} />
        Search
        <span className="o-kbd">⌘K</span>
      </span>
      <div className="o-nav-list">
        {NAV.map(({ label, icon: Icon }) => (
          <span key={label} className="o-nav" data-on={label === active || undefined}>
            <Icon className="o-icon" size={16} />
            {label}
          </span>
        ))}
      </div>
      <span className="o-side__label">Projects</span>
      <div className="o-nav-list">
        {[
          ['Home', 'oklch(64% 0.14 156)'],
          ['Work', 'oklch(64% 0.11 215)'],
          ['Family', 'oklch(66% 0.17 350)'],
        ].map(([name, hue]) => (
          <span key={name} className="o-nav">
            <span className="o-nav__dot" style={{ background: hue }} />
            {name}
          </span>
        ))}
      </div>
    </div>
  )
}

export function ScreenHead({ title, sub, action }: { title: string; sub: string; action?: ReactNode }) {
  return (
    <div className="o-head">
      <div className="o-head__text">
        <div className="o-head__title">
          <span className="o-head__dot" />
          {title}
        </div>
        <span className="o-head__sub">{sub}</span>
      </div>
      {action}
    </div>
  )
}
