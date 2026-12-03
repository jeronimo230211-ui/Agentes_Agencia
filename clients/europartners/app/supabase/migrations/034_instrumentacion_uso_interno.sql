-- ══════════════════════════════════════════════════════════════
-- MIGRACIÓN 034 — Instrumentación de uso interno del equipo
-- Incremental, no destructiva — ver nota en migración 001.
--
-- ── Por qué ───────────────────────────────────────────────────────
-- Jero pidió medir si Marta/Deisy/operaciones/analista realmente usan
-- la app día a día. Antes de escribir nada se verificó CONTRA DATOS
-- REALES (script Node de solo lectura con SUPABASE_SERVICE_KEY, mismo
-- patrón ya usado para verificar la migración 029 — nunca se corrió
-- SQL de escritura) lo que un audit previo había encontrado:
--
--   A) `proformas.creada_por` NULL en el 100% de una muestra de 76
--      proformas 'enviada'. Confirmado con los 165 proformas reales:
--      120/165 (72.7%) tienen creada_por NULL — y las 120 son EXACTA-
--      MENTE las 120 que tienen importado_de_excel = true. Las 45
--      proformas creadas de verdad en la app (POST /api/proformas y
--      /api/solicitudes/[id]/convertir-proforma, ambas setean
--      `creada_por: session.user.id` desde el primer commit del repo)
--      tienen creada_por seteado en el 100% de los casos (0/45 null).
--      CONCLUSIÓN: no es un bug ni un campo sin implementar — es la
--      carga histórica masiva desde Excel (scripts/migrate-excel/
--      loaders/supabase-loader.js), que no tiene concepto de "usuario"
--      porque no es un dato que haya pasado por la app. No hay nada
--      que arreglar en el código; sí hay que EXCLUIR
--      `importado_de_excel = true` de cualquier KPI de actividad del
--      equipo (ver la vista más abajo), para no reportar "72% de
--      proformas sin dueño" cuando en realidad es "0% sin dueño en lo
--      que el equipo de verdad creó".
--
--   B) `proforma_eventos` solo cubre el 31.5% de las proformas
--      (52/165). Confirmado y 100% explicado con datos reales: de las
--      113 proformas sin ningún evento, TODAS son o (a) importadas de
--      Excel (98 — nunca pasaron por ningún endpoint de la app) o (b)
--      siguen en estado 'borrador' y nunca tuvieron una transición de
--      estado (39, con solape de 24 que son ambas cosas a la vez). Cero
--      casos sin explicación. Cada ruta que SÍ cambia el estado de una
--      proforma (aprobar, aprobar-directo, enviar-cliente, enviar-
--      multiples, enviar-revision, rechazar, anular, desanular,
--      marcar-facturada, cambiar-cliente, descartar borrador,
--      aprobacion-cliente/aprobacion-token por link público) inserta su
--      evento correctamente — se revisaron las 14 rutas una por una.
--      Lo único que NO se registra como "evento" es la creación misma
--      (nace en 'borrador' sin fila en proforma_eventos), pero ese dato
--      ("quién y cuándo") ya existe en `proformas.creada_por` +
--      `created_at` — no es información perdida, es una tabla que
--      modela transiciones, no altas. CONCLUSIÓN: no hay nada que
--      arreglar aquí tampoco.
--
--   C) 2 de 95 eventos en `proforma_eventos` tienen usuario_id null.
--      Revisados: son `aprobacion-cliente/route.ts` y
--      `aprobacion-token/route.ts`, los dos flujos públicos por enlace
--      (cliente aprobando su proforma, o aprobación vía link de email
--      sin sesión en la app) — correctos tal como están, no hay actor
--      interno que atribuir.
--
--   D) Login/frecuencia de acceso: `auth.admin.listUsers()` (API admin
--      de Supabase Auth, con service_role) SÍ devuelve `last_sign_in_at`
--      por usuario sin necesidad de replicar nada — se probó en vivo y
--      funciona. Pero solo da el ÚLTIMO login, no un historial — no
--      alcanza para responder "¿cuántos días a la semana entra cada
--      usuario?", que es parte de lo que Jero preguntó. Para eso se
--      necesita un evento por acceso, que es la tabla nueva de abajo.
--      No se valió de `auth.audit_log_entries` (donde Supabase sí
--      guarda logins internamente) porque no es una API soportada para
--      que la app la consulte y su retención no está garantizada.
--
-- ── Qué hace esta migración ─────────────────────────────────────
--   1. Tabla `accesos_usuario`: un evento por usuario POR DÍA (no por
--      request) — responde "qué días entró cada usuario" sin crecer
--      sin control. La deduplicación la hace un `unique(usuario_id, dia)`
--      en vez de lógica en la app: el endpoint/cliente simplemente
--      intenta insertar en cada sesión nueva y el conflicto en el
--      índice único se ignora (mismo patrón de idempotencia que ya usa
--      este repo para webhooks/notificaciones — ver reglas de la
--      agencia). `dia` se calcula en America/Bogota (fechas de negocio
--      de este repo siempre en esa zona), no en UTC.
--   2. Fase 2 de la auditoría genérica de la migración 030 (Jero ya
--      aprobó el alcance completo el 2026-11-06 — este es el primer
--      recorte de esa Fase 2, el de mayor valor para medir uso: tablas
--      operativas con alta frecuencia y cero atribución hoy):
--        - `despachos`: columna `actualizado_por` + trigger. Hoy esta
--          tabla no tiene NINGÚN rastro de quién crea/actualiza un
--          despacho (columnas verificadas en vivo: ni una sola de actor).
--        - `usuarios`: columna `actualizado_por` + trigger. Para saber
--          quién activó/desactivó a alguien o le cambió el rol — dato
--          de seguridad y de uso a la vez.
--      Quedan FUERA de esta migración (candidatas para una Fase 3 si
--      Jero la aprueba, mismo patrón, sin re-diseñar nada):
--      `pagos`, `historial_precios`, `precios_especiales_cliente`,
--      `payment_terms_opciones`, `parametros_precio`,
--      `categorias_producto`. Se dejan fuera ahora por relación
--      esfuerzo/valor para el objetivo de ESTA migración (uso interno
--      del equipo, no auditoría financiera completa — eso ya lo cubre
--      `pagos`/`historial_precios` desde el ángulo de negocio, no de
--      actividad) y porque `historial_precios` en particular duplicaría
--      ~1,100 filas existentes sin un actor real que capturar (se
--      pobla en cascada al crear una proforma, no por una acción propia
--      del usuario).
--   3. Vista `actividad_interna_v` (una fila por usuario): el tablero
--      base que responde directamente lo que Jero preguntó — último
--      acceso, días activos en 30 días, proformas creadas (excluyendo
--      las importadas, ver punto A), transiciones de proforma
--      gestionadas, y cambios en despachos. `security_invoker = true`
--      desde el día 1 (patrón obligatorio de este repo, ver 023).
--
-- ── Qué NO resuelve esta migración (fuera de alcance, no es un hueco) ──
-- - No reconstruye quién creó las 120 proformas importadas de Excel —
--   ese dato no existe y no es recuperable (no es un bug, es historia).
-- - No agrega un evento de "creación" a `proforma_eventos` — se evaluó
--   y no agrega información nueva (ya está en creada_por/created_at);
--   si más adelante se quiere un feed único de actividad por proforma
--   que mezcle "creación" con las demás transiciones en un solo orden
--   cronológico, es un cambio de UI/código (un insert más en los dos
--   endpoints de creación), no de esquema — queda para agency-developer
--   si Jero lo pide.
--
-- ── Impacto en la app ──────────────────────────────────────────────
-- Ninguno sobre lo que ya funciona. `accesos_usuario` es una tabla
-- nueva que nadie escribe todavía (ver pendiente abajo). Las columnas
-- `actualizado_por` son nullable y no cambian ningún INSERT/UPDATE
-- existente de despachos/usuarios. La vista es de solo lectura, nueva.
--
-- ── PENDIENTE para agency-developer (fuera de esta migración) ─────
-- 1. Después de un login exitoso, llamar una vez por sesión (no por
--    request) algo como:
--      supabase.from('accesos_usuario')
--        .upsert({ usuario_id: session.user.id }, { onConflict: 'usuario_id,dia', ignoreDuplicates: true })
--    (o un POST a un endpoint nuevo que haga lo mismo con admin client).
--    `dia` tiene default, no hace falta mandarlo.
-- 2. Agregar `actualizado_por: session.user.id` al payload de:
--    - app/api/despachos/route.ts (POST, línea ~72, el `.insert({...})`)
--    - app/api/despachos/[id]/route.ts (su PATCH/UPDATE)
--    - cualquier endpoint que haga PATCH sobre `usuarios` (cambio de rol
--      o de `activo`) — revisar si existe hoy; si no existe aún un
--      endpoint de administración de usuarios, queda listo para cuando
--      se construya.
--    Sin esto, los eventos igual se capturan (con usuario_id = null),
--    igual que en la migración 030.
--
-- ── Cómo verificar (Jerónimo, en el SQL Editor de Supabase) ───────
-- 1. Abre el SQL Editor del proyecto Europartners.
-- 2. Pega este archivo completo (034_instrumentacion_uso_interno.sql).
-- 3. Run.
-- 4. Verificación rápida:
--
--    -- A) la tabla nueva existe y acepta un insert de prueba:
--    insert into accesos_usuario (usuario_id)
--    values ((select id from usuarios limit 1))
--    on conflict (usuario_id, dia) do nothing
--    returning *;
--    -- esperado: 1 fila nueva (o 0 si ya habías probado esto hoy mismo,
--    -- gracias al unique(usuario_id, dia) — ese es el comportamiento
--    -- correcto, no un error).
--
--    -- B) un cambio en despachos/usuarios queda auditado:
--    update despachos set notas = coalesce(notas,'') || ' [test 034]'
--    where id = (select id from despachos order by created_at desc limit 1)
--    returning id;
--
--    select tabla_afectada, accion, usuario_id, created_at
--    from auditoria_eventos
--    where tabla_afectada = 'despachos'
--    order by created_at desc limit 1;
--    -- esperado: accion='update', created_at de ahora mismo (usuario_id
--    -- quedará null hasta que agency-developer haga el pendiente #2).
--
--    -- C) la vista responde:
--    select * from actividad_interna_v order by nombre;
--    -- esperado: una fila por usuario (hoy 4), sin error.
-- ══════════════════════════════════════════════════════════════

