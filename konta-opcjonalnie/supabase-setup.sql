-- =====================================================================
-- wishly: baza danych dla Supabase (PostgreSQL)
-- Wklej CAŁOŚĆ w Supabase: SQL Editor -> New query -> Run
-- Konta, hasła i potwierdzanie maili obsługuje Supabase Auth.
-- Tu tworzymy tylko dane strony i zabezpieczenia (RLS): każdy widzi i zmienia WYŁĄCZNIE swoje dane.
-- =====================================================================

-- Profil: imię, nazwisko i nazwa wyświetlana (dane logowania są w auth.users)
create table if not exists public.profiles (
    id           uuid primary key references auth.users (id) on delete cascade,
    display_name text not null check (char_length(display_name) between 1 and 40),
    first_name   text not null default '' check (char_length(first_name) <= 50),
    last_name    text not null default '' check (char_length(last_name) <= 60),
    created_at   timestamptz not null default now()
);

create table if not exists public.wishlists (
    id         bigint generated always as identity primary key,
    user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
    name       text not null check (char_length(name) between 1 and 60),
    created_at timestamptz not null default now()
);

create table if not exists public.items (
    id          bigint generated always as identity primary key,
    wishlist_id bigint not null references public.wishlists (id) on delete cascade,
    title       text not null check (char_length(title) between 1 and 150),
    url         text not null default '' check (url = '' or (url ~* '^https?://' and char_length(url) <= 500)),
    image_url   text not null default '' check (image_url = '' or (image_url ~* '^https?://' and char_length(image_url) <= 500)),
    price       numeric(10,2) not null default 0 check (price >= 0),
    bought      boolean not null default false,
    created_at  timestamptz not null default now()
);

create index if not exists items_wishlist_idx on public.items (wishlist_id);
create index if not exists wishlists_user_idx on public.wishlists (user_id);

-- Zabezpieczenia: Row Level Security
alter table public.profiles  enable row level security;
alter table public.wishlists enable row level security;
alter table public.items     enable row level security;

drop policy if exists "profil: czytam swoj"        on public.profiles;
drop policy if exists "listy: wlasciciel"          on public.wishlists;
drop policy if exists "prezenty: wlasciciel listy" on public.items;

create policy "profil: czytam swoj" on public.profiles
    for select to authenticated using (id = auth.uid());

create policy "listy: wlasciciel" on public.wishlists
    for all to authenticated
    using (user_id = auth.uid())
    with check (user_id = auth.uid());

create policy "prezenty: wlasciciel listy" on public.items
    for all to authenticated
    using (exists (select 1 from public.wishlists w where w.id = items.wishlist_id and w.user_id = auth.uid()))
    with check (exists (select 1 from public.wishlists w where w.id = items.wishlist_id and w.user_id = auth.uid()));

-- Uprawnienia (anon, czyli niezalogowani, NIE dostają nic)
revoke all on public.profiles, public.wishlists, public.items from anon;
grant select on public.profiles to authenticated;
grant select, insert, update, delete on public.wishlists, public.items to authenticated;

-- Po rejestracji: automatycznie utwórz profil i pierwszą listę "Główna"
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    insert into public.profiles (id, display_name, first_name, last_name)
    values (
        new.id,
        left(coalesce(nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''), split_part(new.email, '@', 1)), 40),
        left(coalesce(new.raw_user_meta_data ->> 'first_name', ''), 50),
        left(coalesce(new.raw_user_meta_data ->> 'last_name', ''), 60)
    );
    insert into public.wishlists (user_id, name) values (new.id, 'Główna');
    return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
    after insert on auth.users
    for each row execute function public.handle_new_user();
