-- =====================================================================
--  Despensa v3 · packs, fusión de productos y precios externos
--  (ejecutar después de schema.sql y v2_categorias_precios.sql;
--   idempotente: se puede repetir sin problema)
-- =====================================================================

-- ---------------------------------------------------------------------
-- Orígenes de precio: además de manual/compra/openprices, webs de súper
-- ---------------------------------------------------------------------
alter table public.product_prices drop constraint if exists product_prices_source_check;
alter table public.product_prices add constraint product_prices_source_check
  check (source in ('manual','compra','openprices','mercadona','web'));

-- ---------------------------------------------------------------------
-- Packs: listas recurrentes que se vuelcan en la lista de un toque
-- ---------------------------------------------------------------------
create table if not exists public.packs (
  id           uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  name         text not null check (length(trim(name)) > 0),
  icon         text not null default '📦',
  created_at   timestamptz not null default now()
);
create index if not exists packs_household_idx on public.packs(household_id, name);

create table if not exists public.pack_items (
  id         uuid primary key default gen_random_uuid(),
  pack_id    uuid not null references public.packs(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  quantity   int  not null default 1 check (quantity > 0),
  unique (pack_id, product_id)
);
create index if not exists pack_items_product_idx on public.pack_items(product_id);

alter table public.packs      enable row level security;
alter table public.pack_items enable row level security;

drop policy if exists packs_all on public.packs;
create policy packs_all on public.packs for all to authenticated
  using (public.is_member(household_id))
  with check (public.is_member(household_id));

drop policy if exists pack_items_all on public.pack_items;
create policy pack_items_all on public.pack_items for all to authenticated
  using (exists (select 1 from public.packs k
                 where k.id = pack_id and public.is_member(k.household_id)))
  with check (exists (select 1 from public.packs k join public.products p on p.id = product_id
                      where k.id = pack_id and p.household_id = k.household_id
                        and public.is_member(k.household_id)));

revoke all on public.packs, public.pack_items from anon;
grant select, insert, update, delete on public.packs, public.pack_items to authenticated;

-- Vuelca todos los productos de un pack en la lista (suma si ya estaban pendientes)
create or replace function public.apply_pack(p_pack_id uuid)
returns int
language plpgsql security invoker set search_path = public as $$
declare hid uuid; r record; n int := 0;
begin
  select household_id into hid from packs where id = p_pack_id;
  if hid is null or not public.is_member(hid) then raise exception 'Pack no encontrado'; end if;

  for r in select product_id, quantity from pack_items where pack_id = p_pack_id loop
    update list_items set quantity = quantity + r.quantity
     where product_id = r.product_id and status = 'pending';
    if not found then
      insert into list_items(household_id, product_id, quantity, added_by)
        values (hid, r.product_id, r.quantity, auth.uid());
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;

-- Guarda la lista pendiente actual como un pack nuevo
create or replace function public.save_list_as_pack(p_household uuid, p_name text, p_icon text default '📦')
returns uuid
language plpgsql security invoker set search_path = public as $$
declare kid uuid;
begin
  if not public.is_member(p_household) then raise exception 'Sin permiso'; end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'El pack necesita un nombre'; end if;
  insert into packs(household_id, name, icon)
    values (p_household, trim(p_name), coalesce(nullif(trim(p_icon), ''), '📦'))
    returning id into kid;
  insert into pack_items(pack_id, product_id, quantity)
    select kid, product_id, quantity from list_items
     where household_id = p_household and status = 'pending'
    on conflict (pack_id, product_id) do nothing;
  return kid;
end $$;

-- ---------------------------------------------------------------------
-- Fusión de productos duplicados (todo o nada)
-- ---------------------------------------------------------------------
create or replace function public.merge_products(p_source_id uuid, p_target_id uuid)
returns uuid
language plpgsql security invoker set search_path = public as $$
declare src products%rowtype; tgt products%rowtype; src_li list_items%rowtype;
begin
  if p_source_id = p_target_id then raise exception 'Elige otro producto'; end if;
  select * into src from products where id = p_source_id for update;
  select * into tgt from products where id = p_target_id for update;
  if src.id is null or tgt.id is null then raise exception 'Producto no encontrado'; end if;
  if src.household_id <> tgt.household_id or not public.is_member(tgt.household_id) then
    raise exception 'Sin permiso';
  end if;

  -- 1. Historial de compras
  update purchases set product_id = p_target_id where product_id = p_source_id;

  -- 1b. Packs: si el pack ya tenía el destino, se suman las cantidades
  update pack_items t set quantity = t.quantity + s.quantity
    from pack_items s
   where s.product_id = p_source_id and t.product_id = p_target_id and t.pack_id = s.pack_id;
  delete from pack_items s
   where s.product_id = p_source_id
     and exists (select 1 from pack_items t where t.pack_id = s.pack_id and t.product_id = p_target_id);
  update pack_items set product_id = p_target_id where product_id = p_source_id;

  -- 2. Precios: gana el más reciente en cada supermercado
  insert into product_prices(product_id, supermarket_id, price, source, updated_at)
    select p_target_id, supermarket_id, price, source, updated_at
      from product_prices where product_id = p_source_id
    on conflict (product_id, supermarket_id) do update
      set price = excluded.price, source = excluded.source, updated_at = excluded.updated_at
      where excluded.updated_at > product_prices.updated_at;
  delete from product_prices where product_id = p_source_id;

  insert into product_supermarkets(product_id, supermarket_id)
    select p_target_id, supermarket_id from product_supermarkets where product_id = p_source_id
    on conflict do nothing;
  delete from product_supermarkets where product_id = p_source_id;

  -- 3. Lista: si los dos estaban pendientes se suman en el destino
  select * into src_li from list_items where product_id = p_source_id and status = 'pending';
  if src_li.id is not null then
    update list_items set quantity = quantity + src_li.quantity,
                          note = coalesce(note, src_li.note)
     where product_id = p_target_id and status = 'pending';
    if found then
      delete from list_items where id = src_li.id;
    end if;
  end if;
  update list_items set product_id = p_target_id where product_id = p_source_id;

  -- 4. Completar huecos del destino y borrar el duplicado
  update products set barcode = null where id = p_source_id;
  update products set
      brand     = coalesce(tgt.brand, src.brand),
      barcode   = coalesce(tgt.barcode, src.barcode),
      image_url = coalesce(tgt.image_url, src.image_url),
      ref_price = coalesce(tgt.ref_price, src.ref_price),
      category  = case when tgt.category = 'otros' then src.category else tgt.category end
   where id = p_target_id;
  delete from products where id = p_source_id;
  return p_target_id;
end $$;

-- ---------------------------------------------------------------------
-- Nadie sin sesión puede llamar a las funciones
-- ---------------------------------------------------------------------
revoke execute on function public.apply_pack(uuid) from public, anon;
revoke execute on function public.save_list_as_pack(uuid, text, text) from public, anon;
revoke execute on function public.merge_products(uuid, uuid) from public, anon;
grant execute on function public.apply_pack(uuid) to authenticated;
grant execute on function public.save_list_as_pack(uuid, text, text) to authenticated;
grant execute on function public.merge_products(uuid, uuid) to authenticated;

-- Tiempo real para packs
do $$
begin
  begin alter publication supabase_realtime add table public.packs; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.pack_items; exception when duplicate_object then null; end;
end $$;