-- ── 1. Accesos por usuario (frecuencia real de uso) ───────────────
create table if not exists accesos_usuario (
  id          uuid primary key default gen_random_uuid(),
  usuario_id  uuid references usuarios(id) on delete cascade not null,
  dia         date not null default ((now() at time zone 'America/Bogota')::date),
  created_at  timestamptz not null default now(),
  unique (usuario_id, dia)
);

create index if not exists idx_accesos_usuario_usuario
  on accesos_usuario (usuario_id, dia desc);

alter table accesos_usuario enable row level security;

create policy "read_auth"   on accesos_usuario for select using (auth.role() = 'authenticated');
create policy "service_all" on accesos_usuario for all    using (auth.role() = 'service_role');
-- Permite que el propio usuario registre su acceso sin pasar por
-- service_role (mismo patrón que "notif_own" de notificaciones).
create policy "accesos_own" on accesos_usuario for insert
  with check (usuario_id = auth.uid());

-- ── 2. Fase 2 de auditoría (reusa la función de la migración 030) ──
alter table despachos add column if not exists actualizado_por uuid references usuarios(id);
alter table usuarios  add column if not exists actualizado_por uuid references usuarios(id);

drop trigger if exists trg_auditoria_despachos on despachos;
create trigger trg_auditoria_despachos
  after insert or update or delete on despachos
  for each row execute function registrar_auditoria_evento();

