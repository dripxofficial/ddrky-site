create extension if not exists pgcrypto;

create table if not exists public.products (
    id text primary key,
    name text not null,
    category text not null default 'tshirt',
    price integer not null check (price > 0),
    image text not null,
    sizes text[] not null default '{}',
    colors text[] not null default '{}',
    active boolean not null default true,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create table if not exists public.profiles (
    id uuid primary key references auth.users(id) on delete cascade,
    type text not null check (type in ('client', 'pattern')),
    name text not null,
    phone text not null,
    email text not null,
    pattern_status text,
    requested_pattern_discount integer,
    requested_pattern_code text,
    approved_pattern_discount integer,
    pattern_code text unique,
    created_at timestamptz not null default now(),
    constraint valid_pattern_profile check (
        (type = 'client' and pattern_status is null) or
        (type = 'pattern' and pattern_status in ('pending', 'approved', 'rejected'))
    )
);

create table if not exists public.promo_codes (
    code text primary key,
    pattern_account_id uuid references public.profiles(id) on delete set null,
    discount_per_item integer not null check (discount_per_item between 0 and 1000),
    active boolean not null default false,
    created_at timestamptz not null default now()
);

create table if not exists public.orders (
    id text primary key,
    account_id uuid references public.profiles(id) on delete set null,
    name text not null,
    phone text not null,
    address text not null,
    delivery_latitude double precision,
    delivery_longitude double precision,
    payment text not null check (payment in ('Orange Money', 'Moov Money')),
    products jsonb not null,
    subtotal integer not null check (subtotal >= 0),
    discount integer not null default 0 check (discount >= 0),
    total integer not null check (total >= 0),
    delivery_estimate_distance_km double precision,
    delivery_estimate_fee_fcfa integer,
    delivery_fee_fcfa integer,
    pattern_commission integer not null default 0,
    promo_code text references public.promo_codes(code) on delete set null,
    status text not null default 'Frais de livraison à confirmer',
    payment_status text not null default 'pending'
        check (payment_status in ('pending', 'confirmed', 'rejected')),
    payment_confirmed_at timestamptz,
    created_at timestamptz not null default now()
);

create table if not exists public.pattern_withdrawals (
    id uuid primary key default gen_random_uuid(),
    account_id uuid not null references public.profiles(id) on delete cascade,
    amount integer not null check (amount > 0),
    method text not null check (method in ('orange_money', 'moov_money')),
    phone text not null,
    status text not null default 'pending'
        check (status in ('pending', 'paid', 'rejected')),
    created_at timestamptz not null default now(),
    updated_at timestamptz
);

create table if not exists public.app_settings (
    key text primary key,
    value jsonb not null
);

insert into public.app_settings (key, value)
values ('pattern_commission_pool', '1000'::jsonb)
on conflict (key) do nothing;

create index if not exists orders_account_created_idx
    on public.orders (account_id, created_at desc);
create index if not exists orders_created_idx
    on public.orders (created_at desc);
create index if not exists withdrawals_account_created_idx
    on public.pattern_withdrawals (account_id, created_at desc);

create or replace function public.create_ddrky_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    account_type text := new.raw_user_meta_data ->> 'type';
begin
    if account_type not in ('client', 'pattern') then
        raise exception 'Invalid DDRKY account type';
    end if;

    insert into public.profiles (
        id,
        type,
        name,
        phone,
        email,
        pattern_status,
        requested_pattern_discount,
        requested_pattern_code,
        pattern_code
    ) values (
        new.id,
        account_type,
        coalesce(new.raw_user_meta_data ->> 'name', ''),
        coalesce(new.raw_user_meta_data ->> 'phone', ''),
        new.email,
        case when account_type = 'pattern' then 'pending' else null end,
        case when account_type = 'pattern'
            then nullif(new.raw_user_meta_data ->> 'requested_pattern_discount', '')::integer
            else null
        end,
        new.raw_user_meta_data ->> 'requested_pattern_code',
        null
    );

    return new;
end;
$$;

drop trigger if exists create_ddrky_profile_after_signup on auth.users;
create trigger create_ddrky_profile_after_signup
    after insert on auth.users
    for each row execute procedure public.create_ddrky_profile();

alter table public.products enable row level security;
alter table public.profiles enable row level security;
alter table public.promo_codes enable row level security;
alter table public.orders enable row level security;
alter table public.pattern_withdrawals enable row level security;
alter table public.app_settings enable row level security;

revoke all on public.products, public.profiles, public.promo_codes,
    public.orders, public.pattern_withdrawals, public.app_settings
    from anon, authenticated;
grant all on public.products, public.profiles, public.promo_codes,
    public.orders, public.pattern_withdrawals, public.app_settings
    to service_role;
