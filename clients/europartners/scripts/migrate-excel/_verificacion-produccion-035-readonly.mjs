// SOLO LECTURA. Verificacion contra produccion (ya corrida la migracion 035)
// pedida por Jero: 1) confirma que la vista trae las 91 filas esperadas con
// resuelta/tipo_resolucion correctos, 2) corre EXACTAMENTE la misma logica
// de computo que app/api/revision-atrasadas/route.ts (copiada tal cual, sin
// cambios) para mostrar el resumen (ritmo, proyeccion, dias habiles) que la
// API real devolveria hoy con estos datos.
import { createClient } from '@supabase/supabase-js'
import fs from 'fs'

const envPath = 'C:\\Users\\Jeronimo\\Desktop\\Agentes_Agencia\\clients\\europartners\\app\\.env.local'
const env = Object.fromEntries(
  fs.readFileSync(envPath, 'utf8').split('\n').filter(l => l.includes('='))
    .map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()] })
)
const supabase = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_KEY)

console.log('== 1) Consultar la vista revision_proformas_atrasadas_2026_v (produccion) ==')
const { data, error } = await supabase.from('revision_proformas_atrasadas_2026_v').select('*')
if (error) {
  console.error('ERROR consultando la vista:', error.message)
  process.exit(1)
}
console.log('Total de filas:', data.length)
if (data.length !== 91) {
  console.log(`AVISO: no son 91 -- puede ser normal si alguien ya corrigio alguna proforma entre el seed y ahora, o si el seed se corrio en otro momento. Investigar si la diferencia no tiene explicacion.`)
}

const porEstadoOriginal = {}
const porEstadoActual = {}
let resueltasCount = 0, pendientesCount = 0, facturadas = 0, anuladas = 0, atipicas = 0
for (const f of data) {
  porEstadoOriginal[f.estado_original] = (porEstadoOriginal[f.estado_original] || 0) + 1
  porEstadoActual[f.estado_actual] = (porEstadoActual[f.estado_actual] || 0) + 1
  if (f.resuelta) {
    resueltasCount++
    if (f.tipo_resolucion === 'facturada') facturadas++
    else if (f.tipo_resolucion === 'anulada') anuladas++
    else atipicas++
  } else {
    pendientesCount++
  }
}
console.log('Por estado_original (al momento del seed):', JSON.stringify(porEstadoOriginal))
console.log('Por estado_actual (hoy):', JSON.stringify(porEstadoActual))
console.log(`resuelta=true: ${resueltasCount} (facturada=${facturadas}, anulada=${anuladas}, atipica=${atipicas})`)
console.log(`resuelta=false (pendiente): ${pendientesCount}`)

// Chequeo de coherencia: resuelta debe ser exactamente (estado_actual no en enviada/aprobada)
let inconsistencias = 0
for (const f of data) {
  const esperado = !['enviada', 'aprobada'].includes(f.estado_actual)
  if (f.resuelta !== esperado) {
    inconsistencias++
    console.error('  INCONSISTENTE:', f.numero, 'estado_actual=', f.estado_actual, 'resuelta=', f.resuelta)
  }
}
console.log(inconsistencias === 0 ? 'OK: resuelta coincide con estado_actual en las ' + data.length + ' filas.' : `FALLO: ${inconsistencias} filas inconsistentes.`)

console.log('\n== 2) Resumen que devolveria /api/revision-atrasadas HOY (misma logica, copiada del route.ts) ==')

const ZONA_NEGOCIO = 'America/Bogota'
const META_FECHA = '2026-12-30'

function fechaBogota(fecha) {
  const d = typeof fecha === 'string' ? new Date(fecha) : fecha
  return new Intl.DateTimeFormat('en-CA', { timeZone: ZONA_NEGOCIO, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
}
function diasEntre(desdeISO, hastaISO) {
  const [y1, m1, d1] = desdeISO.split('-').map(Number)
  const [y2, m2, d2] = hastaISO.split('-').map(Number)
  const ms = Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)
  return Math.round(ms / 86_400_000)
}
function sumarDias(fechaISO, dias) {
  const [y, m, d] = fechaISO.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d) + dias * 86_400_000)
  const yy = dt.getUTCFullYear()
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0')
  const dd = String(dt.getUTCDate()).padStart(2, '0')
  return `${yy}-${mm}-${dd}`
}
function diasHabilesEntre(desdeISO, hastaISO) {
  const [y1, m1, d1] = desdeISO.split('-').map(Number)
  const [y2, m2, d2] = hastaISO.split('-').map(Number)
  let cursor = Date.UTC(y1, m1 - 1, d1)
  const fin = Date.UTC(y2, m2 - 1, d2)
  let habiles = 0
  while (cursor <= fin) {
    const diaSemana = new Date(cursor).getUTCDay()
    if (diaSemana !== 0 && diaSemana !== 6) habiles++
    cursor += 86_400_000
  }
  return habiles
}

const filas = data
const hoyISO = fechaBogota(new Date())
const pendientes = filas.filter(f => !f.resuelta)
const resueltas = filas.filter(f => f.resuelta)

const primeraDeteccionISO = filas.length > 0 ? filas.map(f => fechaBogota(f.detectada_en)).sort()[0] : hoyISO
const diasTranscurridos = Math.max(1, diasEntre(primeraDeteccionISO, hoyISO))
const ritmoPorDia = resueltas.length / diasTranscurridos

let proyeccion
if (pendientes.length === 0) {
  proyeccion = { dias_necesarios: 0, fecha_proyectada: hoyISO, en_riesgo: false, mensaje: 'Las 91 ya están resueltas.' }
} else if (ritmoPorDia <= 0) {
  proyeccion = { dias_necesarios: null, fecha_proyectada: null, en_riesgo: null, mensaje: 'Aún no hay ninguna resuelta -- no hay ritmo real con qué proyectar todavía.' }
} else {
  const diasNecesarios = Math.ceil(pendientes.length / ritmoPorDia)
  const fechaProyectada = sumarDias(hoyISO, diasNecesarios)
  proyeccion = { dias_necesarios: diasNecesarios, fecha_proyectada: fechaProyectada, en_riesgo: fechaProyectada > META_FECHA, mensaje: '' }
}

const diasHabilesRestantes = diasHabilesEntre(hoyISO, META_FECHA)
const necesarioPorDiaHabil = diasHabilesRestantes > 0 ? pendientes.length / diasHabilesRestantes : null

console.log('hoy (Bogota):', hoyISO)
console.log('primera_deteccion:', primeraDeteccionISO)
console.log('dias_transcurridos:', diasTranscurridos)
console.log('ritmo_por_dia:', Math.round(ritmoPorDia * 100) / 100)
console.log('proyeccion:', JSON.stringify(proyeccion))
console.log('dias_habiles_restantes (hoy -> 2026-12-30):', diasHabilesRestantes)
console.log('necesario_por_dia_habil:', necesarioPorDiaHabil != null ? Math.round(necesarioPorDiaHabil * 100) / 100 : null)

console.log('\n== FIN ==')
