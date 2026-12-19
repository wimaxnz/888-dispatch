-- Orders Janet forwards from the 888 hub to a supplier for packing (admin.html -> supplier.html).
-- Holds items, quantities and the supplier's price at that moment. No customer details are stored here.
-- Only the api function (service role) reads or writes it.
create table if not exists public.supplier_jobs (
  id          uuid primary key default gen_random_uuid(),
  order_id    text not null,
  supplier_id uuid not null references public.suppliers(id),
  items       jsonb not null,            -- [{sku, name, pack, pieces, price, have}]
  status      text not null default 'sent' check (status in ('sent','confirmed','packed','declined','cancelled')),
  deadline    timestamptz,
  note        text check (length(note) <= 300),
  sms         text,                      -- 'sent' / why not
  created_at  timestamptz not null default now(),
  answered_at timestamptz,
  packed_at   timestamptz
);
create index if not exists supplier_jobs_order on public.supplier_jobs (order_id);
create index if not exists supplier_jobs_supplier on public.supplier_jobs (supplier_id, created_at desc);
-- A double tap can't send the same supplier the same order twice while they still have to answer.
create unique index if not exists supplier_jobs_one_waiting on public.supplier_jobs (order_id, supplier_id) where status = 'sent';
alter table public.supplier_jobs enable row level security;
