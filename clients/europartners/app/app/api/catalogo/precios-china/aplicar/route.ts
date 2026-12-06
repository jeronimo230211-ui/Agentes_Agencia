import { NextRequest, NextResponse } from 'next/server'
import { createRouteHandlerClient } from '@supabase/auth-helpers-nextjs'
import { cookies } from 'next/headers'
import { createAdminClient } from '@/lib/supabase-server'
import { fechaBogota } from '@/lib/fechas'
import { ROLES_PRECIOS_CHINA } from '@/lib/preciosChinaImport'

interface CambioEntrada { producto_id: string; precio_nuevo: number }

// POST /api/catalogo/precios-china/aplicar -- confirmación final (Pantalla
// B -> C) del importador masivo de precios de China. Recibe EXACTAMENTE la
// lista de cambios que el usuario ya vio en el preview (page.tsx la arma
// con lib/preciosChinaImport.ts#filasParaAplicar, que ya deduplica y decide
// si incluir las filas con advertencia) y los aplica en una sola
// transacción vía la función RPC `aplicar_precios_china` (migración 036,
// supabase/migrations/036_rpc_aplicar_precios_china.sql) -- todo o nada.
//
// Por qué no hay un "error parcial" que reportar: la función es
// transaccional de verdad (Postgres revierte TODO si cualquier fila falla),
// así que si esta llamada falla, la verdad es siempre "0 cambios
// aplicados" -- nunca un batch a medias. Por eso el error de esta ruta se
// maneja en la Pantalla B (se queda ahí con el mensaje, no transiciona a
// una Pantalla C de error), no acá.
export async function POST(req: NextRequest) {
  const supabase = createRouteHandlerClient({ cookies })
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) return NextResponse.json({ error: 'No autenticado' }, { status: 401 })

  const { data: usuario } = await supabase.from('usuarios').select('rol').eq('id', session.user.id).single()
  if (!usuario || !ROLES_PRECIOS_CHINA.includes(usuario.rol)) {
    return NextResponse.json({ error: 'Sin acceso' }, { status: 403 })
  }

  const body = await req.json().catch(() => null)
  const cambios = body?.cambios as CambioEntrada[] | undefined
  if (!Array.isArray(cambios) || cambios.length === 0) {
    return NextResponse.json({ error: 'No hay cambios para aplicar' }, { status: 400 })
  }

  // Validación mínima de forma -- la validación real de negocio (código
  // existe, precio numérico/positivo, duplicados) ya ocurrió en /validar.
  // Esto es solo para no mandarle basura a la función RPC.
  const cambiosValidos = cambios.every(c => typeof c?.producto_id === 'string' && typeof c?.precio_nuevo === 'number' && c.precio_nuevo > 0)
  if (!cambiosValidos) {
    return NextResponse.json({ error: 'El lote de cambios llegó corrupto. Vuelve a subir el archivo.' }, { status: 400 })
  }

  const adminClient = createAdminClient()
  const { data: aplicados, error } = await adminClient.rpc('aplicar_precios_china', {
    p_cambios: cambios,
    p_actor_id: session.user.id,
    p_fecha: fechaBogota(),
  })

  // Regla de datos de la agencia: nunca tragar un error de la BD.
  if (error) {
    console.error('[precios-china/aplicar] error en RPC aplicar_precios_china:', error.message)
    return NextResponse.json({ error: `No se aplicó ningún cambio: ${error.message}` }, { status: 500 })
  }

  return NextResponse.json({ aplicados: aplicados ?? 0, aplicado_en: new Date().toISOString() })
}
