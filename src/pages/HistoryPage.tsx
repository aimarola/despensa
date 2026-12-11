import { ArrowLeft, ChevronLeft, ChevronRight, Pencil, Receipt, TrendingDown, TrendingUp } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Avatar, Empty, PriceTag, ProductImage, Sheet, Spinner } from '../components/ui'
import { categoryOf } from '../lib/categories'
import { euro, firstName, formatDateTime, parsePrice, timeAgo } from '../lib/format'
import { errorText, supabase } from '../lib/supabase'
import type { Purchase, Trip } from '../lib/types'
import { useAuth, useData, useToast } from '../store'

const tripAmount = (t: Trip) => t.total_amount ?? t.estimated_total
const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']

function Shoppers({ ids }: { ids: string[] }) {
  const { memberName } = useData()
  return <span className="avatars">{ids.map((id) => <Avatar key={id} name={memberName(id)} />)}</span>
}

/** Gasto por pasillo / categoría en un mes, comparado con el anterior */
function CategorySpend({ refreshKey }: { refreshKey: number }) {
  const { household } = useAuth()
  const { productsById, priceOf } = useData()
  const [offset, setOffset] = useState(0)
  const [rows, setRows] = useState<Pick<Purchase, 'product_id' | 'quantity' | 'unit_price' | 'purchased_at'>[] | null>(null)
  const now = new Date()
  const start = new Date(now.getFullYear(), now.getMonth() - offset, 1)
  const prevStart = new Date(start.getFullYear(), start.getMonth() - 1, 1)
  const end = new Date(start.getFullYear(), start.getMonth() + 1, 1)

  useEffect(() => {
    setRows(null)
    supabase.from('purchases').select('product_id, quantity, unit_price, purchased_at')
      .eq('household_id', household!.id)
      .gte('purchased_at', prevStart.toISOString()).lt('purchased_at', end.toISOString())
      .limit(5000)
      .then(({ data }) => setRows((data ?? []) as typeof rows))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [household, offset, refreshKey])

  const { cats, total, prevTotal, estimated } = useMemo(() => {
    const cur = new Map<string, number>(), prev = new Map<string, number>()
    let estimated = false
    for (const r of rows ?? []) {
      const unit = r.unit_price != null ? Number(r.unit_price) : priceOf(r.product_id, null)?.price
      if (unit == null) continue
      if (r.unit_price == null) estimated = true
      const cat = categoryOf(productsById.get(r.product_id)?.category).id
      const m = new Date(r.purchased_at) >= start ? cur : prev
      m.set(cat, (m.get(cat) ?? 0) + unit * r.quantity)
    }
    const sum = (m: Map<string, number>) => [...m.values()].reduce((a, b) => a + b, 0)
    const cats = [...cur.entries()].sort((a, b) => b[1] - a[1]).map(([id, v]) => ({ id, value: v, prev: prev.get(id) ?? 0 }))
    return { cats, total: sum(cur), prevTotal: sum(prev), estimated }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, productsById, priceOf])

  const label = start.toLocaleDateString('es-ES', { month: 'long', year: start.getFullYear() === now.getFullYear() ? undefined : 'numeric' })
  const diff = prevTotal > 0 ? ((total - prevTotal) / prevTotal) * 100 : null
  return (
    <section className="card cat-spend">
      <div className="cat-spend-head">
        <div className="grow">
          <h3>Gasto por pasillo</h3>
          <small className="muted">{estimated ? 'Con los precios conocidos (algunos aproximados)' : 'Con los precios pagados'}</small>
        </div>
        <div className="month-nav">
          <button className="icon-btn" aria-label="Mes anterior" onClick={() => setOffset(offset + 1)}><ChevronLeft size={20} /></button>
          <span>{label}</span>
          <button className="icon-btn" aria-label="Mes siguiente" disabled={offset === 0} onClick={() => setOffset(offset - 1)}><ChevronRight size={20} /></button>
        </div>
      </div>
      {rows === null ? <div className="center" style={{ padding: 20 }}><div className="spinner" /></div> : cats.length === 0 ? (
        <p className="muted small" style={{ margin: 0 }}>Sin compras con precio en {label}.</p>
      ) : (
        <>
          <div className="cat-spend-total">
            <PriceTag value={total} big approx={estimated} />
            {diff != null && (
              <span className={`delta ${diff > 0 ? 'up' : 'down'}`}>
                {diff > 0 ? <TrendingUp size={16} /> : <TrendingDown size={16} />}
                {diff > 0 ? '+' : ''}{diff.toFixed(0)} % vs. mes anterior
              </span>
            )}
          </div>
          <ul className="cat-bars">
            {cats.map((c) => {
              const cat = categoryOf(c.id)
              const pct = total ? (c.value / total) * 100 : 0
              return (
                <li key={c.id}>
                  <div className="cat-bar-top">
                    <span className="emo" aria-hidden>{cat.emoji}</span>
                    <span className="grow ellipsis">{cat.name}</span>
                    <span className="pct num">{pct.toFixed(1).replace('.', ',')} %</span>
                    <PriceTag value={c.value} />
                  </div>
                  <div className="cat-bar" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} aria-label={cat.name}>
                    <i style={{ width: `${pct}%` }} />
                    {c.prev > 0 && <em style={{ left: `${Math.min(100, (c.prev / total) * 100)}%` }} title={`Mes anterior: ${euro(c.prev)}`} />}
                  </div>
                </li>
              )
            })}
          </ul>
        </>
      )}
    </section>
  )
}

