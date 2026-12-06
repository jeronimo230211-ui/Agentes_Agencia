import { NextResponse } from 'next/server'
import { getCurrentUsuario } from '@/lib/auth'

// GET /api/revision-atrasadas -- pantalla /revision-atrasadas (ver migración
// 035_revision_proformas_atrasadas_2026.sql). Muestra, a partir del estado
// REAL de `proformas` hoy, cuántas de las 91 proformas atascadas (enviada o
// aprobada, 2024-2026) ya se resolvieron -- facturadas de verdad o anuladas
// -- y cuántas siguen pendientes. Solo lectura: el avance lo genera
// exclusivamente que alguien cambie el estado real de la proforma desde el
// flujo normal de la app (facturador, anular, etc.), nunca esta pantalla.
//
// Acceso: admin + analista + operaciones -- mismo criterio ya usado para el
// tile "Excepciones de facturación" (ver cabecera de
// app/api/dashboard/excepciones-facturacion/route.ts): Deisy (operaciones)
// hace buena parte de esta revisión junto con Marta.
const ROLES_REVISION_ATRASADAS = ['admin', 'analista', 'operaciones']

const META_FECHA = '2026-12-30' // Fecha límite de negocio para cerrar las 91 (aprobada por Jero).
const ZONA_NEGOCIO = 'America/Bogota' // Regla de datos de la agencia: fechas de negocio en la zona del cliente, no UTC del servidor.

// Convierte cualquier timestamp (o Date) a su fecha calendario 'YYYY-MM-DD'
// EN LA ZONA DEL NEGOCIO -- en-CA ya formatea en ISO (año-mes-día), evita
// tener que armar el string a mano.
function fechaBogota(fecha: string | Date): string {
  const d = typeof fecha === 'string' ? new Date(fecha) : fecha
  return new Intl.DateTimeFormat('en-CA', { timeZone: ZONA_NEGOCIO, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
}

// Diferencia en días calendario entre dos fechas 'YYYY-MM-DD' (ya en zona de
// negocio) -- se construyen como UTC puro para que la resta no se vea
// afectada por horario de verano (Colombia no tiene, pero así es exacto).
function diasEntre(desdeISO: string, hastaISO: string): number {
  const [y1, m1, d1] = desdeISO.split('-').map(Number)
  const [y2, m2, d2] = hastaISO.split('-').map(Number)
  const ms = Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)
  return Math.round(ms / 86_400_000)
}

// Suma días calendario a una fecha 'YYYY-MM-DD' (ya en zona de negocio).
// OJO: a propósito NO reusa fechaBogota() sobre el resultado -- medianoche
// UTC de un día es las 7pm (UTC-5) del día ANTERIOR en Bogotá, así que
// reformatear por timezone acá restaría 1 día por error (bug real que
// atrapó el test de este mismo archivo, ver scripts/migrate-excel). Se
// extraen año/mes/día directo de los componentes UTC, sin reinterpretar
// huso -- es aritmética de calendario pura, consistente con diasEntre().
function sumarDias(fechaISO: string, dias: number): string {
  const [y, m, d] = fechaISO.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d) + dias * 86_400_000)
  const yy = dt.getUTCFullYear()
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0')
  const dd = String(dt.getUTCDate()).padStart(2, '0')
  return `${yy}-${mm}-${dd}`
}

// Días hábiles (lun-vie) entre dos fechas 'YYYY-MM-DD', AMBAS inclusive. No
// descuenta festivos colombianos -- se documenta como límite conocido en la
// pantalla (sería un dato adicional a mantener, no justificado para esta
// pantalla puntual).
function diasHabilesEntre(desdeISO: string, hastaISO: string): number {
  const [y1, m1, d1] = desdeISO.split('-').map(Number)
  const [y2, m2, d2] = hastaISO.split('-').map(Number)
  let cursor = Date.UTC(y1, m1 - 1, d1)
  const fin = Date.UTC(y2, m2 - 1, d2)
  let habiles = 0
  while (cursor <= fin) {
    const diaSemana = new Date(cursor).getUTCDay() // 0=domingo, 6=sábado
    if (diaSemana !== 0 && diaSemana !== 6) habiles++
    cursor += 86_400_000
  }
  return habiles
}

