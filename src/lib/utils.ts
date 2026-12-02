import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

// Merge conditional class names, resolving Tailwind conflicts (shadcn convention).
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

// The first character as a person sees it, whole: charAt(0) splits an emoji in
// half and shows a replacement glyph.
export function firstGrapheme(text: string): string {
  const [first] = new Intl.Segmenter().segment(text.trim())
  return first?.segment ?? ''
}

// What an account's avatar shows.
export function avatarInitial(name: string | null | undefined, email?: string | null): string {
  return (firstGrapheme(name ?? '') || firstGrapheme(email ?? '') || 'O').toUpperCase()
}

const COUNT = new Intl.NumberFormat()

// A count as it's read: 1,284.
export const formatCount = (n: number) => COUNT.format(n)

// JS scrolling takes its behavior from the call, so it has to ask about Reduce
// Motion itself: the CSS rule doesn't reach it.
export function scrollBehavior(): ScrollBehavior {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
}
