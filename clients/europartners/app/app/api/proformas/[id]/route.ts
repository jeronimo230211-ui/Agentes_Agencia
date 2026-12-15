import { NextRequest, NextResponse } from 'next/server'
import { createRouteHandlerClient } from '@supabase/auth-helpers-nextjs'
import { cookies } from 'next/headers'
import { randomUUID } from 'crypto'

type Params = { params: { id: string } }

// Registro Maestro Vivo (migración 021_tabla_pagos.sql) — 4 columnas de
// `proformas` que existen en la base desde esa migración pero nunca tuvieron
// UI. A diferencia del resto de la proforma (líneas, incoterm, etc., editables
// solo en 'borrador'/'rechazada'), estos datos financieros normalmente se
// cargan DESPUÉS de que la proforma ya fue facturada/enviada al cliente —
// típico ejemplo: total_china_usd llega cuando factura el proveedor chino,
// que casi siempre es posterior a que el cliente ya aprobó su proforma. Por
// eso se manejan aparte más abajo, sin la restricción de estado.
const CAMPOS_FINANCIEROS_ADICIONALES = [
  'total_china_usd', 'acuerdo_pago',
  'perdida_usd', 'motivo_perdida',
  'nota_credito_usd', 'motivo_nota_credito',
]

export async function GET(_req: NextRequest, { params }: Params) {
  const supabase = createRouteHandlerClient({ cookies })
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) return NextResponse.json({ error: 'No autenticado' }, { status: 401 })

  const { data, error } = await supabase
    .from('proformas')
    .select(`
      *,
      cliente:clientes(*),
      parametros_precio:parametros_precio(*),
      creador:usuarios!creada_por(id, nombre),
      aprobador:usuarios!aprobada_por(id, nombre),
      lineas:proforma_lineas(
        *,
        producto:productos(id, codigo, descripcion, precio_fob_usd, precio_mayorista, precio_detallista),
        variante:producto_variantes(id, variante),
        componente:producto_componentes(id, componente)
      ),
      eventos:proforma_eventos(*, usuario:usuarios(nombre))
    `)
    .eq('id', params.id)
    .order('orden', { referencedTable: 'proforma_lineas', ascending: true })
    .single()

  if (error) return NextResponse.json({ error: error.message }, { status: 404 })
  return NextResponse.json({ data })
}