drop trigger if exists trg_auditoria_usuarios on usuarios;
create trigger trg_auditoria_usuarios
  after insert or update or delete on usuarios
  for each row execute function registrar_auditoria_evento();

-- ── 3. Vista de actividad interna por usuario ─────────────────────
create or replace view actividad_interna_v
with (security_invoker = true) as
select
  u.id      as usuario_id,
  u.nombre,
  u.rol,
  u.activo,
  (select max(a.dia) from accesos_usuario a where a.usuario_id = u.id)
    as ultimo_acceso,
  (select count(*) from accesos_usuario a
     where a.usuario_id = u.id
       and a.dia >= (now() at time zone 'America/Bogota')::date - interval '30 days')
    as dias_activos_30d,
  (select count(*) from proformas p
     where p.creada_por = u.id and coalesce(p.importado_de_excel, false) = false)
    as proformas_creadas_total,
  (select count(*) from proformas p
     where p.creada_por = u.id and coalesce(p.importado_de_excel, false) = false
       and p.created_at >= now() - interval '30 days')
    as proformas_creadas_30d,
  (select count(*) from proforma_eventos e where e.usuario_id = u.id)
    as transiciones_proforma_total,
  (select count(*) from proforma_eventos e
     where e.usuario_id = u.id and e.created_at >= now() - interval '30 days')
    as transiciones_proforma_30d,
  (select count(*) from auditoria_eventos a
     where a.usuario_id = u.id and a.tabla_afectada = 'despachos')
    as cambios_despachos_total
from usuarios u
order by u.nombre;

-- Nota: `accesos_usuario`, al vivir en schema `public`, queda cubierta
-- automáticamente por el cron de backup de la migración 027
-- (`listar_tablas_backup()` lista TODAS las tablas de `public` por
-- consulta dinámica a `pg_tables`, no por una lista fija) — no hace
-- falta tocar el cron.
