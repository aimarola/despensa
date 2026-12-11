import { Check } from 'lucide-react'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'

interface Props {
  children: ReactNode
  /** Deslizar a la derecha (acción principal: comprado, al carro…) */
  onSwipeRight?: () => void
  rightLabel?: string
  /** Botones que aparecen al deslizar a la izquierda */
  actions?: ReactNode
  actionsWidth?: number
  className?: string
  contentClassName?: string
  onClick?: () => void
}

const CLOSE_OTHERS = 'swipe:open'
const resist = (x: number, max: number) => (Math.abs(x) <= max ? x : Math.sign(x) * (max + (Math.abs(x) - max) * 0.25))

/**
 * Fila deslizable ligera (Pointer Events, sin librerías).
 * El gesto solo se activa cuando el movimiento es claramente horizontal, así
 * el scroll vertical nativo sigue funcionando (touch-action: pan-y).
 */
export default function SwipeableItem({ children, onSwipeRight, rightLabel = 'Hecho', actions, actionsWidth = 156, className = '', contentClassName = '', onClick }: Props) {
  const id = useId()
  const [x, setX] = useState(0)
  const [dragging, setDragging] = useState(false)
  const [firing, setFiring] = useState(false)
  const g = useRef({ startX: 0, startY: 0, base: 0, mode: 'idle' as 'idle' | 'pending' | 'drag' | 'scroll', moved: false, width: 320 })
  const ref = useRef<HTMLLIElement>(null)

  // Solo una fila abierta a la vez
  useEffect(() => {
    const close = (e: Event) => { if ((e as CustomEvent).detail !== id) setX(0) }
    window.addEventListener(CLOSE_OTHERS, close)
    return () => window.removeEventListener(CLOSE_OTHERS, close)
  }, [id])

  const threshold = () => Math.min(120, g.current.width * 0.33)

  function down(e: React.PointerEvent) {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    g.current = { ...g.current, startX: e.clientX, startY: e.clientY, base: x, mode: 'pending', moved: false, width: ref.current?.offsetWidth ?? 320 }
  }
  function move(e: React.PointerEvent) {
    const s = g.current
    if (s.mode === 'idle' || s.mode === 'scroll') return
    const dx = e.clientX - s.startX
    const dy = e.clientY - s.startY
    if (s.mode === 'pending') {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { s.mode = 'scroll'; return }
      if (Math.abs(dx) < 10 || Math.abs(dx) < Math.abs(dy) * 1.3) return
      s.mode = 'drag'
      s.moved = true
      setDragging(true)
      ;(e.currentTarget as Element).setPointerCapture?.(e.pointerId)
      window.dispatchEvent(new CustomEvent(CLOSE_OTHERS, { detail: id }))
    }
    let next = s.base + dx
    if (!onSwipeRight) next = Math.min(next, 0)
    if (!actions) next = Math.max(next, 0)
    setX(next > 0 ? resist(next, threshold() + 24) : resist(next, actionsWidth))
  }
  function up() {
    const s = g.current
    if (s.mode !== 'drag') { s.mode = 'idle'; return }
    s.mode = 'idle'
    setDragging(false)
    if (x > threshold() && onSwipeRight) {
      navigator.vibrate?.(15)
      setFiring(true)
      setX(s.width)
      window.setTimeout(() => { onSwipeRight(); setFiring(false); setX(0) }, 200)
    } else if (x < -actionsWidth / 2 && actions) {
      setX(-actionsWidth)
    } else {
      setX(0)
    }
  }

  const progress = Math.min(1, Math.max(0, x) / threshold())
  return (
    <li ref={ref} className={`swipe ${className}`}>
      {onSwipeRight && (
        <div className={`swipe-under right ${progress >= 1 ? 'armed' : ''}`} style={{ opacity: x > 0 ? 1 : 0 }} aria-hidden>
          <span className="swipe-check" style={{ transform: `scale(${0.6 + progress * 0.4})` }}><Check size={22} strokeWidth={3} /></span>
          {rightLabel}
        </div>
      )}
      {actions && (
        <div className="swipe-under left" style={{ width: actionsWidth, opacity: x < 0 ? 1 : 0 }} onClick={() => setX(0)}>
          {actions}
        </div>
      )}
      <div
        className={`swipe-content ${contentClassName} ${dragging ? 'dragging' : ''} ${firing ? 'firing' : ''}`}
        style={{ transform: x ? `translate3d(${x}px,0,0)` : undefined }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onDragStart={(e) => e.preventDefault()}
        onClickCapture={(e) => {
          // Tras un arrastre no se dispara el toque; con la fila abierta, el toque la cierra
          if (g.current.moved) { e.preventDefault(); e.stopPropagation(); g.current.moved = false }
          else if (x !== 0) { e.preventDefault(); e.stopPropagation(); setX(0) }
        }}
        onClick={onClick}
      >
        {children}
      </div>
    </li>
  )
}
