import { Check, Plus } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { categoryOf } from '../lib/categories'
import { euro, normalize } from '../lib/format'
import type { Product } from '../lib/types'
import { useData } from '../store'
import { ProductImage, ScanIcon } from './ui'

interface Props {
  placeholder?: string
  onPick: (p: Product) => void
  onCreate: (name: string) => void
  onScan: () => void
  /** Etiqueta opcional junto a cada sugerencia (p.ej. "En la lista") */
  badge?: (p: Product) => string | null
  /** Productos que no deben salir en «Habituales» (p.ej. ya pendientes) */
  exclude?: Set<string>
  /** Botón extra junto al buscador */
  extra?: ReactNode
}

/** Buscador para apuntar rápido: escribe, toca la sugerencia y listo */
export default function QuickAdd({ placeholder = 'Apuntar lo que falta…', onPick, onCreate, onScan, badge, exclude, extra }: Props) {
  const { products, stats, priceOf } = useData()
  const [q, setQ] = useState('')
  const [focused, setFocused] = useState(false)
  const [added, setAdded] = useState<Set<string>>(new Set())

  // Top 15 habituales: lo más comprado que no está ya en la lista
  const top = useMemo(() => [...products]
    .filter((p) => !exclude?.has(p.id) || added.has(p.id))
    .sort((a, b) => (stats.get(b.id)?.times_bought ?? 0) - (stats.get(a.id)?.times_bought ?? 0) || a.name.localeCompare(b.name))
    .slice(0, 15), [products, stats, exclude, added])

  function pickTop(p: Product) {
    if (added.has(p.id)) return
    navigator.vibrate?.(10)
    onPick(p)
    setAdded((s) => new Set(s).add(p.id))
    window.setTimeout(() => setAdded((s) => { const n = new Set(s); n.delete(p.id); return n }), 1400)
  }

  const suggestions = useMemo(() => {
    const nq = normalize(q)
    if (!nq) return []
    const words = nq.split(/\s+/)
    return products
      .filter((p) => {
        const hay = normalize(`${p.name} ${p.brand ?? ''} ${p.barcode ?? ''}`)
        return words.every((w) => hay.includes(w))
      })
      .sort((a, b) => Number(normalize(b.name).startsWith(nq)) - Number(normalize(a.name).startsWith(nq)))
      .slice(0, 8)
  }, [q, products])

  const exact = suggestions.some((p) => normalize(p.name) === normalize(q))

  function pick(p: Product) {
    onPick(p)
    setQ('')
  }

  return (
    <div className="quickadd">
      <div className="quickadd-bar">
        <input
          type="search"
          enterKeyHint="done"
          placeholder={placeholder}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setTimeout(() => setFocused(false), 150)}
          aria-label={placeholder}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              if (suggestions[0] && q.trim()) pick(suggestions[0])
              else if (q.trim()) onCreate(q.trim())
            }
          }}
        />
        <button className="scan-btn" onClick={onScan} aria-label="Escanear código de barras">
          <ScanIcon />
        </button>
        {extra}
      </div>
      {focused && !q.trim() && top.length > 0 && (
        <div className="suggestions top-panel" onMouseDown={(e) => e.preventDefault()}>
          <div className="suggestions-hint">Habituales · toca para apuntar</div>
          <div className="top-chips">
            {top.map((p) => {
              const cat = categoryOf(p.category)
              const price = priceOf(p.id, null)
              const on = added.has(p.id)
              return (
                <button key={p.id} type="button" className={`top-chip ${on ? 'added' : ''}`} onClick={() => pickTop(p)}>
                  <span className="emo" aria-hidden>{on ? <Check size={18} strokeWidth={3} /> : cat.emoji}</span>
                  <span className="txt">
                    <b>{p.name}</b>
                    <small className="num">{on ? 'Apuntado' : price ? euro(price.price) : cat.name}</small>
                  </span>
                </button>
              )
            })}
          </div>
        </div>
      )}
      {focused && q.trim() && (
        <ul className="suggestions">
          {suggestions.map((p) => (
            <li key={p.id}>
              <button onMouseDown={(e) => e.preventDefault()} onClick={() => pick(p)}>
                <ProductImage product={p} size={40} />
                <span className="grow">
                  {p.name}
                  {p.brand && <small> · {p.brand}</small>}
                </span>
                {badge?.(p) && <span className="badge">{badge(p)}</span>}
                <Plus className="plus" size={22} />
              </button>
            </li>
          ))}
          {q.trim() && !exact && (
            <li>
              <button className="create" onMouseDown={(e) => e.preventDefault()} onClick={() => { onCreate(q.trim()); setQ('') }}>
                <span className="thumb thumb-letter" style={{ width: 40, height: 40, minWidth: 40, background: 'var(--green)', color: '#fff' }}><Plus size={22} /></span>
                <span className="grow">Crear «{q.trim()}»</span>
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  )
}
