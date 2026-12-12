import { NextRequest, NextResponse } from 'next/server'
import { createRouteHandlerClient } from '@supabase/auth-helpers-nextjs'
import { cookies } from 'next/headers'
import * as XLSX from 'xlsx'
import { createAdminClient, fetchAllRows } from '@/lib/supabase-server'
import { fechaBogota } from '@/lib/fechas'
import { ROLES_PRECIOS_CHINA, COLUMNAS_PLANTILLA } from '@/lib/preciosChinaImport'

interface FilaCatalogo {
  codigo: string
  nombre: string
  precio_fob_usd: number | null
  // El cliente de Supabase sin tipos generados infiere este embed many-to-one
  // (categoria_id -> categorias_producto) como array -- se mantiene tipado
  // así únicamente para que coincida con lo que tsc infiere de la consulta
  // real y `fetchAllRows<FilaCatalogo>` compile. PERO en runtime PostgREST
  // SIEMPRE devuelve un solo OBJETO para este embed (confirmado contra
  // producción, mismo patrón que app/api/productos/route.ts y el frontend
  // del catálogo -- `p.categoria?.nombre`). Al consumirlo se castea al shape
  // real (ver abajo) y NUNCA se desempaqueta con [0] -- eso fue BUG-002.
  categoria: { nombre: string }[] | null
}

// GET /api/catalogo/precios-china/plantilla -- Paso 1 de la pantalla
// /catalogo/precios-china (importador masivo de precios de fábrica). Genera
// al vuelo un .xlsx con un producto ACTIVO por fila (snapshot fresco de
// `productos`, nunca cacheado) para que Deisy/Marta/Emily solo tengan que
// llenar PRECIO_CHINA_NUEVO y volver a subirlo.
//
// `?solo_conteo=1` -- usado por la Pantalla A para decidir si deshabilita
// el botón "Descargar plantilla" (0 productos activos) SIN tener que
// generar el archivo completo solo para contar filas.
export async function GET(req: NextRequest) {
  const supabase = createRouteHandlerClient({ cookies })
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) return NextResponse.json({ error: 'No autenticado' }, { status: 401 })

  const { data: usuario } = await supabase.from('usuarios').select('rol').eq('id', session.user.id).single()
  if (!usuario || !ROLES_PRECIOS_CHINA.includes(usuario.rol)) {
    return NextResponse.json({ error: 'Sin acceso' }, { status: 403 })
  }

  // RLS de productos solo admite service_role (mismo patrón que el resto de
  // escrituras/lecturas administrativas de este módulo) -- el chequeo de rol
  // de arriba ya es la barrera real de acceso.
  const adminClient = createAdminClient()

  const { count, error: countError } = await adminClient
    .from('productos')
    .select('id', { count: 'exact', head: true })
    .eq('estado', 'activo')

  // Regla de datos de la agencia: nunca tragar un error de la BD.
  if (countError) {
    console.error('[precios-china/plantilla] error contando productos activos:', countError.message)
    return NextResponse.json({ error: 'No se pudo generar la plantilla' }, { status: 500 })
  }

  const soloConteo = new URL(req.url).searchParams.get('solo_conteo') === '1'
  if (soloConteo) {
    return NextResponse.json({ total: count ?? 0 })
  }

  if (!count) {
    return NextResponse.json({ error: 'No hay productos activos para generar la plantilla' }, { status: 404 })
  }

  let productos: FilaCatalogo[]
  try {
    productos = await fetchAllRows<FilaCatalogo>((desde, hasta) =>
      adminClient
        .from('productos')
        .select('codigo, nombre, precio_fob_usd, categoria:categorias_producto(nombre)')
        .eq('estado', 'activo')
        .order('categoria_id', { ascending: true })
        .order('codigo', { ascending: true })
        .range(desde, hasta)
    )
  } catch (e) {
    console.error('[precios-china/plantilla] error leyendo productos:', e)
    return NextResponse.json({ error: 'No se pudo generar la plantilla' }, { status: 500 })
  }

  const filas = productos.map(p => {
    // Cast al shape real (objeto), no al array que tsc infiere -- ver nota
    // en FilaCatalogo.categoria arriba.
    const categoria = p.categoria as unknown as { nombre: string } | null
    return [
      p.codigo,
      p.nombre,
      categoria?.nombre ?? '',
      p.precio_fob_usd ?? '',
      '', // PRECIO_CHINA_NUEVO -- vacía, la llena quien sube el archivo.
    ]
  })

  const ws = XLSX.utils.aoa_to_sheet([[...COLUMNAS_PLANTILLA], ...filas])
  ws['!cols'] = [{ wch: 14 }, { wch: 38 }, { wch: 20 }, { wch: 18 }, { wch: 18 }]
  ws['!freeze'] = { xSplit: 0, ySplit: 1 }
  for (let c = 0; c < COLUMNAS_PLANTILLA.length; c++) {
    const addr = XLSX.utils.encode_cell({ r: 0, c })
    if (ws[addr]) {
      ws[addr].s = {
        font: { bold: true, color: { rgb: 'FFFFFF' }, sz: 10 },
        fill: { fgColor: { rgb: '1E3A5F' } },
        alignment: { horizontal: 'center' },
      }
    }
  }

  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, 'Precios China')
  const buffer = XLSX.write(wb, { bookType: 'xlsx', type: 'buffer', cellStyles: true })

  return new NextResponse(buffer, {
    status: 200,
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="precios-china-plantilla-${fechaBogota()}.xlsx"`,
    },
  })
}
