// Supabase Edge Function · fetch-product-price
// Busca el precio actual de un producto por código de barras (EAN) sin
// problemas de CORS: 1) Open Prices, 2) tienda online de Mercadona.
// Solo usuarios con sesión (JWT verificado por la plataforma y aquí).
import { createClient } from 'jsr:@supabase/supabase-js@2'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

interface Result { price: number | null; supermarket: string | null; source: string; updated_at: string }

const CHAINS: Record<string, string[]> = {
  Mercadona: ['mercadona'],
  Eroski: ['eroski', 'caprabo'],
  Carrefour: ['carrefour'],
  Dia: ['dia', 'supermercados dia'],
  Lidl: ['lidl'],
  Alcampo: ['alcampo', 'auchan'],
  Consum: ['consum', 'charter'],
}

const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

function chainOf(store: string): string | null {
  const t = ` ${norm(store).replace(/[^a-z0-9]+/g, ' ')} `
  for (const [name, aliases] of Object.entries(CHAINS)) if (aliases.some((a) => t.includes(` ${a} `))) return name
  return null
}

async function getJson(url: string, init?: RequestInit, ms = 6000) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), ms)
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal, headers: { 'User-Agent': 'Despensa/1.0 (PWA lista de la compra)', ...(init?.headers ?? {}) } })
    if (!res.ok) return null
    return await res.json()
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

// 1. Open Prices: precios publicados por la comunidad, los más recientes primero
async function fromOpenPrices(barcode: string, hint: string | null): Promise<Result | null> {
  const data = await getJson(`https://prices.openfoodfacts.org/api/v1/prices?product_code=${encodeURIComponent(barcode)}&order_by=-date&size=50`)
  type Item = { price: number; currency: string; date: string; price_is_discounted?: boolean; location?: { osm_brand?: string; osm_name?: string; osm_address_country?: string } }
  const items = ((data?.items ?? []) as Item[]).filter((i) => i.currency === 'EUR' && typeof i.price === 'number' && i.price > 0)
  if (!items.length) return null
  // Solo precios del último año
  const cutoff = Date.now() - 365 * 86400_000
  const recent = items.filter((i) => new Date(i.date).getTime() >= cutoff)
  if (!recent.length) return null
  const withChain = recent.map((i) => ({ ...i, chain: chainOf(`${i.location?.osm_brand ?? ''} ${i.location?.osm_name ?? ''}`) }))
  const hintChain = hint ? chainOf(hint) ?? hint : null
  const score = (i: typeof withChain[number]) =>
    (hintChain && i.chain === hintChain ? 4 : 0) + (i.chain ? 2 : 0) + (i.price_is_discounted ? 0 : 1)
  // Ya vienen ordenados por fecha: ordenación estable por prioridad
  const best = [...withChain].sort((a, b) => score(b) - score(a))[0]
  return { price: Math.round(best.price * 100) / 100, supermarket: best.chain, source: 'openprices', updated_at: new Date(best.date).toISOString() }
}

// 2. Mercadona: buscador público de su tienda online + ficha con EAN exacto
const MERCADONA_ALGOLIA = 'https://7uzjkl1dj0-dsn.algolia.net/1/indexes/products_prod_mad1_es/query?x-algolia-application-id=7UZJKL1DJ0&x-algolia-api-key=9d8f2e39e90df472b4f2e559a116fe17'
async function fromMercadona(barcode: string, name: string | null, brand: string | null): Promise<Result | null> {
  const query = [name, brand].filter(Boolean).join(' ').trim()
  if (!query) return null
  const search = await getJson(MERCADONA_ALGOLIA, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ params: `query=${encodeURIComponent(query)}&hitsPerPage=8` }) })
  const ids = ((search?.hits ?? []) as { id?: string; objectID?: string }[]).map((h) => h.id ?? h.objectID).filter(Boolean).slice(0, 8) as string[]
  const details = await Promise.all(ids.map((id) => getJson(`https://tienda.mercadona.es/api/products/${encodeURIComponent(id)}/?lang=es&wh=mad1`, undefined, 5000)))
  for (const d of details) {
    if (!d || String(d.ean ?? '') !== barcode) continue
    const p = Number(d.price_instructions?.unit_price ?? d.price_instructions?.bulk_price)
    if (p > 0) return { price: Math.round(p * 100) / 100, supermarket: 'Mercadona', source: 'mercadona', updated_at: new Date().toISOString() }
  }
  return null
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })

  // Solo usuarios con sesión iniciada (no basta la clave pública)
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!)
  const { data: { user } } = await supabase.auth.getUser(token)
  if (!user) return json({ error: 'No autorizado' }, 401)

  let body: { barcode?: string; product_name?: string; brand?: string; supermarket_hint?: string } = {}
  try { body = await req.json() } catch { /* cuerpo vacío */ }
  const barcode = String(body.barcode ?? '').replace(/\D/g, '')
  if (barcode.length < 6 || barcode.length > 14) return json({ error: 'Código de barras no válido' }, 400)
  const hint = body.supermarket_hint?.trim() || null

  const [op, mer] = await Promise.all([
    fromOpenPrices(barcode, hint),
    fromMercadona(barcode, body.product_name?.trim() || null, body.brand?.trim() || null),
  ])
  // Prioridad: precio del súper indicado > Open Prices reciente > Mercadona
  const hintChain = hint ? chainOf(hint) : null
  let result: Result | null = null
  if (hintChain === 'Mercadona' && mer) result = mer
  else result = op ?? mer
  return json(result ?? { price: null, supermarket: null, source: 'none', updated_at: new Date().toISOString() })
})