export async function PUT(req: NextRequest, { params }: Params) {
  const supabase = createRouteHandlerClient({ cookies })
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) return NextResponse.json({ error: 'No autenticado' }, { status: 401 })

  const { data: usuario } = await supabase.from('usuarios').select('rol').eq('id', session.user.id).single()
  if (!usuario || !['operaciones', 'admin'].includes(usuario.rol)) {
    return NextResponse.json({ error: 'No autorizado para editar proformas' }, { status: 403 })
  }

  const body = await req.json()

  const { lineas, actualizado_en_cliente, motivo_correccion, ...bodyData } = body

  // Los campos financieros adicionales (ver CAMPOS_FINANCIEROS_ADICIONALES)
  // se separan del resto antes del chequeo de estado — se pueden cargar en
  // cualquier estado de la proforma, el resto sigue restringido a
  // borrador/rechazada.
  const proformaData: Record<string, unknown> = {}
  const financierosData: Record<string, unknown> = {}
  for (const [campo, valor] of Object.entries(bodyData)) {
    if (CAMPOS_FINANCIEROS_ADICIONALES.includes(campo)) financierosData[campo] = valor
    else proformaData[campo] = valor
  }

  const hayEdicionEstandar = Object.keys(proformaData).length > 0 || lineas !== undefined

  const { data: current } = await supabase
    .from('proformas')
    .select('estado, cliente_id, updated_at')
    .eq('id', params.id)
    .single()

  if (!current) return NextResponse.json({ error: 'Proforma no encontrada' }, { status: 404 })

  // Corrección de datos: única forma de editar una proforma ya
  // 'enviada' -- caso real que lo motivó: proformas migradas de Excel con
  // datos incompletos (ej. 3-0051) que nunca pasaron por el flujo normal y
  // hoy no se pueden arreglar porque 'enviada' no está en ESTADOS_EDITABLES.
  // Antes era exclusiva de admin; desde 2026-11-23 también la puede usar
  // 'operaciones' (Deisy) -- mismos roles que ya pueden editar en general
  // (ver ROLES_EDICION en lib/useRol.ts). Sigue exigiendo motivo obligatorio,
  // mismo patrón que anular/cambiar-cliente. No aplica a ningún otro estado
  // bloqueado (en_revision/facturada/anulada/descartada) porque exige
  // current.estado === 'enviada' explícitamente.
  const motivoCorreccionTrim = typeof motivo_correccion === 'string' ? motivo_correccion.trim() : ''
  const esCorreccionDatos = ['operaciones', 'admin'].includes(usuario.rol) && motivoCorreccionTrim.length > 0 && current.estado === 'enviada'

  // Control de concurrencia optimista: si el formulario mandó la fecha de
  // actualización que tenía cargada y ya no coincide con la actual, alguien
  // más (u otra pestaña/sesión propia desactualizada) guardó cambios después
  // de que este formulario cargó — guardar igual pisaría ese cambio en
  // silencio. Pasó en producción el 2026-10-06 con la proforma 3-0253: una
  // edición con líneas reales quedó sobrescrita por un guardado posterior
  // con datos viejos, sin ningún error. actualizado_en_cliente es opcional
  // (compatibilidad con llamadores que todavía no lo mandan, ej. guardarFinancieros).
  if (hayEdicionEstandar && actualizado_en_cliente && current.updated_at &&
      new Date(actualizado_en_cliente).getTime() !== new Date(current.updated_at).getTime()) {
    return NextResponse.json({
      error: 'Esta proforma fue modificada en otra sesión después de que la cargaste. Recargá la página para ver los cambios más recientes antes de guardar — si guardás ahora, perderías esa edición.',
    }, { status: 409 })
  }

  // Editable en borrador/rechazada/cambios_solicitados (flujo normal antes de
  // aprobar) y también en aprobada (permite corregir datos ya aprobados sin
  // reiniciar el flujo — ver mismo permiso en cotizador/[id]/page.tsx). No
  // editable en en_revision/facturada/anulada/descartada.
  const ESTADOS_EDITABLES = ['borrador', 'rechazada', 'cambios_solicitados', 'aprobada']
  if (hayEdicionEstandar && !ESTADOS_EDITABLES.includes(current.estado) && !esCorreccionDatos) {
    return NextResponse.json({ error: `No se puede editar una proforma en estado '${current.estado}'` }, { status: 400 })
  }

  // Salvaguarda: un guardado que mande lineas:[] sobre una proforma que YA
  // tenía líneas casi nunca es intencional (ej. un payload desactualizado de
  // una pestaña vieja, o cualquier otro bug del lado del cliente) — pasó en
  // producción el 2026-10-05 con la proforma 3-0253 (aprobada, 5 líneas,
  // quedó en 0). Si de verdad se quiere vaciar una proforma a propósito, hay
  // que mandar confirmar_vaciar:true explícito. No se valida antes de este
  // punto porque necesita el conteo real de líneas existentes.
  if (lineas !== undefined && lineas.length === 0 && !body.confirmar_vaciar) {
    const { count: lineasExistentes } = await supabase
      .from('proforma_lineas')
      .select('id', { count: 'exact', head: true })
      .eq('proforma_id', params.id)
    if ((lineasExistentes || 0) > 0) {
      return NextResponse.json({
        error: `Esta proforma ya tiene ${lineasExistentes} línea(s) guardada(s) — este guardado las dejaría en 0. Si es intencional, confirmalo explícitamente.`,
      }, { status: 409 })
    }
  }

  // Actualizar proforma (campos estándar + financieros en un solo update)
  const { data, error } = await supabase
    .from('proformas')
    .update({ ...proformaData, ...financierosData, updated_at: new Date().toISOString() })
    .eq('id', params.id)
    .select()
    .single()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  // Actualizar líneas si se enviaron
  if (lineas !== undefined) {
    const { error: errorDelete } = await supabase.from('proforma_lineas').delete().eq('proforma_id', params.id)
    if (errorDelete) {
      console.error('[PUT /api/proformas/:id] delete proforma_lineas falló', { proforma_id: params.id, error: errorDelete })
      return NextResponse.json({ error: `No se pudieron borrar las líneas anteriores: ${errorDelete.message}` }, { status: 500 })
    }

    if (lineas.length > 0) {
      // id EXPLÍCITO en todas las filas, nunca solo en algunas. Causa real
      // encontrada el 2026-10-07: cuando el array mezcla líneas que ya
      // existían (vienen con id real desde el navegador) con líneas nuevas
      // (sin id, pensado para que Postgres aplique el default
      // gen_random_uuid()), PostgREST arma el insert en bloque con la unión
      // de columnas de TODAS las filas — a la fila que no traía "id" le
      // manda NULL explícito en vez de dejar que corra el default, y como
      // id es NOT NULL, el insert completo de las 6 líneas se rechaza
      // ("null value in column id violates not-null constraint"). Como el
      // delete de arriba ya se había hecho, el resultado era perder TODAS
      // las líneas, no solo la nueva — exactamente lo que le pasó a la
      // proforma 3-0253 con Deisy.
      const lineasConId = lineas.map((l: Record<string, unknown>, i: number) => ({
        ...l,
        id: l.id || randomUUID(),
        proforma_id: params.id,
        orden: i,
      }))
      // Antes este error se ignoraba por completo: si Postgres rechazaba el
      // insert (constraint, tipo de dato, lo que sea), el endpoint igual
      // respondía 200 "éxito" y la proforma quedaba con 0 líneas sin que
      // nadie se enterara — pasó en producción el 2026-10-05 y de nuevo el
      // 2026-10-06 con la proforma 3-0253. Ahora se revisa y se corta el
      // guardado completo (nada de proforma a medio guardar con líneas
      // fantasma) si el insert falla.
      const { error: errorInsert } = await supabase.from('proforma_lineas').insert(lineasConId)
      if (errorInsert) {
        console.error('[PUT /api/proformas/:id] insert proforma_lineas falló', {
          proforma_id: params.id,
          cantidad_lineas: lineas.length,
          primera_linea: lineasConId[0],
          error: errorInsert,
        })
        return NextResponse.json({ error: `No se pudieron guardar las líneas: ${errorInsert.message}` }, { status: 500 })
      }
    }

    // Recalcular totales
    await recalcularTotales(supabase, params.id)
  }

  // Auditoría de la corrección (mismo patrón que cambiar-cliente/route.ts:
  // estado_desde = estado_hacia = estado actual, porque esta capacidad no
  // cambia el estado de la proforma, solo corrige sus datos).
  if (esCorreccionDatos && hayEdicionEstandar) {
    await supabase.from('proforma_eventos').insert({
      proforma_id: params.id,
      usuario_id: session.user.id,
      estado_desde: current.estado,
      estado_hacia: current.estado,
      comentario: `Corrección de datos: ${motivoCorreccionTrim}`,
    })
  }

  return NextResponse.json({ data })
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  const supabase = createRouteHandlerClient({ cookies })
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) return NextResponse.json({ error: 'No autenticado' }, { status: 401 })

  const { data: usuario } = await supabase.from('usuarios').select('rol').eq('id', session.user.id).single()
  if (!usuario || !['operaciones', 'admin'].includes(usuario.rol)) {
    return NextResponse.json({ error: 'No autorizado para eliminar proformas' }, { status: 403 })
  }

  const { data: current } = await supabase
    .from('proformas')
    .select('estado')
    .eq('id', params.id)
    .single()

  if (current?.estado !== 'borrador') {
    return NextResponse.json({ error: 'Solo se pueden eliminar borradores' }, { status: 400 })
  }

  // Soft-delete: el número ya fue consumido de la secuencia al crear el
  // borrador y no hay forma de devolverlo, así que en vez de borrar la fila
  // (lo que además se llevaba en cascada el historial en proforma_eventos y
  // dejaba el número desaparecido sin rastro — ver migración 020) marcamos
  // el estado como 'descartada' y dejamos el evento registrado.
  const { error } = await supabase
    .from('proformas')
    .update({ estado: 'descartada', updated_at: new Date().toISOString() })
    .eq('id', params.id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  await supabase.from('proforma_eventos').insert({
    proforma_id: params.id,
    usuario_id: session.user.id,
    estado_desde: 'borrador',
    estado_hacia: 'descartada',
  })

  return NextResponse.json({ ok: true })
}

