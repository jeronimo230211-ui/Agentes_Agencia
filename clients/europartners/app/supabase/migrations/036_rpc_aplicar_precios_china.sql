-- ══════════════════════════════════════════════════════════════
-- MIGRACIÓN 036 — RPC transaccional para aplicar en bloque la
-- actualización de precios de costo China (pantalla /catalogo/precios-china)
-- Incremental, no destructiva — ver nota en migración 001.
--
-- ── Contexto / por qué ─────────────────────────────────────────
-- La pantalla /catalogo/precios-china (importador masivo de precios de
-- fábrica, Parte 2 del pipeline de actualización de costo China pedido
-- por Jerónimo 2026-12-03) permite a Deisy/Marta subir un xlsx con hasta
-- cientos de filas y aplicar todas de un golpe. Regla de datos de la
-- agencia (ver CLAUDE.md, "REGLAS DE DATOS", punto 3): un batch de varias
-- escrituras hecho como una secuencia de UPDATEs sueltos desde la API
-- (uno por fila, como hace el script manual
-- scripts/migrate-excel/fix-precio-fob-pricelist-2026-11-26.js) puede
-- quedar a medias si una fila falla a mitad de camino -- algunos precios
-- quedarían actualizados y otros no, sin que el usuario pueda saber cuáles
-- sin ir a mirar la base a mano. Para un cambio masivo de precios de
-- costo (que afecta directamente el margen de cada proforma que se cotice
-- después), "a medias" es peor que "todo o nada".
--
-- ── Qué hace ──────────────────────────────────────────────────────
-- Una sola función RPC, `aplicar_precios_china(p_cambios jsonb, p_actor_id
-- uuid, p_fecha date)`, que recorre el array de cambios y actualiza
-- `productos.precio_fob_usd` + `precio_fob_fecha` + `actualizado_por` fila
-- por fila, TODO dentro de la misma llamada a función = la misma
-- transacción de Postgres (mismo principio que
-- `snapshot_lineas_proforma_enviada`, migración 033). Si cualquier fila
-- del array no corresponde a un producto real (id inexistente, borrado
-- entre que se armó el preview y que se confirmó aplicar) o trae un precio
-- inválido, la función lanza `raise exception` y Postgres revierte TODO lo
-- que esa llamada ya había alcanzado a escribir -- nunca queda un batch a
-- medias. El endpoint que la llama (app/api/catalogo/precios-china/aplicar/
-- route.ts) puede entonces mostrarle al usuario con certeza "no se aplicó
-- nada" en caso de error, en vez de tener que adivinar cuántas filas sí
-- alcanzaron a escribirse.
--
-- ── Por qué el "quién" (actualizado_por) va en el UPDATE ──────────
-- El trigger de auditoría de la migración 030 (`registrar_auditoria_evento`)
-- ya está puesto en `productos` -- no se crea ninguna tabla de auditoría
-- nueva en esta migración. Pasarle `actualizado_por` a cada UPDATE es lo
-- único necesario para que el "quién" del evento de auditoría quede
-- completo (si no, el trigger igual registra el evento pero con
-- usuario_id null, mismo comportamiento documentado en la migración 030).
--
-- ── Por qué NO revalida contra el catálogo en vivo otra vez ───────
-- La revalidación contra el precio actual en vivo (para que el preview que
-- ve Deisy/Marta no esté basado en un precio desactualizado) ya ocurre en
-- POST /api/catalogo/precios-china/validar, justo antes de mostrar el
-- preview. Esta función solo escribe lo que el usuario ya confirmó ver y
-- aplicar -- no hay una regla de negocio que pida bloquear el apply si el
-- precio cambió otra vez en el rato que el usuario estuvo mirando el
-- preview (ventana corta, uso esporádico por 2-3 personas). Si Jero pide
-- esa capa de concurrencia optimista más adelante, se puede agregar
-- comparando `precio_fob_fecha`/`updated_at` dentro de esta misma función.
--
-- ── Seguridad ───────────────────────────────────────────────────
-- Mismo patrón que la migración 033: PostgREST expone automáticamente
-- toda función de `public` como endpoint RPC y Postgres otorga EXECUTE a
-- PUBLIC por default. Sin restringirlo, cualquiera con la anon key podría
-- reescribir precios de costo de cualquier producto sin pasar por ningún
-- control de rol de la app. Se revoca EXECUTE de `public` y se otorga solo
-- a `service_role` -- el endpoint ya valida el rol (admin/analista/
-- operaciones) ANTES de llamar esta función, usando el cliente admin
-- (service_role), igual que el resto de escrituras de `productos`.
--
-- ── Cómo verificar (Jerónimo, en el SQL Editor de Supabase) ───────
-- 1. Abre el SQL Editor del proyecto Europartners.
-- 2. Pega este archivo completo (036_rpc_aplicar_precios_china.sql) → Run.
-- 3. Confirma que quedó restringida (solo lectura, no cambia nada):
--
--    select grantee, privilege_type
--    from information_schema.routine_privileges
--    where routine_name = 'aplicar_precios_china';
--    -- esperado: SOLO service_role con EXECUTE.
--
-- 4. Prueba en aislamiento con un producto real cualquiera (anota su id y
--    precio_fob_usd actual para poder revertir el valor de prueba):
--
--    select id, codigo, precio_fob_usd from productos limit 1;
--
--    select aplicar_precios_china(
--      jsonb_build_array(jsonb_build_object('producto_id', '<id de arriba>', 'precio_nuevo', 999.99)),
--      (select id from usuarios limit 1),
--      current_date
--    );
--    -- esperado: devuelve 1 (una fila aplicada)
--
--    select codigo, precio_fob_usd, precio_fob_fecha, actualizado_por
--    from productos where id = '<id de arriba>';
--    -- esperado: precio_fob_usd = 999.99, precio_fob_fecha = hoy,
--    -- actualizado_por = el usuario usado arriba
--
--    -- revertir el valor de prueba:
--    update productos set precio_fob_usd = <precio_fob_usd original> where id = '<id de arriba>';
--
-- 5. Prueba que un id inexistente aborta TODO el batch (ningún cambio
--    debe aplicarse, ni siquiera el del primer elemento válido):
--
--    select id, codigo, precio_fob_usd from productos limit 1; -- anota id y precio
--
--    select aplicar_precios_china(
--      jsonb_build_array(
--        jsonb_build_object('producto_id', '<id real de arriba>', 'precio_nuevo', 1.23),
--        jsonb_build_object('producto_id', '00000000-0000-0000-0000-000000000000', 'precio_nuevo', 4.56)
--      ),
--      (select id from usuarios limit 1),
--      current_date
--    );
--    -- esperado: ERROR "no se encontró el producto 00000000-..."
--
--    select precio_fob_usd from productos where id = '<id real de arriba>';
--    -- esperado: SIGUE con su precio original (no quedó en 1.23) -- confirma
--    -- que el rollback fue completo, no parcial.
-- ══════════════════════════════════════════════════════════════

