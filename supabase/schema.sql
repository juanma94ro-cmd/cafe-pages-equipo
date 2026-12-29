-- Cafè Pagès · App del equipo · Base de datos (Supabase)
-- Pegar entero en Supabase > SQL Editor > New query > Run. Se puede volver a ejecutar sin romper nada.

-- 1. Equipo: solo estos correos pueden usar la app
create table if not exists public.perfiles (
  email   text primary key check (email = lower(email)),
  nombre  text not null,
  puesto  text not null check (puesto in ('sala','barra','runner','cocina','encargado')),
  activo  boolean not null default true,
  creado  timestamptz not null default now()
);

-- 2. Locales y su ubicación (la guarda el encargado desde la app, estando dentro)
create table if not exists public.locales (
  id      text primary key,
  nombre  text not null,
  lat     double precision,
  lng     double precision,
  radio_m integer not null default 100
);
insert into public.locales (id, nombre) values ('cafe','Cafè Pagès'), ('casa','Casa Pagès')
on conflict (id) do nothing;

-- 3. Fichajes (registro de jornada: guardar 4 años)
create table if not exists public.fichajes (
  id          bigint generated always as identity primary key,
  email       text not null references public.perfiles(email),
  local       text not null references public.locales(id),
  tipo        text not null check (tipo in ('entrada','salida')),
  hora        timestamptz not null default now(),
  lat         double precision,
  lng         double precision,
  precision_m double precision,
  distancia_m double precision,
  manual      boolean not null default false,
  motivo      text,
  creado_por  text,
  creado      timestamptz not null default now()
);
create index if not exists fichajes_email_hora on public.fichajes (email, hora desc);
create index if not exists fichajes_hora on public.fichajes (hora);

-- Si se corrige la hora de un fichaje, la primera hora registrada se conserva aquí
alter table public.fichajes add column if not exists hora_original timestamptz;

-- Historial de cambios de hora: una fila por cada cambio, no se borra
create table if not exists public.fichajes_cambios (
  id           bigint generated always as identity primary key,
  fichaje_id   bigint not null references public.fichajes(id),
  hora_antes   timestamptz not null,
  hora_despues timestamptz not null,
  motivo       text not null,
  hecho_por    text not null,
  hecho        timestamptz not null default now()
);

-- 4. Marcas de los checklists (compartidas por todo el equipo del local)
create table if not exists public.marcas_checklist (
  id        bigint generated always as identity primary key,
  email     text not null references public.perfiles(email),
  local     text not null references public.locales(id),
  fecha     date not null,
  checklist text not null,
  item      integer not null,
  hora      timestamptz not null default now(),
  unique (local, fecha, checklist, item)
);

-- ---------- Quién es quién ----------
create or replace function public.mi_email() returns text
language sql stable as $$ select lower(coalesce(auth.jwt() ->> 'email', '')) $$;

create or replace function public.es_equipo() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from perfiles where email = mi_email() and activo)
$$;

create or replace function public.es_encargado() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from perfiles where email = mi_email() and activo and puesto = 'encargado')
$$;

-- ---------- Fichar: la hora la pone el servidor y se comprueba la distancia ----------
create or replace function public.fichar(p_local text, p_lat double precision, p_lng double precision, p_precision double precision)
returns table (tipo text, hora timestamptz, distancia_m double precision)
language plpgsql security definer set search_path = public as $$
declare
  v_email text := mi_email();
  v_loc   locales%rowtype;
  v_dist  double precision;
  v_ult   text;
  v_tipo  text;
begin
  if not es_equipo() then raise exception 'NO_EQUIPO'; end if;
  select * into v_loc from locales where id = p_local;
  if not found or v_loc.lat is null then raise exception 'SIN_UBICACION'; end if;
  if p_precision is null or p_precision > 150 then raise exception 'PRECISION'; end if;
  v_dist := 2 * 6371000 * asin(sqrt(
              power(sin(radians(p_lat - v_loc.lat) / 2), 2) +
              cos(radians(v_loc.lat)) * cos(radians(p_lat)) * power(sin(radians(p_lng - v_loc.lng) / 2), 2)));
  if v_dist > v_loc.radio_m then
    raise exception 'LEJOS: estás a % m', round(v_dist);
  end if;
  select f.tipo into v_ult from fichajes f where f.email = v_email order by f.hora desc limit 1;
  v_tipo := case when v_ult = 'entrada' then 'salida' else 'entrada' end;
  return query
    insert into fichajes (email, local, tipo, hora, lat, lng, precision_m, distancia_m)
    values (v_email, p_local, v_tipo, now(), p_lat, p_lng, p_precision, v_dist)
    returning fichajes.tipo, fichajes.hora, fichajes.distancia_m;
end $$;