export function HistoryPage() {
  const { household } = useAuth()
  const { supermarkets, memberName, stats, productsById } = useData()
  const [trips, setTrips] = useState<Trip[] | null>(null)
  const smById = new Map(supermarkets.map((s) => [s.id, s]))
  const statsKey = stats.size + [...stats.values()].reduce((a, s) => a + s.times_bought, 0)

  useEffect(() => {
    supabase
      .from('trips').select('*')
      .eq('household_id', household!.id)
      .order('done_at', { ascending: false })
      .limit(500)
      .then(({ data }) => setTrips((data ?? []) as Trip[]))
  }, [household, statsKey])

  // Gasto de los últimos 6 meses
  const months = useMemo(() => {
    const now = new Date()
    const res: { key: string; label: string; total: number }[] = []
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
      res.push({ key: `${d.getFullYear()}-${d.getMonth()}`, label: MONTHS[d.getMonth()], total: 0 })
    }
    for (const t of trips ?? []) {
      const d = new Date(t.done_at)
      const m = res.find((x) => x.key === `${d.getFullYear()}-${d.getMonth()}`)
      if (m) m.total += Number(tripAmount(t) ?? 0)
    }
    return res
  }, [trips])
  const thisMonth = months[months.length - 1]
  const maxMonth = Math.max(1, ...months.map((m) => m.total))
  const tripsThisMonth = (trips ?? []).filter((t) => { const d = new Date(t.done_at), n = new Date(); return d.getMonth() === n.getMonth() && d.getFullYear() === n.getFullYear() }).length

  const top = [...stats.values()].sort((a, b) => b.times_bought - a.times_bought).slice(0, 5)

  return (
    <div className="page">
      <header className="page-header"><div><h1>Historial</h1><p className="sub">Qué se ha comprado, cuándo y cuánto ha costado</p></div></header>

      {trips && trips.length > 0 && (
        <section className="spend">
          <div className="row">
            <div>
              <small>Gastado en {new Date().toLocaleDateString('es-ES', { month: 'long' })}</small>
              <div className="amount">{euro(thisMonth.total)}</div>
            </div>
            <small>{tripsThisMonth} {tripsThisMonth === 1 ? 'compra' : 'compras'}</small>
          </div>
          <div className="bars" aria-label="Gasto de los últimos seis meses">
            {months.map((m, i) => (
              <div key={m.key} className={i === months.length - 1 ? 'now' : ''} title={`${m.label}: ${euro(m.total)}`}>
                <i style={{ height: `${(m.total / maxMonth) * 44}px` }} />{m.label}
              </div>
            ))}
          </div>
        </section>
      )}

      {trips && trips.length > 0 && <CategorySpend refreshKey={statsKey} />}

      {top.length > 0 && (
        <>
          <h3 className="section-title">Lo que más compráis</h3>
          <ul className="top">
            {top.map((s) => {
              const p = productsById.get(s.product_id)
              return (
                <li key={s.product_id}>
                  <Link to={`/productos/${s.product_id}`}>
                    <ProductImage product={p} size={40} />
                    <span className="grow">{p?.name}</span>
                    <b className="num">{s.times_bought} {s.times_bought === 1 ? 'vez' : 'veces'}</b>
                  </Link>
                </li>
              )
            })}
          </ul>
        </>
      )}

      <h3 className="section-title">Compras</h3>
      {trips === null ? <Spinner /> : trips.length === 0 ? (
        <Empty icon={<Receipt size={32} />} title="Todavía no hay compras">Cuando termines una compra con «Finalizar compra», aparecerá aquí con su ticket.</Empty>
      ) : (
        <ul className="tickets">
          {trips.map((t) => {
            const s = t.supermarket_id ? smById.get(t.supermarket_id) : undefined
            const who = t.shoppers?.length ? t.shoppers : t.done_by ? [t.done_by] : []
            const amount = tripAmount(t)
            return (
              <li key={t.id}>
                <Link to={`/historial/${t.id}`} className="ticket" style={{ '--c': s?.color ?? 'var(--line)' } as React.CSSProperties}>
                  <div className="grow">
                    <strong>{s?.name ?? 'Compra'}</strong>
                    <div className="when">{formatDateTime(t.done_at)} · {t.item_count} {t.item_count === 1 ? 'producto' : 'productos'}</div>
                    <div className="when">{who.map((id) => firstName(memberName(id))).join(' y ')}</div>
                  </div>
                  <Shoppers ids={who} />
                  {amount != null ? <PriceTag value={Number(amount)} approx={t.total_amount == null} /> : <span className="muted small">sin total</span>}
                </Link>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

export function TripDetail() {
  const { id } = useParams()
  const navigate = useNavigate()
  const toast = useToast()
  const { supermarkets, memberName, members, productsById } = useData()
  const [trip, setTrip] = useState<Trip | null>(null)
  const [items, setItems] = useState<Purchase[] | null>(null)
  const [editing, setEditing] = useState(false)
  const [shoppers, setShoppers] = useState<string[]>([])
  const [total, setTotal] = useState('')

  useEffect(() => {
    supabase.from('trips').select('*').eq('id', id!).maybeSingle().then(({ data }) => setTrip(data as Trip | null))
    supabase.from('purchases').select('*').eq('trip_id', id!).then(({ data }) => setItems((data ?? []) as Purchase[]))
  }, [id])

  if (!trip || !items) return <Spinner />
  const s = supermarkets.find((x) => x.id === trip.supermarket_id)
  const who = trip.shoppers?.length ? trip.shoppers : trip.done_by ? [trip.done_by] : []
  const sorted = [...items].sort((a, b) => (productsById.get(a.product_id)?.name ?? '').localeCompare(productsById.get(b.product_id)?.name ?? ''))

  async function save() {
    const patch = { shoppers, total_amount: parsePrice(total) }
    const { error } = await supabase.from('trips').update(patch).eq('id', trip!.id)
    if (error) return toast(errorText(error), 'error')
    setTrip({ ...trip!, ...patch })
    setEditing(false)
    toast('Compra actualizada')
  }

  return (
    <div className="page">
      <header className="page-header">
        <button className="icon-btn" onClick={() => navigate(-1)} aria-label="Volver"><ArrowLeft /></button>
        <h1 className="ellipsis">Ticket</h1>
        <button className="icon-btn" aria-label="Editar compra" onClick={() => {
          setShoppers(who); setTotal(trip.total_amount != null ? String(trip.total_amount).replace('.', ',') : ''); setEditing(true)
        }}><Pencil size={20} /></button>
      </header>

      <article className="receipt">
        <div className="head">
          <h2>{s?.name ?? 'Compra'}</h2>
          <div className="muted small">{formatDateTime(trip.done_at)} ({timeAgo(trip.done_at)})</div>
          <div className="row" style={{ justifyContent: 'center', marginTop: 8 }}>
            <Shoppers ids={who} />
            <span className="small">{who.map((x) => firstName(memberName(x))).join(' y ') || 'Sin indicar'}</span>
          </div>
        </div>
        {sorted.map((it) => {
          const p = productsById.get(it.product_id)
          return (
            <div className="line" key={it.id}>
              <ProductImage product={p} size={36} />
              <Link to={`/productos/${it.product_id}`} className="grow">
                <div>{p?.name ?? 'Producto eliminado'}</div>
                {it.unit_price != null && it.quantity > 1 && <div className="muted small">{it.quantity} × {euro(Number(it.unit_price))}</div>}
                {it.unit_price == null && it.quantity > 1 && <div className="muted small">×{it.quantity}</div>}
              </Link>
              <span className="num">{it.unit_price != null ? euro(Number(it.unit_price) * it.quantity) : '—'}</span>
            </div>
          )
        })}
        <div className="total">
          <span>Total</span>
          <span>{trip.total_amount != null ? euro(Number(trip.total_amount)) : trip.estimated_total != null ? `≈ ${euro(Number(trip.estimated_total))}` : '—'}</span>
        </div>
        {trip.total_amount != null && trip.estimated_total != null && Number(trip.total_amount) !== Number(trip.estimated_total) && (
          <p className="muted small" style={{ textAlign: 'right', margin: '6px 0 0' }}>Suma de precios conocidos: {euro(Number(trip.estimated_total))}</p>
        )}
      </article>

      <Sheet open={editing} onClose={() => setEditing(false)} title="Editar compra">
        <div className="legend" style={{ fontWeight: 700 }}>¿Quién fue a comprar?</div>
        <div className="member-pick">
          {members.map((m) => {
            const on = shoppers.includes(m.user_id)
            return (
              <button key={m.user_id} type="button" className={`member-chip ${on ? 'on' : ''}`}
                onClick={() => setShoppers(on ? shoppers.filter((x) => x !== m.user_id) : [...shoppers, m.user_id])}>
                <Avatar name={m.display_name} />{firstName(m.display_name)}
              </button>
            )
          })}
        </div>
        <label>Total del ticket
          <input inputMode="decimal" className="amount-input" placeholder="0,00 €" value={total} onChange={(e) => setTotal(e.target.value)} />
        </label>
        <button className="btn primary big" onClick={save} disabled={shoppers.length === 0}>Guardar cambios</button>
      </Sheet>
    </div>
  )
}
