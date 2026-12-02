-- Message thread between 888 and each supplier, shown under the supplier's price list (supplier.html)
-- and on the owner's Suppliers tab (prices.html). Only the api function (service role) reads or writes it.
create table if not exists public.supplier_messages (
  id          bigserial primary key,
  supplier_id uuid not null references public.suppliers(id) on delete cascade,
  from_owner  boolean not null,          -- true = 888 asked, false = the supplier answered
  body        text not null check (length(body) between 1 and 1000),
  variant_id  text,                      -- optional: the item the message is about
  at          timestamptz not null default now(),
  seen_at     timestamptz,               -- when the other side opened it
  sms         text                       -- owner messages: 'sent' / why not
);
create index if not exists supplier_messages_supplier on public.supplier_messages (supplier_id, id);
alter table public.supplier_messages enable row level security;