-- Corrección manual (solo encargado; queda quién y por qué)
create or replace function public.corregir_fichaje(p_email text, p_local text, p_tipo text, p_hora timestamptz, p_motivo text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not es_encargado() then raise exception 'NO_ENCARGADO'; end if;
  if coalesce(length(trim(p_motivo)), 0) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  insert into fichajes (email, local, tipo, hora, manual, motivo, creado_por)
  values (lower(p_email), p_local, p_tipo, p_hora, true, p_motivo, mi_email());
end $$;

-- Cambiar la hora de un fichaje que ya existe (solo encargados; se guarda la hora original)
create or replace function public.editar_fichaje(p_id bigint, p_hora timestamptz, p_motivo text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_antes timestamptz;
begin
  if not es_encargado() then raise exception 'NO_ENCARGADO'; end if;
  if coalesce(length(trim(p_motivo)), 0) < 3 then raise exception 'FALTA_MOTIVO'; end if;
  if p_hora is null or p_hora > now() then raise exception 'HORA_FUTURA'; end if;
  select f.hora into v_antes from fichajes f where f.id = p_id for update;
  if not found then raise exception 'NO_EXISTE'; end if;
  insert into fichajes_cambios (fichaje_id, hora_antes, hora_despues, motivo, hecho_por)
  values (p_id, v_antes, p_hora, trim(p_motivo), mi_email());
  update fichajes set hora = p_hora, hora_original = coalesce(hora_original, v_antes),
    manual = true, motivo = trim(p_motivo), creado_por = mi_email()
  where id = p_id;
end $$;

-- Guardar la ubicación del local (solo encargado, estando dentro)
create or replace function public.guardar_ubicacion(p_local text, p_lat double precision, p_lng double precision)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not es_encargado() then raise exception 'NO_ENCARGADO'; end if;
  update locales set lat = p_lat, lng = p_lng where id = p_local;
end $$;

-- ---------- Seguridad: cada persona ve solo lo suyo; el encargado, todo ----------
alter table public.perfiles         enable row level security;
alter table public.locales          enable row level security;
alter table public.fichajes         enable row level security;
alter table public.marcas_checklist enable row level security;
alter table public.fichajes_cambios enable row level security;

drop policy if exists perfiles_leer on public.perfiles;
create policy perfiles_leer on public.perfiles for select using (email = mi_email() or es_encargado());
drop policy if exists perfiles_alta on public.perfiles;
create policy perfiles_alta on public.perfiles for insert with check (es_encargado());
drop policy if exists perfiles_cambiar on public.perfiles;
create policy perfiles_cambiar on public.perfiles for update using (es_encargado()) with check (es_encargado());

drop policy if exists locales_leer on public.locales;
create policy locales_leer on public.locales for select using (es_equipo());

-- Los fichajes solo se crean con fichar() o corregir_fichaje() y se cambian con editar_fichaje(): nadie los escribe ni borra a mano.
drop policy if exists fichajes_leer on public.fichajes;
create policy fichajes_leer on public.fichajes for select using (email = mi_email() or es_encargado());

drop policy if exists cambios_leer on public.fichajes_cambios;
create policy cambios_leer on public.fichajes_cambios for select using (es_encargado());

drop policy if exists marcas_leer on public.marcas_checklist;
create policy marcas_leer on public.marcas_checklist for select using (es_equipo());
drop policy if exists marcas_crear on public.marcas_checklist;
create policy marcas_crear on public.marcas_checklist for insert with check (es_equipo() and email = mi_email());

grant execute on function public.fichar(text, double precision, double precision, double precision) to authenticated;
grant execute on function public.corregir_fichaje(text, text, text, timestamptz, text) to authenticated;
grant execute on function public.editar_fichaje(bigint, timestamptz, text) to authenticated;
grant execute on function public.guardar_ubicacion(text, double precision, double precision) to authenticated;
revoke execute on function public.fichar(text, double precision, double precision, double precision) from anon;
revoke execute on function public.corregir_fichaje(text, text, text, timestamptz, text) from anon;
revoke execute on function public.editar_fichaje(bigint, timestamptz, text) from anon, public;
revoke execute on function public.guardar_ubicacion(text, double precision, double precision) from anon;

-- Permisos de acceso a las tablas (la seguridad fila a fila la ponen las políticas de arriba)
grant usage on schema public to anon, authenticated;
grant select, insert, update on public.perfiles to authenticated;
grant select on public.locales to authenticated;
grant select on public.fichajes to authenticated;
grant select on public.fichajes_cambios to authenticated;
grant select, insert on public.marcas_checklist to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on function public.mi_email() to authenticated;
grant execute on function public.es_equipo() to authenticated;
grant execute on function public.es_encargado() to authenticated;

-- ---------- Encargados ----------
-- Puede haber varios, todos con los mismos permisos. Cambia nombre y correo y ejecuta estas líneas una vez por encargado.
-- Después, cualquiera de ellos da de alta al resto desde la app (también a otro encargado).
-- insert into public.perfiles (email, nombre, puesto) values ('correo.del.encargado@ejemplo.com', 'Nombre', 'encargado')
-- on conflict (email) do update set puesto = 'encargado', activo = true;
