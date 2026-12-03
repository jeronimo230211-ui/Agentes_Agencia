-- ══════════════════════════════════════════════════════════════
-- MIGRACIÓN 035 — Baseline de revisión de proformas atrasadas
-- (enviada/aprobada de 2024-2026 nunca cerradas) + vista de avance
-- Incremental, no destructiva — ver nota en migración 001.
--
-- ── Contexto / por qué (encargo de Jero, 2026-12-02) ──────────────
-- Hay proformas que en el sistema siguen en estado `enviada` o
-- `aprobada` pero en la realidad ya se facturaron y despacharon --
-- nunca se actualizó su estado en la app. Marta y Deisy las van a
-- revisar manualmente contra sus propios registros y, cuando
-- confirmen que una ya se facturó de verdad (o que no aplica y hay
-- que anularla), la corrigen DENTRO del aplicativo, con el flujo
-- normal que ya existe (facturador, anular, etc.) -- NO hay ningún
-- formulario nuevo de anotación manual en esta migración ni en la
-- pantalla que la consume.
--
-- Jero pidió explícitamente ver el avance reflejado EN VIVO desde el
-- estado real de `proformas`, sin un tablero aparte que alguien tenga
-- que llenar a mano. Esta tabla es solo el "punto de partida" fijo
-- (snapshot de qué proformas eran candidatas y en qué estado estaban
-- el día que se detectaron) contra el cual se mide ese avance real.
--
-- Meta de negocio: las 91 resueltas (o descartadas con justificación,
-- vía anulación) para el 30 de diciembre de 2026.
--
-- ── Cómo se armó la lista (verificación de solo lectura) ──────────
-- Candidatas = proformas con estado IN ('enviada','aprobada') Y año
-- de `fecha` IN (2024,2025,2026). Confirmado el 2026-12-02 con
-- scripts/migrate-excel/_analisis-proformas-atrasadas-readonly.mjs
-- (solo lectura, sin escribir nada): 91 candidatas exactas al momento
-- de escribir esta migración (1 de 2024, 32 de 2025, 58 de 2026 entre
-- enviada+aprobada). Jero corre el PASO 1 de abajo, que vuelve a
-- calcular esa misma condición EN EL MOMENTO EN QUE LA CORRE -- si
-- alguien ya corrigió alguna proforma entre el 2026-12-02 y el día
-- real en que esto se ejecuta en Supabase, el seed toma la lista
-- vigente en ESE momento, no la de hace unos días. Es exactamente el
-- comportamiento deseado: el baseline es "lo que estaba atascado el
-- día que arrancamos a medir", sea cual sea ese día real de corrida.
--
-- ── Qué hace esta migración ───────────────────────────────────────
-- 1. Tabla `revision_proformas_atrasadas_2026`: UNA fila por proforma
--    candidata, con el estado que tenía ('enviada' o 'aprobada') y el
--    momento en que se detectó (`detectada_en`). Se llena UNA SOLA
--    VEZ con el INSERT del PASO 2 de abajo -- no se vuelve a tocar
--    después de eso (ni un UPDATE, ni un nuevo INSERT normal: la app
--    nunca escribe en esta tabla, ver RLS abajo). Si alguna vez se
--    necesita agregar una proforma atrasada nueva que apareció
--    DESPUÉS de este baseline, eso es una decisión explícita de Jero
--    y un INSERT manual aparte -- no está automatizado a propósito,
--    para que la foto de "el día que arrancamos" no se mueva sola.
-- 2. Vista `revision_proformas_atrasadas_2026_v`: cruza ese baseline
--    con el estado ACTUAL real de `proformas` para calcular, por
--    cada una, si sigue pendiente (todavía enviada/aprobada) o ya se
--    resolvió (pasó a facturada o a anulada). Es la única fuente que
--    consume la pantalla /revision-atrasadas -- de solo lectura.
--
-- ── Por qué NO hay constraint único sobre proforma_id ─────────────
-- Si se vuelve a correr el INSERT del PASO 2 por error (doble click
-- en el SQL Editor), se duplicarían filas del baseline y se
-- distorsionaría el conteo "de 91". Por eso el INSERT ya trae un
-- `where not exists (...)` (ver PASO 2) en vez de depender solo de un
-- constraint -- pero además se agrega un unique index sobre
-- proforma_id como cinturón de seguridad real a nivel de base de
-- datos (no solo a nivel de la lógica del INSERT), consistente con la
-- regla de la agencia de no confiar solo en que el código de arriba
-- se porte bien.
--
-- ── Seguridad / RLS ────────────────────────────────────────────────
-- Mismo patrón estándar de este repo (ver migración 001 y 033):
-- "read_auth" (authenticated, solo lectura) + "service_all"
-- (service_role, todo). A propósito NO se agrega ninguna policy de
-- escritura para `authenticated`: esta tabla es un baseline fijo que
-- solo se llena una vez desde el SQL Editor (service_role / el propio
-- Jero), nunca desde el navegador con sesión de usuario -- eso es
-- justamente lo que el pedido de Jero prohíbe (nada de anotación
-- manual desde la app).
--
-- La vista se crea con `security_invoker = true` (mismo criterio que
-- las migraciones 023, 029 y 033): hereda el RLS de
-- `revision_proformas_atrasadas_2026`, `proformas` y `clientes` --
-- anon sigue sin ver nada, y un usuario autenticado ve exactamente lo
-- que ya podía ver de esas tablas.
--
-- ── Acceso en la app (para referencia del agency-developer) ───────
-- La pantalla /revision-atrasadas y su API (GET
-- /api/revision-atrasadas) se abren a admin + analista + operaciones
-- -- mismo criterio ya usado para el tile "Excepciones de
-- facturación" (ver cabecera de app/api/dashboard/excepciones-
-- facturacion/route.ts): Deisy (operaciones) es quien hace buena
-- parte de esta revisión junto con Marta, así que necesita verla.
--
-- ── Impacto en la app ──────────────────────────────────────────────
-- Aditivo puro: tabla y vista nuevas, no se toca ninguna tabla ni
-- comportamiento existente. Nada que romper en pantallas actuales.
--
-- ══════════════════════════════════════════════════════════════
-- PASO 1 (Jerónimo, en el SQL Editor de Supabase) — antes de correr
-- el resto de esta migración, confirma cuántas candidatas hay HOY
-- (puede diferir un poco de las 91 de la cabecera si algo cambió
-- entre el 2026-12-02 y el día real en que corres esto):
--
--   select count(*) from proformas
--   where estado in ('enviada', 'aprobada')
--     and extract(year from fecha) in (2024, 2025, 2026);
--
-- ══════════════════════════════════════════════════════════════

