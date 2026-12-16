-- =====================================================================
-- wishly: baza danych dla Supabase (PostgreSQL)
-- Wklej CAŁOŚĆ w Supabase: SQL Editor -> New query -> Run
-- Skrypt można uruchamiać wielokrotnie (także na istniejącej bazie - to jest aktualizacja).
-- Konta, hasła i potwierdzanie maili obsługuje Supabase Auth.
-- Tu tworzymy dane strony i zabezpieczenia (RLS):
--   * edytować można WYŁĄCZNIE swoje dane,
--   * inni użytkownicy mogą znaleźć Cię po nicku i zobaczyć Twoje listy (tylko do odczytu),
--     przez funkcje poniżej - tabele nadal są dla innych zamknięte.
-- =====================================================================

-- Profil: imię, nazwisko i nick (display_name). Dane logowania są w auth.users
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

-- Unikalny nick (bez względu na wielkość liter).
-- Najpierw naprawiamy ewentualne duplikaty z wcześniejszych wersji (starszemu kontu zostaje nick bez zmian).
update public.profiles p
   set display_name = left(p.display_name, 34) || '_' || substr(p.id::text, 1, 5)
 where exists (
        select 1 from public.profiles q
         where lower(q.display_name) = lower(p.display_name) and q.id < p.id);

create unique index if not exists profiles_display_name_uq on public.profiles (lower(display_name));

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

-- Uprawnienia do tabel (anon, czyli niezalogowani, NIE dostają nic)
revoke all on public.profiles, public.wishlists, public.items from anon;
grant select on public.profiles to authenticated;
grant select, insert, update, delete on public.wishlists, public.items to authenticated;

-- ---------------------------------------------------------------------
-- Funkcje: sprawdzanie nicku, wyszukiwanie użytkowników, publiczny widok list
-- ---------------------------------------------------------------------

-- Czy nick jest wolny? (wołane przy rejestracji, jeszcze przed zalogowaniem)
create or replace function public.nick_available(nick text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
    select not exists (
        select 1 from public.profiles where lower(display_name) = lower(trim(nick))
    );
$$;

-- Wyszukiwanie po nicku (fragment, bez względu na wielkość liter). Tylko dla zalogowanych.
-- Zwraca wyłącznie id i nick - nigdy e-mail, imię ani nazwisko.
create or replace function public.search_profiles(q text)
returns table (id uuid, display_name text)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
    term text := trim(coalesce(q, ''));
begin
    if auth.uid() is null then
        raise exception 'not authenticated' using errcode = '28000';
    end if;
    if char_length(term) < 2 then
        return;
    end if;
    -- escapowanie znaków specjalnych LIKE
    term := replace(replace(replace(term, '\', '\\'), '%', '\%'), '_', '\_');
    return query
        select p.id, p.display_name
          from public.profiles p
         where p.display_name ilike '%' || term || '%'
         order by (lower(p.display_name) = lower(trim(q))) desc,
                  (lower(p.display_name) like lower(trim(q)) || '%') desc,
                  lower(p.display_name)
         limit 20;
end;
$$;

-- Publiczny (tylko do odczytu) widok list wybranego użytkownika.
-- Pole "bought" celowo NIE jest zwracane, żeby nie psuć niespodzianki właścicielowi listy.
create or replace function public.get_public_profile(uid uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
    result jsonb;
begin
    if auth.uid() is null then
        raise exception 'not authenticated' using errcode = '28000';
    end if;
    select jsonb_build_object(
        'id', p.id,
        'display_name', p.display_name,
        'lists', coalesce((
            select jsonb_agg(jsonb_build_object(
                'id', w.id,
                'name', w.name,
                'items', coalesce((
                    select jsonb_agg(jsonb_build_object(
                        'id', i.id, 'title', i.title, 'url', i.url,
                        'img', i.image_url, 'price', i.price) order by i.id desc)
                      from public.items i where i.wishlist_id = w.id), '[]'::jsonb)
            ) order by w.id)
              from public.wishlists w where w.user_id = p.id), '[]'::jsonb)
    ) into result
    from public.profiles p
    where p.id = uid;
    return result;
end;
$$;

revoke all on function public.nick_available(text)      from public, anon, authenticated;
revoke all on function public.search_profiles(text)     from public, anon, authenticated;
revoke all on function public.get_public_profile(uuid)  from public, anon, authenticated;
grant execute on function public.nick_available(text)     to anon, authenticated;
grant execute on function public.search_profiles(text)    to authenticated;
grant execute on function public.get_public_profile(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Po rejestracji: automatycznie utwórz profil i pierwszą listę "Główna"
-- ---------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
    nick text := left(coalesce(nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''), split_part(new.email, '@', 1)), 40);
begin
    -- gdyby nick został w międzyczasie zajęty, dopisujemy krótki losowy ogonek zamiast przerywać rejestrację
    if exists (select 1 from public.profiles where lower(display_name) = lower(nick)) then
        nick := left(nick, 34) || '_' || substr(md5(random()::text), 1, 5);
    end if;
    insert into public.profiles (id, display_name, first_name, last_name)
    values (
        new.id,
        nick,
        left(coalesce(new.raw_user_meta_data ->> 'first_name', ''), 50),
        left(coalesce(new.raw_user_meta_data ->> 'last_name', ''), 60)
    );
    insert into public.wishlists (user_id, name) values (new.id, 'Główna');
    return new;
end;
$$;

revoke all on function public.handle_new_user() from public, anon, authenticated;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
    after insert on auth.users
    for each row execute function public.handle_new_user();
