-- Lazada stock follows the supplier price lists (owner rule, 2 Dec 2026):
--   * a single item is in stock (5) when any active supplier has a price for it, otherwise 0;
--   * a package is in stock (5) only when EVERY item in lazada_package_items is priced; an item with
--     shopify_sku null is something we don't sell (Oreo, Pocky...) and keeps the package at 0
--     until its contents are changed;
--   * any Lazada SKU we don't know about goes to 0.
-- Supplier saves mark lazada_stock_sync.pending; the minute job pushes changes through lazada-auth/stock-sync.

create table if not exists public.lazada_package_items (
  package_sku text not null,          -- Lazada seller SKU of the package
  label       text not null,          -- line as written in the Lazada description
  shopify_sku text,                   -- the exact product we buy; null = not a product we stock
  primary key (package_sku, label)
);
alter table public.lazada_package_items enable row level security;

create table if not exists public.lazada_stock_sync (
  id int primary key default 1 check (id = 1),
  pending boolean not null default false,
  marked_at timestamptz,
  last_run timestamptz,
  last_result jsonb
);
alter table public.lazada_stock_sync enable row level security;
insert into public.lazada_stock_sync (id) values (1) on conflict do nothing;

-- Shopify SKUs that at least one active supplier has priced.
create or replace function public.priced_shopify_skus()
returns table (sku text) language sql stable security definer set search_path = public as $$
  select distinct x->>'sku'
  from shop_catalog_cache c, jsonb_array_elements(c.products) p, jsonb_array_elements(p->'variants') x
  join supplier_prices sp on sp.variant_id = x->>'id' and sp.price_php is not null and sp.price_php > 0
  join suppliers s on s.id = sp.supplier_id and s.active
  where x->>'sku' is not null;
$$;

-- Wanted Lazada stock for the given seller SKUs.
create or replace function public.lazada_wanted_stock(skus text[], in_stock int default 5)
returns table (seller_sku text, qty int, reason text) language sql stable security definer set search_path = public as $$
  with priced as (select sku from priced_shopify_skus()),
  pk as (
    select i.package_sku,
           bool_and(i.shopify_sku is not null and i.shopify_sku in (select sku from priced)) as ok,
           string_agg(i.label, '; ') filter (where i.shopify_sku is null or i.shopify_sku not in (select sku from priced)) as missing
    from lazada_package_items i group by i.package_sku)
  select s,
         case when pk.package_sku is not null then case when pk.ok then in_stock else 0 end
              when s in (select sku from priced) then in_stock else 0 end,
         case when pk.package_sku is not null then coalesce('package missing: ' || pk.missing, 'package complete')
              when s in (select sku from priced) then 'supplier price' else 'no supplier price' end
  from unnest(skus) s left join pk on pk.package_sku = s;
$$;

-- Supplier saves -> mark a sync as pending (the minute job does the Lazada calls).
create or replace function public.mark_lazada_stock_sync()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update lazada_stock_sync set pending = true, marked_at = now() where id = 1;
  return null;
end $$;

drop trigger if exists supplier_prices_stock_sync on public.supplier_prices;
create trigger supplier_prices_stock_sync after insert or update or delete on public.supplier_prices
  for each statement execute function public.mark_lazada_stock_sync();
drop trigger if exists suppliers_stock_sync on public.suppliers;
create trigger suppliers_stock_sync after update of active or delete on public.suppliers
  for each statement execute function public.mark_lazada_stock_sync();
drop trigger if exists package_items_stock_sync on public.lazada_package_items;
create trigger package_items_stock_sync after insert or update or delete on public.lazada_package_items
  for each statement execute function public.mark_lazada_stock_sync();