interface FilaVista {
  id: string
  proforma_id: string
  estado_original: string
  detectada_en: string
  numero: string
  fecha: string
  cliente_id: string | null
  cliente_nombre: string | null
  total_cif_usd: number | null
  total_fob_usd: number | null
  estado_actual: string
  resuelta: boolean
  tipo_resolucion: string | null
}

export async function GET() {
  const ctx = await getCurrentUsuario()
  if (!ctx) return NextResponse.json({ error: 'No autenticado' }, { status: 401 })
  if (!ROLES_REVISION_ATRASADAS.includes(ctx.usuario.rol)) {
    return NextResponse.json({ error: 'Sin acceso' }, { status: 403 })
  }
  const { supabase } = ctx

  const { data, error } = await supabase
    .from('revision_proformas_atrasadas_2026_v')
    .select('*')

  // Regla de datos de la agencia: nunca tragar un error de la BD. Si la
  // migración 035 todavía no se corrió en este ambiente, esto falla con un
  // 500 real en vez de devolver un 200 con un tablero vacío engañoso.
  if (error) {
    console.error('[revision-atrasadas] error consultando revision_proformas_atrasadas_2026_v:', error.message)
    return NextResponse.json({ error: 'No se pudo cargar la revisión de proformas atrasadas' }, { status: 500 })
  }

  const filas = (data || []) as FilaVista[]
  const hoyISO = fechaBogota(new Date())

  const pendientes = filas.filter(f => !f.resuelta)
  const resueltas = filas.filter(f => f.resuelta)
  const facturadas = resueltas.filter(f => f.tipo_resolucion === 'facturada')
  const anuladas = resueltas.filter(f => f.tipo_resolucion === 'anulada')
  // Caso atípico: resuelta=true pero tipo_resolucion vino null (la proforma
  // se movió a un estado distinto de facturada/anulada/enviada/aprobada --
  // no debería pasar con el flujo normal, pero no se asume). Se cuenta
  // dentro de "resueltas" para el avance, y se señala aparte para que Jero
  // lo revise si llegara a aparecer.
  const resueltasAtipicas = resueltas.filter(f => f.tipo_resolucion === null)

  // ── Ritmo y proyección (pedido de Jero, 2026-12-02) ───────────────────
  // "Arranque" = la detección más vieja del baseline. En la práctica todas
  // las filas comparten casi el mismo `detectada_en` (un solo seed), pero se
  // toma el mínimo real por si el baseline se amplía a mano en el futuro.
  const primeraDeteccionISO = filas.length > 0
    ? filas.map(f => fechaBogota(f.detectada_en)).sort()[0]
    : hoyISO
  // Mínimo 1 para no dividir por cero el mismo día del seed.
  const diasTranscurridos = Math.max(1, diasEntre(primeraDeteccionISO, hoyISO))
  const ritmoPorDia = resueltas.length / diasTranscurridos

  let proyeccion: {
    dias_necesarios: number | null
    fecha_proyectada: string | null
    en_riesgo: boolean | null
    mensaje: string
  }
  if (pendientes.length === 0) {
    proyeccion = { dias_necesarios: 0, fecha_proyectada: hoyISO, en_riesgo: false, mensaje: 'Las 91 ya están resueltas.' }
  } else if (ritmoPorDia <= 0) {
    proyeccion = { dias_necesarios: null, fecha_proyectada: null, en_riesgo: null, mensaje: 'Aún no hay ninguna resuelta -- no hay ritmo real con qué proyectar todavía.' }
  } else {
    const diasNecesarios = Math.ceil(pendientes.length / ritmoPorDia)
    const fechaProyectada = sumarDias(hoyISO, diasNecesarios)
    proyeccion = {
      dias_necesarios: diasNecesarios,
      fecha_proyectada: fechaProyectada,
      en_riesgo: fechaProyectada > META_FECHA,
      mensaje: '',
    }
  }

  const diasHabilesRestantes = diasHabilesEntre(hoyISO, META_FECHA) // si hoy > meta, sale 0 (cursor nunca <= fin)
  const necesarioPorDiaHabil = diasHabilesRestantes > 0 ? pendientes.length / diasHabilesRestantes : null

  // ── Lista de pendientes: agrupadas por cliente, cada grupo ordenado por
  // antigüedad de `fecha` (más vieja primero); los grupos en sí se ordenan
  // por la proforma más vieja de cada uno, para que el cliente con el caso
  // más añejo aparezca primero -- es el orden en que Marta/Deisy priorizaron
  // el trabajo. ──────────────────────────────────────────────────────────
  const porCliente = new Map<string, FilaVista[]>()
  for (const f of pendientes) {
    const key = f.cliente_nombre || '(sin cliente)'
    if (!porCliente.has(key)) porCliente.set(key, [])
    porCliente.get(key)!.push(f)
  }
  const pendientesPorCliente = Array.from(porCliente.entries())
    .map(([cliente_nombre, items]) => {
      const ordenados = [...items].sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0))
      return {
        cliente_nombre,
        items: ordenados.map(f => ({
          proforma_id: f.proforma_id,
          numero: f.numero,
          fecha: f.fecha,
          estado_original: f.estado_original,
          estado_actual: f.estado_actual,
          total_cif_usd: f.total_cif_usd,
          total_fob_usd: f.total_fob_usd,
          detectada_en: f.detectada_en,
          dias_desde_deteccion: diasEntre(fechaBogota(f.detectada_en), hoyISO),
        })),
      }
    })
    .sort((a, b) => (a.items[0].fecha < b.items[0].fecha ? -1 : a.items[0].fecha > b.items[0].fecha ? 1 : 0))

  // ── Lista de resueltas ("logros") -- más recientes primero. `updated_at`
  // no existe en esta vista (no se expuso a propósito, ver migración 035),
  // así que se ordena por `fecha` de la proforma descendente como mejor
  // proxy disponible sin agregar una columna nueva solo para esto. ────────
  // total_fob_usd/detectada_en/dias_desde_deteccion se agregan acá (2026-12-03)
  // solo para el export a Excel -- son datos que la vista ya trae para toda
  // fila (ver bloque de pendientes arriba), no se toca ningún cálculo de
  // ritmo/proyección existente, solo se exponen los mismos campos que ya
  // usan las pendientes para que el Excel tenga valor FOB y antigüedad de
  // las 91 proformas, no solo de las pendientes.
  const resueltasOrdenadas = [...resueltas]
    .sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : 0))
    .map(f => ({
      proforma_id: f.proforma_id,
      numero: f.numero,
      fecha: f.fecha,
      cliente_nombre: f.cliente_nombre,
      estado_original: f.estado_original,
      estado_actual: f.estado_actual,
      tipo_resolucion: f.tipo_resolucion,
      total_cif_usd: f.total_cif_usd,
      total_fob_usd: f.total_fob_usd,
      detectada_en: f.detectada_en,
      dias_desde_deteccion: diasEntre(fechaBogota(f.detectada_en), hoyISO),
    }))

  return NextResponse.json({
    resumen: {
      total: filas.length,
      resueltas: resueltas.length,
      facturadas: facturadas.length,
      anuladas: anuladas.length,
      pendientes: pendientes.length,
      resueltas_atipicas: resueltasAtipicas.length,
      meta_fecha: META_FECHA,
      hoy: hoyISO,
      primera_deteccion: primeraDeteccionISO,
      dias_transcurridos: diasTranscurridos,
      ritmo_por_dia: Math.round(ritmoPorDia * 100) / 100,
      proyeccion,
      dias_habiles_restantes: diasHabilesRestantes,
      necesario_por_dia_habil: necesarioPorDiaHabil != null ? Math.round(necesarioPorDiaHabil * 100) / 100 : null,
    },
    pendientes_por_cliente: pendientesPorCliente,
    resueltas: resueltasOrdenadas,
  })
}