-- ══════════════════════════════════════════════════════════════
-- 1. TABLA — baseline fijo (snapshot del día que se detectaron)
-- ══════════════════════════════════════════════════════════════
create table if not exists revision_proformas_atrasadas_2026 (
  id              uuid primary key default gen_random_uuid(),
  proforma_id     uuid references proformas(id) on delete cascade not null,
  estado_original text not null check (estado_original in ('enviada', 'aprobada')),
  detectada_en    timestamptz not null default now()
);

-- Cinturón de seguridad: nunca más de una fila de baseline por
-- proforma, aunque el INSERT del PASO 2 se corra por error dos veces.
create unique index if not exists idx_revision_atrasadas_2026_proforma_unico
  on revision_proformas_atrasadas_2026 (proforma_id);

alter table revision_proformas_atrasadas_2026 enable row level security;

drop policy if exists "read_auth" on revision_proformas_atrasadas_2026;
create policy "read_auth" on revision_proformas_atrasadas_2026
  for select using (auth.role() = 'authenticated');

drop policy if exists "service_all" on revision_proformas_atrasadas_2026;
create policy "service_all" on revision_proformas_atrasadas_2026
  for all using (auth.role() = 'service_role');

-- ══════════════════════════════════════════════════════════════
-- PASO 2 (Jerónimo) — seed, UNA SOLA VEZ. El `where not exists`
-- lo hace seguro de re-correr por accidente (no duplica si ya se
-- sembró antes), y el unique index de arriba lo garantiza aunque
-- este where fallara por algún motivo.
-- ══════════════════════════════════════════════════════════════
insert into revision_proformas_atrasadas_2026 (proforma_id, estado_original)
select p.id, p.estado
from proformas p
where p.estado in ('enviada', 'aprobada')
  and extract(year from p.fecha) in (2024, 2025, 2026)
  and not exists (
    select 1 from revision_proformas_atrasadas_2026 r
    where r.proforma_id = p.id
  );

-- ══════════════════════════════════════════════════════════════
-- 3. VISTA — baseline vs. estado actual real (avance en vivo)
-- ══════════════════════════════════════════════════════════════
-- `resuelta` = true si el estado actual ya no es enviada/aprobada --
-- en la práctica solo puede haber pasado a 'facturada' (se confirmó
-- que sí se vendió) o 'anulada' (se confirmó que no aplicaba). Si
-- algún día alguien mueve una proforma a otro estado intermedio raro
-- desde este flujo (no debería, pero no se asume), queda igual
-- marcada `resuelta=true` por no ser enviada/aprobada, y
-- `tipo_resolucion` sale null para que la pantalla lo pueda señalar
-- como un caso atípico en vez de asumir que fue facturada o anulada.
create or replace view revision_proformas_atrasadas_2026_v
with (security_invoker = true) as
select
  r.id,
  r.proforma_id,
  r.estado_original,
  r.detectada_en,
  p.numero,
  p.fecha,
  p.cliente_id,
  cl.nombre                                  as cliente_nombre,
  p.total_cif_usd,
  p.total_fob_usd,
  p.estado                                   as estado_actual,
  (p.estado not in ('enviada', 'aprobada'))   as resuelta,
  case
    when p.estado = 'facturada' then 'facturada'
    when p.estado = 'anulada'   then 'anulada'
    else null
  end                                         as tipo_resolucion
from revision_proformas_atrasadas_2026 r
join proformas p on p.id = r.proforma_id
left join clientes cl on cl.id = p.cliente_id;
-- ══════════════════════════════════════════════════════════════