async function recalcularTotales(supabase: ReturnType<typeof createRouteHandlerClient>, proformaId: string) {
  const { data: lineas } = await supabase
    .from('proforma_lineas')
    .select('subtotal_cliente_usd')
    .eq('proforma_id', proformaId)

  const { data: proforma } = await supabase
    .from('proformas')
    .select('parametros_precio_id, incoterm, total_flete_usd')
    .eq('id', proformaId)
    .single()

  const totalFob = (lineas || []).reduce((sum: number, l: { subtotal_cliente_usd?: number }) => sum + (l.subtotal_cliente_usd || 0), 0)

  // El flete de una proforma CFR/CIF puede ser el real de ese embarque (ej.
  // 3-0155 con 4875, 3-0156 con 4575), distinto del estándar de
  // parametros_precio (3200). Antes se sobrescribía siempre con el estándar y
  // cada guardado (p. ej. una "Corrección de datos") revertía el flete
  // corregido (2026-12-12). Ahora se respeta el flete ya guardado y solo se
  // cae al estándar cuando la proforma aún no tiene uno (null/0: proforma
  // nueva, o recién pasada de FOB a CFR/CIF, donde este mismo método había
  // dejado 0). FOB siempre es 0.
  let totalFlete = 0
  if ((proforma?.incoterm || '').trim().toUpperCase() !== 'FOB') {
    const fleteGuardado = Number(proforma?.total_flete_usd)
    if (Number.isFinite(fleteGuardado) && fleteGuardado > 0) {
      totalFlete = fleteGuardado
    } else if (proforma?.parametros_precio_id) {
      const { data: params } = await supabase
        .from('parametros_precio')
        .select('flete_usd')
        .eq('id', proforma.parametros_precio_id)
        .single()
      totalFlete = params?.flete_usd || 0
    }
  }

  await supabase
    .from('proformas')
    .update({
      total_fob_usd: totalFob,
      total_flete_usd: totalFlete,
      total_cif_usd: totalFob + totalFlete,
    })
    .eq('id', proformaId)
}
