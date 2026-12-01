import { NextRequest, NextResponse } from 'next/server'
import { createRouteHandlerClient } from '@supabase/auth-helpers-nextjs'
import { cookies } from 'next/headers'
import { createAdminClient } from '@/lib/supabase-server'

type Params = { params: { id: string } }

function num(v: FormDataEntryValue | null): number | null {
  if (v === null || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

// Detalle de un solo producto para la página interna /catalogo/[id] (antes
// solo existía el listado completo en GET /api/productos). Mismos campos
// que ese listado + imagenes_urls, que el listado nunca necesitó.
export async function GET(_req: NextRequest, { params }: Params) {
  const supabase = createRouteHandlerClient({ cookies })
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) return NextResponse.json({ error: 'No autenticado' }, { status: 401 })

  const { data, error } = await supabase
    .from('productos')
    .select(`
      id, codigo, nombre, descripcion, imagen_url, imagenes_urls, dimensiones,
      precio_fob_usd, precio_fob_fecha, estado, notas,
      precio_mayorista, precio_detallista, cbm_unitario, moq, color_variante,
      tiene_historial, veces_vendido, fecha_ultima_venta, precio_cliente_historico_ultimo,
      descripcion_corta_es, descripcion_corta_en, descripcion_larga_es, descripcion_larga_en,
      ficha_tecnica, ficha_tecnica_estado,
      categoria:categorias_producto(id, nombre),
      variantes:producto_variantes(*),
      componentes:producto_componentes(*)
    `)
    .eq('id', params.id)
    .single()

  if (error) {
    const status = error.code === 'PGRST116' ? 404 : 500
    return NextResponse.json({ error: status === 404 ? 'Producto no encontrado' : error.message }, { status })
  }

  // BUG-301: mismo criterio que ficha-pdf/route.ts -- una ficha en borrador
  // (o sin estado aún) todavía la está revisando operaciones/admin antes de
  // aprobarla, así que cualquier otro rol con sesión (analista, diseñadora)
  // puede ver el producto, pero no el contenido de esa ficha sin aprobar.
  // Antes este GET no tenía ningún chequeo de rol y devolvía la ficha
  // completa a cualquiera con sesión, inconsistente con el PDF.
  if (data.ficha_tecnica_estado !== 'aprobada') {
    const { data: usuario } = await supabase.from('usuarios').select('rol').eq('id', session.user.id).single()
    const esOperacionesOAdmin = Boolean(usuario && ['operaciones', 'admin'].includes(usuario.rol))
    if (!esOperacionesOAdmin) {
      data.ficha_tecnica = null
      data.descripcion_larga_es = null
      data.descripcion_larga_en = null
    }
  }

  return NextResponse.json({ data })
}

// Edición de un producto ya cargado — antes solo existía alta (POST /api/productos),
// no había forma de corregir nombre/descripción/precio desde la app (pendiente #26).
export async function PATCH(req: NextRequest, { params }: Params) {
  const supabase = createRouteHandlerClient({ cookies })
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) return NextResponse.json({ error: 'No autenticado' }, { status: 401 })

  const { data: usuario } = await supabase.from('usuarios').select('rol').eq('id', session.user.id).single()
  if (!usuario || !['operaciones', 'admin'].includes(usuario.rol)) {
    return NextResponse.json({ error: 'No autorizado para editar productos' }, { status: 403 })
  }

  const formData = await req.formData()
  const codigo = String(formData.get('codigo') || '').trim()
  const nombre = String(formData.get('nombre') || '').trim()
  const descripcion = String(formData.get('descripcion') || '').trim() || null
  const categoria_id = String(formData.get('categoria_id') || '').trim() || null
  const notas = String(formData.get('notas') || '').trim() || null
  const precio_fob_usd = num(formData.get('precio_fob_usd'))
  const precio_mayorista = num(formData.get('precio_mayorista'))
  const precio_detallista = num(formData.get('precio_detallista'))
  const cbm_unitario = num(formData.get('cbm_unitario'))
  const moq = num(formData.get('moq'))
  const largo_mm = num(formData.get('largo_mm'))
  const ancho_mm = num(formData.get('ancho_mm'))
  const alto_mm = num(formData.get('alto_mm'))
  const imagen = formData.get('imagen') as File | null

  if (!codigo) return NextResponse.json({ error: 'El código es obligatorio' }, { status: 400 })
  if (!nombre) return NextResponse.json({ error: 'El nombre es obligatorio' }, { status: 400 })

  const dimensiones = (largo_mm !== null || ancho_mm !== null || alto_mm !== null)
    ? { largo_mm, ancho_mm, alto_mm }
    : null

  // Mismo patrón que el resto de rutas de escritura: la RLS de productos solo
  // admite service_role, el chequeo de rol de arriba es la barrera real.
  const adminClient = createAdminClient()

  const update: Record<string, unknown> = {
    codigo, nombre, descripcion, categoria_id, notas,
    precio_fob_usd, precio_mayorista, precio_detallista,
    cbm_unitario, moq, dimensiones,
    updated_at: new Date().toISOString(),
    // Quién hizo el cambio, para el trigger de auditoría (migración 030).
    // Sin esto el trigger igual registra el evento pero con usuario_id null.
    actualizado_por: session.user.id,
  }

  // Es un formulario completo (no un PATCH parcial): los campos vacíos se
  // guardan como null a propósito, para poder borrar un precio/nota existente.
  if (imagen && imagen.size > 0) {
    // El nombre del archivo se deriva del id (inmutable), no del código: el
    // código se puede editar libremente en este mismo formulario, y usarlo
    // como nombre de archivo permite que un código liberado por un rename
    // sea reutilizado por otro producto y sobrescriba en Storage la foto de
    // uno completamente distinto (pasó con HK2347/HK2347BLACK, 2026-09-02).
    const ext = imagen.name.split('.').pop() || 'jpg'
    const fileName = `${params.id}.${ext}`
    const buffer = Buffer.from(await imagen.arrayBuffer())
    const { error: uploadError } = await adminClient.storage
      .from('productos')
      .upload(fileName, buffer, { contentType: imagen.type, upsert: true })
    if (uploadError) return NextResponse.json({ error: `Error subiendo imagen: ${uploadError.message}` }, { status: 500 })
    const { data: urlData } = adminClient.storage.from('productos').getPublicUrl(fileName)
    // Cache-bust: el bucket sirve con cache-control max-age=3600, así que sin
    // esto un re-upload al mismo path (misma foto reemplazada) puede tardar
    // hasta una hora en verse reflejado en el navegador.
    update.imagen_url = `${urlData.publicUrl}?v=${Date.now()}`
    update.tiene_foto = true
  }

  const { data, error } = await adminClient
    .from('productos')
    .update(update)
    .eq('id', params.id)
    .select(`
      id, codigo, nombre, descripcion, imagen_url, dimensiones,
      precio_fob_usd, precio_mayorista, precio_detallista, cbm_unitario, moq, notas,
      categoria:categorias_producto(id, nombre)
    `)
    .single()

  if (error) {
    if (error.code === '23505') {
      return NextResponse.json({ error: `Ya existe un producto con el código "${codigo}"` }, { status: 409 })
    }
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json({ data })
}
