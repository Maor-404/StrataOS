/**
 * Multi-Touch Gesture Bridge (`src/utils/touchGestures.ts`)
 *
 * Translates native multi-touch gestures on compositor/VM canvases:
 * - Two-finger tap (< 260 ms, < 14 px travel) -> synthetic right-click (`contextmenu` + right button)
 * - Two-finger drag -> smooth synthetic `WheelEvent` scrolling without triggering browser rubber-band scroll
 */

export interface TwoFingerGestureOptions {
  onRightClick?: (clientX: number, clientY: number) => void
  onScroll?: (
    clientX: number,
    clientY: number,
    deltaX: number,
    deltaY: number
  ) => void
}

interface TouchPoint {
  x: number
  y: number
}

export function attachTwoFingerTouchGestures(
  element: HTMLElement,
  options?: TwoFingerGestureOptions
): () => void {
  const activeTouches = new Map<number, TouchPoint>()
  let gestureActive = false
  let gestureStartMs = 0
  let totalTravelPx = 0
  let lastMidX = 0
  let lastMidY = 0

  const computeMidpoint = (): TouchPoint | null => {
    if (activeTouches.size < 2) return null
    let sumX = 0
    let sumY = 0
    let count = 0
    for (const pt of activeTouches.values()) {
      sumX += pt.x
      sumY += pt.y
      count++
      if (count === 2) break
    }
    return { x: sumX / 2, y: sumY / 2 }
  }

  const dispatchRightClick = (clientX: number, clientY: number) => {
    if (options?.onRightClick) {
      options.onRightClick(clientX, clientY)
      return
    }
    const target = element
    for (const type of ['mousedown', 'mouseup', 'contextmenu'] as const) {
      const ev = new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        clientX,
        clientY,
        button: 2,
        buttons: type === 'mousedown' ? 2 : 0,
      })
      target.dispatchEvent(ev)
    }
  }

  const dispatchWheel = (
    clientX: number,
    clientY: number,
    deltaX: number,
    deltaY: number
  ) => {
    if (options?.onScroll) {
      options.onScroll(clientX, clientY, deltaX, deltaY)
      return
    }
    const ev = new WheelEvent('wheel', {
      bubbles: true,
      cancelable: true,
      clientX,
      clientY,
      deltaX,
      deltaY,
      deltaMode: 0,
    })
    element.dispatchEvent(ev)
  }

  const onTouchStart = (e: TouchEvent) => {
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i]
      activeTouches.set(t.identifier, { x: t.clientX, y: t.clientY })
    }
    if (activeTouches.size === 2) {
      const mid = computeMidpoint()
      if (mid) {
        gestureActive = true
        gestureStartMs = performance.now()
        totalTravelPx = 0
        lastMidX = mid.x
        lastMidY = mid.y
      }
    } else if (activeTouches.size > 2) {
      gestureActive = false
    }
  }

  const onTouchMove = (e: TouchEvent) => {
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i]
      if (activeTouches.has(t.identifier)) {
        activeTouches.set(t.identifier, { x: t.clientX, y: t.clientY })
      }
    }
    if (!gestureActive || activeTouches.size !== 2) return
    const mid = computeMidpoint()
    if (!mid) return
    const dx = mid.x - lastMidX
    const dy = mid.y - lastMidY
    lastMidX = mid.x
    lastMidY = mid.y
    totalTravelPx += Math.hypot(dx, dy)

    if (totalTravelPx >= 6) {
      if (e.cancelable) e.preventDefault()
      // Natural two-finger scroll invert matching trackpads
      dispatchWheel(mid.x, mid.y, -dx * 1.4, -dy * 1.4)
    }
  }

  const onTouchEnd = (e: TouchEvent) => {
    const midBeforeRemove = computeMidpoint()
    for (let i = 0; i < e.changedTouches.length; i++) {
      activeTouches.delete(e.changedTouches[i].identifier)
    }
    if (gestureActive && activeTouches.size < 2) {
      const elapsed = performance.now() - gestureStartMs
      if (elapsed <= 260 && totalTravelPx < 14 && midBeforeRemove) {
        if (e.cancelable) e.preventDefault()
        dispatchRightClick(midBeforeRemove.x, midBeforeRemove.y)
      }
      gestureActive = false
    }
  }

  element.addEventListener('touchstart', onTouchStart, { passive: true })
  element.addEventListener('touchmove', onTouchMove, { passive: false })
  element.addEventListener('touchend', onTouchEnd, { passive: false })
  element.addEventListener('touchcancel', onTouchEnd, { passive: true })

  return () => {
    element.removeEventListener('touchstart', onTouchStart)
    element.removeEventListener('touchmove', onTouchMove)
    element.removeEventListener('touchend', onTouchEnd)
    element.removeEventListener('touchcancel', onTouchEnd)
  }
}
