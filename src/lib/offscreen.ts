// A looping animation that's off screen still costs a paint a frame when it isn't
// composited. One observer marks those elements `data-offscreen`, for app.css to
// pause. Pass it as a ref: React runs what it returns when the element goes.
let observer: IntersectionObserver | null = null

export function pauseOffscreen(el: Element | null): (() => void) | void {
  if (!el) return
  observer ??= new IntersectionObserver((entries) => {
    for (const entry of entries) entry.target.toggleAttribute('data-offscreen', !entry.isIntersecting)
  })
  observer.observe(el)
  return () => observer?.unobserve(el)
}
