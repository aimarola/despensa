import { useCallback, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth, useData, useToast } from '../store'
import { addToList, fetchExternalPrice, findProductByBarcode, type ExternalPrice } from './actions'
import { guessCategoryFromName } from './categories'
import { detectSupermarkets, sameChain } from './chains'
import { lookupBarcode, lookupPrices } from './openfoodfacts'
import { euro } from './format'
import { errorText, supabase } from './supabase'
import type { Supermarket } from './types'

export interface Prefill {
  name?: string
  brand?: string | null
  barcode?: string
  image_url?: string | null
  category?: string | null
  supermarkets?: string[]
  /** por qué se han elegido esos supermercados (se muestra al usuario) */
  supermarketReason?: string | null
  /** supermarket_id → precio encontrado en Open Prices */
  prices?: Record<string, number>
  refPrice?: number | null
  /** origen de los precios automáticos (openprices, mercadona…) */
  priceSource?: string
}

export interface NewProductState {
  prefill?: Prefill
  addToList?: boolean
  returnTo?: string
}

/** Busca todo lo que se sabe de un código: datos, supermercados, categoría y precios */
export async function enrichBarcode(code: string, supermarkets: Supermarket[], hint?: string | null): Promise<Prefill & { found: boolean; external: ExternalPrice | null }> {
  const [info, prices] = await Promise.all([lookupBarcode(code), lookupPrices(code)])
  const external = await fetchExternalPrice({ barcode: code, product_name: info?.name, brand: info?.brand, supermarket_hint: hint })
  const detected = detectSupermarkets(
    { barcode: code, brands: info?.brands, stores: info?.stores, priceStores: prices.map((p) => p.store) },
    supermarkets,
  )
  // Precio más reciente en cada supermercado de la familia (de la misma cadena)
  const bySm: Record<string, number> = {}
  for (const s of supermarkets) {
    const p = prices.find((x) => sameChain(x.store, s))
    if (p) bySm[s.id] = p.price
  }
  // El precio de la Edge Function (más fiable y reciente) manda en su cadena
  const extSm = external ? matchSupermarket(external, supermarkets) : null
  if (external && extSm) bySm[extSm.id] = external.price!
  const name = info ? (info.quantity && !info.name.includes(info.quantity) ? `${info.name} ${info.quantity}` : info.name) : undefined
  return {
    found: Boolean(info),
    barcode: code,
    name,
    brand: info?.brand ?? null,
    image_url: info?.imageUrl ?? null,
    category: info?.category ?? (name ? guessCategoryFromName(name) : null),
    supermarkets: detected.ids,
    supermarketReason: detected.reason,
    prices: bySm,
    refPrice: external?.price ?? prices[0]?.price ?? null,
    priceSource: external?.source ?? 'openprices',
    external,
  }
}

function matchSupermarket(r: ExternalPrice, supermarkets: Supermarket[]) {
  return r.supermarket ? supermarkets.find((s) => sameChain(r.supermarket!, s)) ?? null : null
}

export const priceNotice = (r: ExternalPrice) => `Precio actualizado: ${euro(r.price!)}${r.supermarket ? ` en ${r.supermarket}` : ''}`

/** Guarda un precio externo en un producto ya existente (sin pisar precios más recientes) */
async function storeExternalPrice(productId: string, refPrice: number | null, r: ExternalPrice, supermarkets: Supermarket[], current: (smId: string) => string | undefined) {
  const sm = matchSupermarket(r, supermarkets)
  let changed = false
  if (sm) {
    const prev = current(sm.id)
    if (!prev || prev < r.updated_at) {
      const { error } = await supabase.from('product_prices').upsert({
        product_id: productId, supermarket_id: sm.id, price: r.price, updated_at: r.updated_at,
        source: r.source === 'mercadona' || r.source === 'openprices' ? r.source : 'web',
      })
      changed = !error
    }
  }
  if (refPrice == null) {
    const { error } = await supabase.from('products').update({ ref_price: r.price }).eq('id', productId)
    changed = changed || !error
  }
  return changed
}

/**
 * Lógica común tras leer un código de barras:
 *  1. si el producto ya está en vuestro catálogo → `onKnown` (por defecto, apuntarlo en la lista)
 *  2. si no, se busca en Open Food Facts / Open Prices y se abre la ficha ya rellena
 */
export function useBarcodeAdd(opts?: { returnTo?: string; supermarketHint?: string | null; onKnown?: (productId: string, name: string) => Promise<void> | void }) {
  const { household } = useAuth()
  const { supermarkets, pricesOf, refresh } = useData()
  const toast = useToast()
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)

  const handle = useCallback(async (code: string) => {
    if (!household) return
    setBusy(true)
    try {
      const known = await findProductByBarcode(household.id, code)
      if (known) {
        if (opts?.onKnown) await opts.onKnown(known.id, known.name)
        else {
          await addToList(known.id)
          toast(`Apuntado: ${known.name}`)
        }
        // En segundo plano: precio real actualizado, sin bloquear el apunte
        const hint = opts?.supermarketHint ?? null
        fetchExternalPrice({ barcode: code, product_name: known.name, brand: known.brand, supermarket_hint: hint }).then(async (r) => {
          if (!r) return
          const latest = new Map(pricesOf(known.id).map((x) => [x.supermarket_id, x.updated_at]))
          if (await storeExternalPrice(known.id, known.ref_price, r, supermarkets, (id) => latest.get(id))) {
            await refresh()
            toast(priceNotice(r))
          }
        })
        return
      }
      const { found, external, ...prefill } = await enrichBarcode(code, supermarkets, opts?.supermarketHint)
      if (!found) toast('No lo conocemos: ponle nombre y foto')
      else if (external) toast(priceNotice(external))
      else toast('Sin precio publicado: añádelo en un toque')
      navigate('/productos/nuevo', { state: { prefill, addToList: true, returnTo: opts?.returnTo } satisfies NewProductState })
    } catch (e) {
      toast(errorText(e), 'error')
    } finally {
      setBusy(false)
    }
  }, [household, supermarkets, pricesOf, refresh, navigate, toast, opts])

  return { handle, busy }
}
