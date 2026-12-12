import { NextRequest, NextResponse } from 'next/server'
import { createRouteHandlerClient } from '@supabase/auth-helpers-nextjs'
import { cookies } from 'next/headers'
import { createAdminClient, fetchAllRows } from '@/lib/supabase-server'
import {
  ROLES_PRECIOS_CHINA,
  validarImportacionPrecios,
  type FilaArchivo,
  type ProductoCatalogo,
} from '@/lib/preciosChinaImport'

interface FilaProductosDB {
  id: string
  codigo: string
  nombre: string
  precio_fob_usd: number | null
  estado: string
  // Se mantiene tipado como array solo para que coincida con lo que tsc
  // infiere de la consulta (ver nota completa en FilaCatalogo de
  // plantilla/route.ts). En runtime PostgREST devuelve un solo OBJETO --
  // al consumirlo se castea al shape real y nunca se desempaqueta con [0].
  categoria: { nombre: string }[] | null
}

// POST /api/catalogo/precios-china/validar -- Paso de validación (Pantalla B)
// del importador masivo de precios de China.
//
// Recibe `{ filas }` ya parseadas por el navegador (page.tsx lee el .xlsx
// con la misma librería `xlsx` del lado del cliente y hace las 4
// validaciones ESTRUCTURALES -- extensión, archivo corrupto, columnas,
// hoja vacía -- antes de llegar aquí; eso evita un viaje al servidor por un
// archivo obviamente malo y permite "Reintentar" sin pedir resubirlo, porque
// las filas ya parseadas quedan en memoria del navegador). Esta ruta solo
// hace la validación de NEGOCIO que sí necesita datos del servidor: cruzar
// contra el catálogo real (`validarImportacionPrecios`, mismas reglas que
// scripts/migrate-excel/reference-validacion-importador-precios-china.js).
export async function POST(req: NextRequest) {
  const supabase = createRouteHandlerClient({ cookies })
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) return NextResponse.json({ error: 'No autenticado' }, { status: 401 })

  const { data: usuario } = await supabase.from('usuarios').select('rol').eq('id', session.user.id).single()
  if (!usuario || !ROLES_PRECIOS_CHINA.includes(usuario.rol)) {
    return NextResponse.json({ error: 'Sin acceso' }, { status: 403 })
  }

  const body = await req.json().catch(() => null)
  const filasArchivo = body?.filas as FilaArchivo[] | undefined
  if (!Array.isArray(filasArchivo) || filasArchivo.length === 0) {
    return NextResponse.json({ error: 'El archivo no tiene productos para revisar.' }, { status: 400 })
  }

  // Precio actual FRESCO: se vuelve a consultar `productos` en vivo, nunca
  // se confía en PRECIO_CHINA_ACTUAL de la plantilla -- puede estar
  // desactualizada si alguien más cambió el precio entre que se descargó y
  // se subió (regla de negocio explícita de esta pantalla). A propósito NO
  // se filtra por estado='activo': un código descontinuado también debe
  // dar error de "no existe" en vez de reactivarse solo (ver script de
  // referencia), así que el snapshot incluye TODO producto.
  const adminClient = createAdminClient()
  let catalogo: ProductoCatalogo[]
  try {
    const filas = await fetchAllRows<FilaProductosDB>((desde, hasta) =>
      adminClient
        .from('productos')
        .select('id, codigo, nombre, precio_fob_usd, estado, categoria:categorias_producto(nombre)')
        .range(desde, hasta)
    )
    catalogo = filas.map(f => {
      // Cast al shape real (objeto), no al array que tsc infiere -- ver
      // nota en FilaProductosDB.categoria arriba.
      const categoria = f.categoria as unknown as { nombre: string } | null
      return {
        id: f.id,
        codigo: f.codigo,
        nombre: f.nombre,
        precio_fob_usd: f.precio_fob_usd,
        estado: f.estado,
        categoria_nombre: categoria?.nombre ?? null,
      }
    })
  } catch (e) {
    // Regla de datos: nunca tragar un error de la BD.
    console.error('[precios-china/validar] error leyendo catálogo:', e)
    return NextResponse.json({ error: 'No pudimos validar el archivo. Intenta de nuevo.' }, { status: 500 })
  }

  const preview = validarImportacionPrecios(filasArchivo, catalogo)

  const resumen = {
    total: preview.length,
    aplicables: preview.filter(f => f.estado === 'aplicable').length,
    advertencias: preview.filter(f => f.estado === 'warning_cambio_grande').length,
    errores: preview.filter(f => f.estado === 'error').length,
    sin_cambio: preview.filter(f => f.estado === 'sin_cambio').length,
  }

  return NextResponse.json({ resumen, preview })
}
