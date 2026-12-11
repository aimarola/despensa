import { Layers, Plus, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { applyPack, saveListAsPack } from '../lib/actions'
import { errorText, supabase } from '../lib/supabase'
import type { Pack } from '../lib/types'
import { useAuth, useData, useToast } from '../store'
import { Sheet } from './ui'

const ICONS = ['📦', '🥗', '🧼', '🍝', '🥐', '🍖', '🧃', '🎉', '👶', '🐾']

/** Packs: listas recurrentes que se vuelcan en la lista de un toque */
export default function PacksSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { household } = useAuth()
  const { list, productsById, refresh } = useData()
  const toast = useToast()
  const [packs, setPacks] = useState<Pack[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [icon, setIcon] = useState(ICONS[0])

  const load = useCallback(async () => {
    const { data } = await supabase.from('packs').select('*, pack_items(product_id, quantity)').eq('household_id', household!.id).order('name')
    setPacks((data ?? []) as Pack[])
  }, [household])
  useEffect(() => { if (open) load() }, [open, load])

  async function apply(p: Pack) {
    setBusy(p.id)
    try {
      const n = await applyPack(p.id)
      await refresh()
      toast(`${p.icon} ${p.name}: ${n} ${n === 1 ? 'producto apuntado' : 'productos apuntados'}`)
      onClose()
    } catch (e) { toast(errorText(e), 'error') } finally { setBusy(null) }
  }

  async function save() {
    if (!name.trim()) return
    setBusy('new')
    try {
      await saveListAsPack(household!.id, name.trim(), icon)
      toast(`Pack guardado: ${name.trim()}`)
      setName(''); setCreating(false)
      await load()
    } catch (e) { toast(errorText(e), 'error') } finally { setBusy(null) }
  }

  async function remove(p: Pack) {
    if (!confirm(`¿Borrar el pack «${p.name}»? Los productos no se borran.`)) return
    const { error } = await supabase.from('packs').delete().eq('id', p.id)
    if (error) return toast(errorText(error), 'error')
    setPacks((x) => x?.filter((y) => y.id !== p.id) ?? null)
  }

  return (
    <Sheet open={open} onClose={onClose} title="Packs">
      <p className="muted" style={{ margin: '-6px 0 0' }}>Vuelca una compra habitual entera en la lista de un toque.</p>
      {packs === null ? <div className="center"><div className="spinner" /></div> : packs.length === 0 && !creating ? (
        <div className="empty" style={{ padding: '12px 0' }}>
          <div className="empty-icon"><Layers size={30} /></div>
          <h3>Aún no hay packs</h3>
          <p>Guarda la lista de hoy como pack («Desayunos», «Limpieza del mes»…) y la próxima vez será un toque.</p>
        </div>
      ) : (
        <ul className="packs">
          {packs.map((p) => {
            const names = p.pack_items.map((i) => productsById.get(i.product_id)?.name).filter(Boolean)
            return (
              <li key={p.id}>
                <button className="pack" disabled={busy !== null} onClick={() => apply(p)}>
                  <span className="pack-icon">{p.icon}</span>
                  <span className="grow">
                    <b>{p.name}</b>
                    <small className="ellipsis">{names.length} · {names.slice(0, 4).join(', ')}{names.length > 4 ? '…' : ''}</small>
                  </span>
                  <span className="pack-go">{busy === p.id ? '…' : <Plus size={20} strokeWidth={2.6} />}</span>
                </button>
                <button className="icon-btn" aria-label={`Borrar pack ${p.name}`} onClick={() => remove(p)}><Trash2 size={18} /></button>
              </li>
            )
          })}
        </ul>
      )}
      {creating ? (
        <div className="field-group" style={{ boxShadow: 'none', padding: 0 }}>
          <div className="legend">Guardar la lista actual ({list.length}) como pack</div>
          <div className="chips wrap">
            {ICONS.map((i) => (
              <button key={i} type="button" className={`chip emoji ${icon === i ? 'active' : ''}`} onClick={() => setIcon(i)} aria-pressed={icon === i}>{i}</button>
            ))}
          </div>
          <input type="text" placeholder="Nombre del pack" value={name} onChange={(e) => setName(e.target.value)} autoFocus onKeyDown={(e) => e.key === 'Enter' && save()} />
          <button className="btn primary big" disabled={!name.trim() || busy !== null} onClick={save}>Guardar pack</button>
        </div>
      ) : (
        <button className="btn big" disabled={list.length === 0} onClick={() => setCreating(true)}>
          <Plus size={20} /> {list.length === 0 ? 'Apunta algo para crear un pack' : 'Guardar la lista actual como pack'}
        </button>
      )}
    </Sheet>
  )
}
