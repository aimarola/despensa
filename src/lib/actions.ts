import { supabase } from './supabase'

export async function addToList(productId: string, quantity = 1, note?: string) {
  const { error } = await supabase.rpc('add_to_list', { p_product: productId, p_quantity: quantity, p_note: note ?? null })
  if (error) throw error
}

export async function setQuantity(listItemId: string, quantity: number) {
  const { error } = await supabase.from('list_items').update({ quantity }).eq('id', listItemId)
  if (error) throw error
}

export async function removeFromList(listItemId: string) {
  const { error } = await supabase
    .from('list_items')
    .update({ status: 'removed', resolved_at: new Date().toISOString() })
    .eq('id', listItemId)
  if (error) throw error
}

export async function findProductByBarcode(householdId: string, barcode: string) {
  const { data } = await supabase
    .from('products')
    .select('id, name, brand, ref_price')
    .eq('household_id', householdId)
    .eq('barcode', barcode)
    .maybeSingle()
  return data as { id: string; name: string; brand: string | null; ref_price: number | null } | null
}

export async function applyPack(packId: string): Promise<number> {
  const { data, error } = await supabase.rpc('apply_pack', { p_pack_id: packId })
  if (error) throw error
  return Number(data ?? 0)
}

export async function saveListAsPack(householdId: string, name: string, icon: string) {
  const { data, error } = await supabase.rpc('save_list_as_pack', { p_household: householdId, p_name: name, p_icon: icon })
  if (error) throw error
  return data as string
}

export async function mergeProducts(sourceId: string, targetId: string) {
  const { error } = await supabase.rpc('merge_products', { p_source_id: sourceId, p_target_id: targetId })
  if (error) throw error
}

export interface ExternalPrice { price: number | null; supermarket: string | null; source: string; updated_at: string }

/** Precio actual publicado (Open Prices / web del súper) vía Edge Function, sin CORS */
export async function fetchExternalPrice(args: { barcode: string; product_name?: string | null; brand?: string | null; supermarket_hint?: string | null }): Promise<ExternalPrice | null> {
  try {
    const { data, error } = await supabase.functions.invoke('fetch-product-price', { body: args })
    if (error || !data) return null
    const r = data as ExternalPrice
    return typeof r.price === 'number' && r.price > 0 ? r : null
  } catch {
    return null
  }
}