create or replace function public.aplicar_precios_china(
  p_cambios  jsonb,  -- array de {"producto_id": uuid, "precio_nuevo": numeric}
  p_actor_id uuid,
  p_fecha    date
)
returns integer
language plpgsql
set search_path = public
as $$
declare
  v_item      jsonb;
  v_id        uuid;
  v_precio    numeric;
  v_afectadas int;
  v_total     int := 0;
begin
  if p_cambios is null or jsonb_typeof(p_cambios) <> 'array' or jsonb_array_length(p_cambios) = 0 then
    return 0;
  end if;

  for v_item in select * from jsonb_array_elements(p_cambios)
  loop
    v_id     := (v_item ->> 'producto_id')::uuid;
    v_precio := (v_item ->> 'precio_nuevo')::numeric;

    if v_id is null or v_precio is null or v_precio <= 0 then
      raise exception
        'aplicar_precios_china: cambio inválido en el batch (producto_id=%, precio_nuevo=%)',
        v_id, v_precio;
    end if;

    update productos
    set precio_fob_usd  = v_precio,
        precio_fob_fecha = p_fecha,
        actualizado_por  = p_actor_id
    where id = v_id;

    get diagnostics v_afectadas = row_count;
    if v_afectadas <> 1 then
      raise exception
        'aplicar_precios_china: no se encontró el producto % -- el batch completo se revierte',
        v_id;
    end if;

    v_total := v_total + 1;
  end loop;

  return v_total;
end;
$$;

revoke execute on function public.aplicar_precios_china(jsonb, uuid, date) from public;
grant execute on function public.aplicar_precios_china(jsonb, uuid, date) to service_role;
