import { ClipboardList, Layers, Minus, Plus, ShoppingCart, Store, Trash2, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import BarcodeScanner from '../components/BarcodeScanner'
import PacksSheet from '../components/PacksSheet'
import QuickAdd from '../components/QuickAdd'
import SwipeableItem from '../components/SwipeableItem'
import { Empty, GroupHead, PriceTag, ProductImage, Spinner, Stepper, SupermarketChips } from '../components/ui'
import { addToList, removeFromList, setQuantity } from '../lib/actions'
import { CATEGORY_ORDER } from '../lib/categories'
import { euro, firstName, timeAgo } from '../lib/format'
import { errorText } from '../lib/supabase'
import type { ListItem } from '../lib/types'
import { useBarcodeAdd, type NewProductState } from '../lib/useBarcodeAdd'
import { soldAt, useAuth, useData, useToast } from '../store'

export default function ListPage() {
  const { household } = useAuth()
  const { ready, list, productsById, supermarkets, memberName, refresh, priceOf, liveShoppers } = useData()
  const toast = useToast()
  const navigate = useNavigate()
  const [filter, setFilter] = useState<string | null>(null)
  const [scanning, setScanning] = useState(false)
  const [packsOpen, setPacksOpen] = useState(false)
  const smById = useMemo(() => new Map(supermarkets.map((s) => [s.id, s])), [supermarkets])
  const barcodeOpts = useMemo(() => ({ supermarketHint: filter ? smById.get(filter)?.name ?? null : null }), [filter, smById])
  const { handle, busy } = useBarcodeAdd(barcodeOpts)

  const counts = useMemo(() => {
    const m = new Map<string | null, number>([[null, list.length]])
    for (const s of supermarkets) m.set(s.id, list.filter((li) => soldAt(productsById.get(li.product_id), s.id)).length)
    return m
  }, [list, supermarkets, productsById])

  const visible = list.filter((li) => soldAt(productsById.get(li.product_id), filter))
  const groups = useMemo(() => {
    const g = new Map<string, ListItem[]>()
    for (const li of visible) {
      const cat = productsById.get(li.product_id)?.category || 'otros'
      g.set(cat, [...(g.get(cat) ?? []), li])
    }
    return [...g.entries()].sort((a, b) => (CATEGORY_ORDER.get(a[0]) ?? 99) - (CATEGORY_ORDER.get(b[0]) ?? 99))
  }, [visible, productsById])

  let estimate = 0
  let priced = 0
  for (const li of visible) {
    const p = priceOf(li.product_id, filter)
    if (p) { estimate += p.price * li.quantity; priced++ }
  }
  const pendingIds = useMemo(() => new Set(list.map((l) => l.product_id)), [list])

  async function run(fn: () => Promise<void>, ok?: string, undo?: () => Promise<void>) {
    try {
      await fn(); await refresh()
      if (ok) toast(ok, 'ok', undo ? { label: 'Deshacer', onClick: () => { undo().then(refresh) } } : undefined)
    } catch (e) { toast(errorText(e), 'error') }
  }

  return (
    <div className="page">
      <header className="hero">
        <div>
          <h1>La lista</h1>
          <p className="muted" style={{ margin: '6px 0 0' }}>{household?.name}</p>
        </div>
        {list.length > 0 && (
          <div>
            <div className="count-big">{list.length}</div>
            <div className="count-label">{list.length === 1 ? 'cosa por comprar' : 'cosas por comprar'}</div>
          </div>
        )}
      </header>

      {liveShoppers.length > 0 && (
        <div className="live-pills">
          {liveShoppers.map((s) => (
            <div key={s.userId} className="live-pill" role="status">
              <span className="live-dot" aria-hidden />
              <span><b>{firstName(s.name)}</b> está comprando{s.store ? <> en <b>{s.store}</b></> : ''}</span>
            </div>
          ))}
        </div>
      )}

      <QuickAdd
        onPick={(p) => run(() => addToList(p.id), `Apuntado: ${p.name}`)}
        onCreate={(name) => navigate('/productos/nuevo', { state: { prefill: { name }, addToList: true } satisfies NewProductState })}
        onScan={() => setScanning(true)}
        badge={(p) => (pendingIds.has(p.id) ? 'En la lista' : null)}
        exclude={pendingIds}
        extra={<button className="scan-btn alt" onClick={() => setPacksOpen(true)} aria-label="Packs"><Layers size={22} /><small>Packs</small></button>}
      />

      <SupermarketChips supermarkets={supermarkets} value={filter} onChange={setFilter} counts={counts} />

      {!ready ? <Spinner /> : visible.length === 0 ? (
        <Empty icon={list.length === 0 ? <ClipboardList size={32} /> : <Store size={32} />} title={list.length === 0 ? 'No falta nada' : 'Nada que comprar aquí'}>
          {list.length === 0 ? 'Cuando algo se acabe, escríbelo arriba, escanéalo o vuelca un pack.' : 'Prueba con otro supermercado.'}
        </Empty>
      ) : (
        groups.map(([cat, items]) => (
          <section className="group" key={cat}>
            <GroupHead categoryId={cat} count={items.length} />
            <ul className="items">
              {items.map((li) => {
                const p = productsById.get(li.product_id)
                const price = priceOf(li.product_id, filter)
                const sms = filter ? [] : (p?.product_supermarkets?.map((x) => smById.get(x.supermarket_id)).filter(Boolean) ?? [])
                const name = p?.name ?? 'Producto'
                const remove = () => run(() => removeFromList(li.id), `Quitado: ${name}`, () => addToList(li.product_id, li.quantity, li.note ?? undefined))
                return (
                  <SwipeableItem
                    key={li.id}
                    contentClassName="item"
                    rightLabel="+1 unidad"
                    onSwipeRight={() => run(() => setQuantity(li.id, li.quantity + 1), `${name}: ${li.quantity + 1} uds.`, () => setQuantity(li.id, li.quantity))}
                    actions={<>
                      <button className="sw-btn" aria-label="Una menos" disabled={li.quantity <= 1} onClick={() => run(() => setQuantity(li.id, li.quantity - 1))}><Minus size={20} /></button>
                      <button className="sw-btn" aria-label="Una más" onClick={() => run(() => setQuantity(li.id, li.quantity + 1))}><Plus size={20} /></button>
                      <button className="sw-btn danger" aria-label={`Quitar ${name}`} onClick={remove}><Trash2 size={20} /></button>
                    </>}
                  >
                    <Link to={`/productos/${li.product_id}`} className="item-main">
                      <ProductImage product={p} />
                      <div className="item-text">
                        <strong>{p?.name ?? '…'}</strong>
                        {li.note && <span className="note">“{li.note}”</span>}
                        <span className="meta">
                          <span>{firstName(memberName(li.added_by))}, {timeAgo(li.added_at)}</span>
                          {price && <PriceTag value={price.price * li.quantity} approx={!price.exact} />}
                        </span>
                        {sms.length > 0 && (
                          <span className="tags">
                            {sms.map((s) => <span key={s!.id} className="tag" style={{ color: s!.color }}>{s!.name}</span>)}
                          </span>
                        )}
                      </div>
                    </Link>
                    <div className="item-side">
                      <Stepper value={li.quantity} onChange={(n) => run(() => setQuantity(li.id, n))} />
                      <button className="icon-btn" aria-label={`Quitar ${name} de la lista`} onClick={remove}><X size={20} /></button>
                    </div>
                  </SwipeableItem>
                )
              })}
            </ul>
          </section>
        ))
      )}

      {list.length > 0 && (
        <div className="bottom-cta">
          <button className="btn primary big" onClick={() => navigate('/comprar')}>
            <ShoppingCart size={20} /> Ir a comprar
            {priced > 0 && <span style={{ opacity: .85, fontWeight: 600 }}>· ≈ {euro(estimate)}</span>}
          </button>
        </div>
      )}

      <PacksSheet open={packsOpen} onClose={() => setPacksOpen(false)} />
      {busy && <div className="overlay-busy"><div className="spinner" /><p>Buscando el producto…</p></div>}
      {scanning && (
        <BarcodeScanner
          onClose={() => setScanning(false)}
          onDetected={(code) => { setScanning(false); handle(code) }}
        />
      )}
    </div>
  )
}