-- Minute job: run when pending (waits 1 minute after the last save so a supplier's whole list lands first),
-- plus once a day as a safety net.
create or replace function public.run_lazada_stock_sync(force boolean default false)
returns void language plpgsql security definer set search_path = public, net as $$
begin
  if not exists (select 1 from lazada_tokens where id = 1) then return; end if;
  if not force and not exists (select 1 from lazada_stock_sync where id = 1 and pending and marked_at < now() - interval '1 minute') then return; end if;
  update lazada_stock_sync set pending = false, last_run = now() where id = 1;
  perform net.http_post(
    'https://jssnhzkyhtobhuogddeq.supabase.co/functions/v1/lazada-auth/stock-sync',
    body := '{}'::jsonb,
    headers := jsonb_build_object('content-type', 'application/json',
                                  'x-cron-key', (select value from app_secrets where name = 'cron_key')),
    timeout_milliseconds := 120000);
end $$;

revoke execute on function public.priced_shopify_skus() from public, anon, authenticated;
revoke execute on function public.lazada_wanted_stock(text[], int) from public, anon, authenticated;
revoke execute on function public.run_lazada_stock_sync(boolean) from public, anon, authenticated;
revoke execute on function public.mark_lazada_stock_sync() from public, anon, authenticated;

select cron.unschedule(jobid) from cron.job where jobname in ('lazada-stock-sync', 'lazada-stock-sync-daily');
select cron.schedule('lazada-stock-sync', '* * * * *', 'select public.run_lazada_stock_sync()');
select cron.schedule('lazada-stock-sync-daily', '41 22 * * *', 'select public.run_lazada_stock_sync(true)');

-- Package contents as written in each Lazada description on 2 Dec 2026 (after the owner-approved swaps).
delete from public.lazada_package_items;
insert into public.lazada_package_items (package_sku, label, shopify_sku) values
 ('888-ULAM','Century Tuna 155g','888-CENTURY-TUNA-FLAKE-1'),
 ('888-ULAM','Mega Sardines 155g','888-MEGA-SARDINES-IN-T-10'),
 ('888-ULAM','Argentina Corned Beef 150g','888-ARGENTINA-CORNED-B-6'),
 ('888-ULAM','CDO Meat Loaf','888-CDO-MEAT-LOAF-150G-1'),
 ('888-ULAMPAMILYA','Century Tuna 155g','888-CENTURY-TUNA-FLAKE-1'),
 ('888-ULAMPAMILYA','Mega Sardines 155g','888-MEGA-SARDINES-IN-T-10'),
 ('888-ULAMPAMILYA','Argentina Corned Beef 150g','888-ARGENTINA-CORNED-B-6'),
 ('888-ULAMPAMILYA','Ma Ling Chicken Luncheon Meat 397g','888-MA-LING-CHICKEN-LU-2'),
 ('888-MERIENDA','Piattos Cheese 85g','888-JACK-N-JILL-PIATTO-3'),
 ('888-MERIENDA','Nova Country Cheddar 78g','888-JACK-N-JILL-NOVA-C-3'),
 ('888-MERIENDA','Oishi Prawn Crackers 90g','888-OISHI-PRAWN-CRACKE-3'),
 ('888-MERIENDA','SkyFlakes Crackers 25g x 24','888-M-Y-SAN-SKYFLAKES--1'),
 ('888-MERIENDA','Hansel Mocha Sandwich','888-REBISCO-HANSEL-MOC-1'),
 ('888-MERIENDA','Cream-O Vanilla Cookies','888-JACK-N-JILL-CREAM--1'),
 ('888-MERIENDA','Choco Mucho','888-REBISCO-CHOCO-MUCH-1'),
 ('888-MERIENDA','Zest-O Orange 200ml x 10','888-ZEST-O-ORANGE-JUIC-1'),
 ('888-MERIENDA','Milo Activ-Go 600g','888-MILO-ACTIV-GO-CHOC-1'),
 ('888-SALOSALO','Lucky Me! Pancit Canton Original','888-LUCKY-ME-CANTON-ORIGINAL-X10'),
 ('888-SALOSALO','Bear Brand 680g','888-BEAR-BRAND-680G'),
 ('888-SALOSALO','Birch Tree 660g','888-BIRCH-TREE-FORTIFI-1'),
 ('888-SALOSALO','Nescafe 3-in-1 Original Twin x 10','888-NESCAF-3-IN-1-ORIG-10'),
 ('888-SALOSALO','Argentina Corned Beef 150g','888-ARGENTINA-CORNED-B-6'),
 ('888-SALOSALO','Century Tuna Flakes in Oil 155g','888-CENTURY-TUNA-FLAKE-1'),
 ('888-SALOSALO','Mega Sardines 155g','888-MEGA-SARDINES-IN-T-10'),
 ('888-SALOSALO','Cream-O Vanilla Cookies','888-JACK-N-JILL-CREAM--1'),
 ('888-NOCHEBUENA','Purefoods Chinese Style Luncheon Meat 350g','888-PUREFOODS-CHINESE-LUNCHEON-350G-X2'),
 ('888-NOCHEBUENA','Eden Original Cheese 430g','888-EDEN-ORIGINAL-CHEE-1'),
 ('888-NOCHEBUENA','Del Monte Spaghetti Pasta 900g','888-DEL-MONTE-SPAGHETT-1'),
 ('888-NOCHEBUENA','Del Monte Sweet Style Spaghetti Sauce 900g','888-DELMONTE-SPAG-SAUCE-900G'),
 ('888-NOCHEBUENA','Royal Elbow Macaroni 400g','888-ROYAL-PREMIUM-ELBO-2'),
 ('888-NOCHEBUENA','Del Monte Fiesta Fruit Cocktail 836g','888-DEL-MONTE-FIESTA-F-1'),
 ('888-NOCHEBUENA','Nestle All Purpose Cream 250ml','888-NESTL-ALL-PURPOSE-1'),
 ('888-NOCHEBUENA','Alaska Condensada 370g','888-ALASKA-CONDENSADA-3'),
 ('888-NOCHEBUENA','CDO Kaong Red 340g','888-CDO-KAONG-RED-340G-1'),
 ('888-NOCHEBUENA','CDO Nata de Coco Red 340g','888-CDO-NATA-DE-COCO-R-1'),
 ('888-NOCHEBUENA','Lady''s Choice Real Mayonnaise 470ml','888-LADY-S-CHOICE-REAL-1'),
 ('888-NOCHEBUENA','Magnolia Quickmelt Cheese 160g','888-MAGNOLIA-QUICKMELT-2'),
 ('888-NOCHEBUENA','Milo Activ-Go Sachets 24g x 12','888-MILO-ACTIV-GO-SACH-1'),
 ('888-UMAGA','Nescafe 3-in-1 Original Twin x 10','888-NESCAF-3-IN-1-ORIG-10'),
 ('888-UMAGA','Milo Activ-Go Sachets 24g x 12','888-MILO-ACTIV-GO-SACH-1'),
 ('888-UMAGA','Bear Brand 680g','888-BEAR-BRAND-680G'),
 ('888-UMAGA','Alaska Condensada 370g','888-ALASKA-CONDENSADA-3'),
 ('888-UMAGA','Tang Orange 19g','888-TANG-POWDERED-JUIC-1'),
 ('888-UMAGA','Cream-O Vanilla Cookies','888-JACK-N-JILL-CREAM--1'),
 ('888-TIPID','Sinandomeng Rice 5kg','888-SINANDOMENG-RICE-5KG'),
 ('888-TIPID','Lucky Me! Pancit Canton Original 60g','888-LUCKY-ME-CANTON-ORIGINAL-X10'),
 ('888-TIPID','Lucky Me! Instant Mami Chicken 55g','888-LUCKY-ME-MAMI-CHICKEN-X10'),
 ('888-TIPID','Mega Sardines 155g','888-MEGA-SARDINES-IN-T-10'),
 ('888-TIPID','Century Tuna Flakes in Oil 155g','888-CENTURY-TUNA-FLAKE-1'),
 ('888-TIPID','Argentina Corned Beef 150g','888-ARGENTINA-CORNED-B-6'),
 ('888-TIPID','Jolly Heartmate Canola Oil 1L','888-JOLLY-HEARTMATE-CA-1'),
 ('888-TIPID','Nescafe 3-in-1 Original Twin x 10','888-NESCAF-3-IN-1-ORIG-10'),
 ('888-ALMUSAL','Nescafe 3-in-1 Original Twin, 30 sticks','888-NESCAF-3-IN-1-ORIG-10'),
 ('888-ALMUSAL','Bear Brand 680g','888-BEAR-BRAND-680G'),
 ('888-ALMUSAL','Quaker Quick Cook Oatmeal 800g','888-QUAKER-QUICK-COOK--1'),
 ('888-ALMUSAL','Lady''s Choice Sandwich Spread 220ml','888-LADY-S-CHOICE-SAND-1'),
 ('888-ALMUSAL','Skippy Chunky Peanut Butter 340g','888-SKIPPY-CHUNKY-PEAN-1'),
 ('888-ALMUSAL','Purefoods Liver Spread 85g','888-PUREFOODS-LIVER-SP-6'),
 ('888-ALMUSAL','Purefoods Corned Beef 210g','888-PUREFOODS-CORNED-B-3'),
 ('888-ALMUSAL','CDO Meat Loaf 150g','888-CDO-MEAT-LOAF-150G-1'),
 ('888-ALMUSAL','KCC Refined White Sugar 1kg','888-KCC-REFINED-WHITE--2'),
 ('888-MALINIS','Ariel Detergent Powder 1.19kg','888-ARIEL-POWDER-1190G'),
 ('888-MALINIS','Downy Fabric Conditioner 24 sachets','888-DOWNY-FABRIC-CONDI-1'),
 ('888-MALINIS','Joy Dishwashing Liquid Kalamansi','888-JOY-DISHWASHING-LI-1'),
 ('888-MALINIS','Safeguard Bar Soap Pure White x 3','888-SAFEGUARD-BAR-SOAP-1'),
 ('888-MALINIS','Mane ''n Tail Shampoo 355ml','888-MANE-N-TAIL-HAIR-B-1'),
 ('888-MALINIS','Colgate Toothpaste Active Salt 132g','888-COLGATE-TOOTHPASTE-1'),
 ('888-MALINIS','Colgate Extra Clean Toothbrush 4 pcs','888-COLGATE-EXTRA-CLEA-1'),
 ('888-MALINIS','Sanicare Bathroom Tissue 12 rolls','888-SANICARE-BATHROOM--1'),
 ('888-MALINIS','Zonrox Bleach Plus 900ml','888-ZONROX-BLEACH-PLUS-1'),
 ('888-MALINIS','Rhea 70% Isopropyl Alcohol 500ml','888-RHEA-70-ISOPROPYL-1'),
 ('888-PAMILYA','Farm Boy Sinandomeng Rice 10kg','888-FARM-BOY-SINANDOME-1'),
 ('888-PAMILYA','Lucky Me! Pancit Canton Original 60g','888-LUCKY-ME-CANTON-ORIGINAL-X10'),
 ('888-PAMILYA','Lucky Me! Instant Mami Chicken 55g','888-LUCKY-ME-MAMI-CHICKEN-X10'),
 ('888-PAMILYA','Mega Sardines 155g','888-MEGA-SARDINES-IN-T-10'),
 ('888-PAMILYA','Century Tuna Flakes in Oil 155g','888-CENTURY-TUNA-FLAKE-1'),
 ('888-PAMILYA','Argentina Corned Beef 150g','888-ARGENTINA-CORNED-B-6'),
 ('888-PAMILYA','CDO Meat Loaf 150g','888-CDO-MEAT-LOAF-150G-1'),
 ('888-PAMILYA','Libby''s Vienna Sausage 130g','888-LIBBY-S-VIENNA-SAU-3'),
 ('888-PAMILYA','Jolly Heartmate Canola Oil 1L','888-JOLLY-HEARTMATE-CA-1'),
 ('888-PAMILYA','Silver Swan Soy Sauce 1L','888-SILVER-SWAN-SOY-1L'),
 ('888-PAMILYA','Datu Puti White Vinegar 1L','888-DATU-PUTI-WHITE-VI-1'),
 ('888-PAMILYA','Rufina Patis 750ml (named in title, not a product we stock)',null),
 ('888-PAMILYA','Knorr Sinigang sa Sampalok Mix 44g','888-KNORR-SINIGANG-SA-1'),
 ('888-PAMILYA','KCC Refined White Sugar 1kg','888-KCC-REFINED-WHITE--2'),
 ('888-PAMILYA','Ram Coarse Iodized Salt 1kg','888-RAM-COARSE-IODIZED-2'),
 ('888-PAMILYA','Nescafe 3-in-1 Original Twin x 10','888-NESCAF-3-IN-1-ORIG-10'),
 ('888-LOLOLOLA','Ensure Gold Vanilla 380g','888-ENSURE-GOLD-VANILL-1'),
 ('888-LOLOLOLA','Anlene Gold 5x 990g','888-ANLENE-GOLD-5X-ADU-1'),
 ('888-LOLOLOLA','Quaker Quick Cook Oatmeal 800g','888-QUAKER-QUICK-COOK--1'),
 ('888-LOLOLOLA','SkyFlakes Crackers','888-M-Y-SAN-SKYFLAKES--1'),
 ('888-LOLOLOLA','Century Tuna Chunks in Water 184g','888-CENTURY-TUNA-CHUNK-1'),
 ('888-LOLOLOLA','Campbell''s Cream of Mushroom 298g','888-CAMPBELL-S-CREAM-O-1'),
 ('888-LOLOLOLA','KCC Brown Sugar 1kg','888-KCC-BROWN-SUGAR-2'),
 ('888-LOLOLOLA','Ludy''s Salabat Ginger Tea 12 sachets','888-LUDY-S-SALABAT-GIN-1'),
 ('888-BIGAS','Sinandomeng Rice 25kg sack','888-SINANDOMENG-RICE-25KG'),
 ('888-BIGAS','Lucky Me! Pancit Canton Original 60g','888-LUCKY-ME-CANTON-ORIGINAL-X10'),
 ('888-BIGAS','Lucky Me! Instant Mami Chicken 55g','888-LUCKY-ME-MAMI-CHICKEN-X10'),
 ('888-BIGAS','Mega Sardines 155g','888-MEGA-SARDINES-IN-T-10'),
 ('888-BIGAS','Century Tuna Flakes in Oil 155g','888-CENTURY-TUNA-FLAKE-1'),
 ('888-BIGAS','Argentina Corned Beef 150g','888-ARGENTINA-CORNED-B-6'),
 ('888-BIGAS','CDO Meat Loaf 150g','888-CDO-MEAT-LOAF-150G-1'),
 ('888-BIGAS','Libby''s Vienna Sausage 130g','888-LIBBY-S-VIENNA-SAU-3'),
 ('888-BIGAS','Jolly Heartmate Canola Oil 1L','888-JOLLY-HEARTMATE-CA-1'),
 ('888-BIGAS','Silver Swan Soy Sauce 1L','888-SILVER-SWAN-SOY-1L'),
 ('888-BIGAS','Datu Puti White Vinegar 1L','888-DATU-PUTI-WHITE-VI-1'),
 ('888-BIGAS','Rufina Patis 750ml (not a product we stock)',null),
 ('888-BIGAS','Mama Sita''s Oyster Sauce 405g','888-MAMA-SITA-S-OYSTER-1'),
 ('888-BIGAS','Knorr Sinigang sa Sampalok Mix 44g','888-KNORR-SINIGANG-SA-1'),
 ('888-BIGAS','Maggi Magic Sarap','888-MAGGI-MAGIC-SARAP--2'),
 ('888-BIGAS','KCC Refined White Sugar 1kg','888-KCC-REFINED-WHITE--2'),
 ('888-BIGAS','Ram Coarse Iodized Salt 1kg','888-RAM-COARSE-IODIZED-2'),
 ('888-BIGAS','Nescafe 3-in-1 Original Twin, 30 sticks','888-NESCAF-3-IN-1-ORIG-10'),
 ('888-BIGAS','Bear Brand 680g','888-BEAR-BRAND-680G'),
 ('888-PROSPERITY','Farm Boy Sinandomeng Rice 10kg','888-FARM-BOY-SINANDOME-1'),
 ('888-PROSPERITY','Lucky Me! Pancit Canton Original 60g','888-LUCKY-ME-CANTON-ORIGINAL-X10'),
 ('888-PROSPERITY','Mega Sardines 155g','888-MEGA-SARDINES-IN-T-10'),
 ('888-PROSPERITY','Century Tuna Flakes in Oil 155g','888-CENTURY-TUNA-FLAKE-1'),
 ('888-PROSPERITY','Purefoods Corned Beef 210g','888-PUREFOODS-CORNED-B-3'),
 ('888-PROSPERITY','Spam Luncheon Meat Classic 340g','888-SPAM-LUNCHEON-MEAT-1'),
 ('888-PROSPERITY','Purefoods Chinese Style Luncheon Meat 350g','888-PUREFOODS-CHINESE-LUNCHEON-350G-X2'),
 ('888-PROSPERITY','Magnolia Queso de Bola 350g','888-MAGNOLIA-QUESO-DE-1'),
 ('888-PROSPERITY','Del Monte Spaghetti Sauce + Pasta Set','888-DELMONTE-SPAG-SAUCE-PASTA-SET'),
 ('888-PROSPERITY','Del Monte Fiesta Fruit Cocktail 836g','888-DEL-MONTE-FIESTA-F-1'),
 ('888-PROSPERITY','Jolly Heartmate Canola Oil 1L','888-JOLLY-HEARTMATE-CA-1'),
 ('888-PROSPERITY','Silver Swan Doble Buenas Pack','888-SILVER-SWAN-DOBLE-BUENAS-1L-X2'),
 ('888-PROSPERITY','Nescafe 3-in-1 Original Twin, 30 sticks','888-NESCAF-3-IN-1-ORIG-10'),
 ('888-PROSPERITY','Bear Brand 680g','888-BEAR-BRAND-680G'),
 ('888-PROSPERITY','Milo Activ-Go 600g','888-MILO-ACTIV-GO-CHOC-1'),
 ('888-PROSPERITY','Choco Mucho','888-REBISCO-CHOCO-MUCH-1'),
 ('888-PROSPERITY','SkyFlakes Crackers','888-M-Y-SAN-SKYFLAKES--1'),
 ('888-PROSPERITY','Piattos Cheese 85g','888-JACK-N-JILL-PIATTO-3'),
 ('888-PROSPERITY','Ariel Detergent Powder 1.19kg','888-ARIEL-POWDER-1190G'),
 ('888-PROSPERITY','Safeguard Bar Soap x 3','888-SAFEGUARD-BAR-SOAP-1'),
 ('888-PROSPERITY','Sanicare Bathroom Tissue 12 rolls','888-SANICARE-BATHROOM--1'),
 ('888-PROSPERITY','Kraft Eden Cheese 160g (we only stock Eden 430g)',null),
 ('888-PROSPERITY','Nestle All Purpose Cream 250ml','888-NESTL-ALL-PURPOSE-1'),
 ('888-PROSPERITY','Alaska Condensada 370g','888-ALASKA-CONDENSADA-3'),
 ('888-PROSPERITY','Cream-O Vanilla Cookies','888-JACK-N-JILL-CREAM--1'),
 ('888-PROSPERITY','Zest-O Orange 200ml x 10','888-ZEST-O-ORANGE-JUIC-1'),
 ('888-ARAWARAW','Farm Boy Thai Jasmine Rice 2kg (we only stock 5kg)',null),
 ('888-ARAWARAW','Baguio Coconut Oil 500ml (we only stock 1L)',null),
 ('888-ARAWARAW','Bear Brand Milk Powder 300g (not stocked)',null),
 ('888-ARAWARAW','Nescafe Creamy White Multipack (not stocked)',null),
 ('888-ARAWARAW','Lucky Me! Pancit Canton','888-LUCKY-ME-CANTON-ORIGINAL-X10'),
 ('888-ARAWARAW','Century Tuna 155g','888-CENTURY-TUNA-FLAKE-1'),
 ('888-ARAWARAW','Argentina Corned Beef 150g','888-ARGENTINA-CORNED-B-6'),
 ('888-ARAWARAW','Mega Sardines 155g','888-MEGA-SARDINES-IN-T-10'),
 ('888-ARAWARAW','Oreo Multipack (not stocked)',null),
 ('888-PAMILYA-B','Jasmine Rice 5kg','888-FARM-BOY-THAI-JASM-1'),
 ('888-PAMILYA-B','Baguio Coconut Oil 1L','888-BAGUIO-PURE-COCONU-1'),
 ('888-PAMILYA-B','Bear Brand Milk Powder 300g (not stocked)',null),
 ('888-PAMILYA-B','Nescafe Creamy White Multipack (not stocked)',null),
 ('888-PAMILYA-B','Lucky Me! Pancit Canton','888-LUCKY-ME-CANTON-ORIGINAL-X10'),
 ('888-PAMILYA-B','Century Tuna 155g','888-CENTURY-TUNA-FLAKE-1'),
 ('888-PAMILYA-B','Argentina Corned Beef 150g','888-ARGENTINA-CORNED-B-6'),
 ('888-PAMILYA-B','Mega Sardines 155g','888-MEGA-SARDINES-IN-T-10'),
 ('888-PAMILYA-B','Oreo Multipack (not stocked)',null),
 ('888-LUTONGBAHAY','Baguio Coconut Oil 1L','888-BAGUIO-PURE-COCONU-1'),
 ('888-LUTONGBAHAY','Datu Puti Soy Sauce (named in title, not stocked)',null),
 ('888-LUTONGBAHAY','Silver Swan White Vinegar (named in title, not stocked)',null),
 ('888-LUTONGBAHAY','UFC Banana Catsup 320g (not stocked)',null),
 ('888-LUTONGBAHAY','UFC Spaghetti Sauce 500g (not stocked)',null),
 ('888-LUTONGBAHAY','Datu Puti Oyster Sauce 170g (named in title, not stocked)',null),
 ('888-LUTONGBAHAY','Knorr Chili Liquid Seasoning 130ml (not stocked)',null),
 ('888-LINISBAHAY','Joy Lemon Dishwashing Liquid 355ml (not stocked)',null),
 ('888-LINISBAHAY','Ariel Sunrise Fresh Detergent 66g','888-ARIEL-POWDER-66G-X7'),
 ('888-LINISBAHAY','Surf Cherry Blossom Detergent 65g (named in title, not stocked)',null),
 ('888-LINISBAHAY','Zonrox Bleach Color Safe 450ml (not stocked)',null),
 ('888-LINISBAHAY','Zonrox Multi Clean 900ml (not stocked)',null),
 ('888-LINISBAHAY','Surf Luxe Fabric Conditioner 69ml (named in title, not stocked)',null),
 ('888-TREATS','Pocky Chocolate (not stocked)',null),
 ('888-TREATS','Pocky Strawberry (not stocked)',null),
 ('888-TREATS','Pocky Cookies & Cream (not stocked)',null),
 ('888-TREATS','Oreo Chocolate Creme Multipack (not stocked)',null),
 ('888-TREATS','Cadbury Dairy Milk Oreo Bars (not stocked)',null);
