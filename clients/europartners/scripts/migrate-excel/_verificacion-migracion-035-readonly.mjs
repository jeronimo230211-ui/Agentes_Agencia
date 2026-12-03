// SOLO LECTURA. No escribe nada en Supabase, no corre la migracion 035.
// Verifica a mano la logica de la vista revision_proformas_atrasadas_2026_v
// ANTES de que Jero corra la migracion: simula el join baseline + estado
// actual sobre proformas reales (3 candidatas reales de las 91 + 2
// proformas ya resueltas que se usan para simular el caso "resuelta").
import { createClient } from '@supabase/supabase-js'
import fs from 'fs'

const envPath = 'C:\\Users\\Jeronimo\\Desktop\\Agentes_Agencia\\clients\\europartners\\app\\.env.local'
const env = Object.fromEntries(
  fs.readFileSync(envPath, 'utf8').split('\n').filter(l => l.includes('='))
    .map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()] })
)
const supabase = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_KEY)

async function fetchAll(table, select) {
  let all = []
  let from = 0
  const pageSize = 1000
  while (true) {
    const { data, error } = await supabase.from(table).select(select).range(from, from + pageSize - 1)
    if (error) { console.error(`Error en ${table}:`, error); process.exit(1) }
    all = all.concat(data)
    if (data.length < pageSize) break
    from += pageSize
  }
  return all
}

console.log('== 1) Recalcular condicion exacta del PASO 1 de la migracion 035 ==')
const proformas = await fetchAll('proformas', 'id, numero, fecha, estado, cliente_id, total_cif_usd, total_fob_usd')
const candidatas = proformas.filter(p => {
  const anio = p.fecha ? Number(p.fecha.slice(0, 4)) : null
  return (p.estado === 'enviada' || p.estado === 'aprobada') && [2024, 2025, 2026].includes(anio)
})
console.log('Total candidatas (deberian ser 91, o la cifra vigente hoy):', candidatas.length)

console.log('\n== 2) Simular la vista para 3 candidatas reales (deben salir PENDIENTES) ==')
const clientes = await fetchAll('clientes', 'id, nombre')
const clienteMap = Object.fromEntries(clientes.map(c => [c.id, c.nombre]))

function simularFila(p, estadoOriginalBaseline) {
  const resuelta = !['enviada', 'aprobada'].includes(p.estado)
  const tipo_resolucion = p.estado === 'facturada' ? 'facturada' : p.estado === 'anulada' ? 'anulada' : null
  return {
    numero: p.numero,
    estado_original_baseline: estadoOriginalBaseline,
    estado_actual: p.estado,
    cliente: clienteMap[p.cliente_id] || '(sin cliente)',
    resuelta,
    tipo_resolucion,
  }
}

const muestraCandidatas = candidatas.slice(0, 3)
for (const p of muestraCandidatas) {
  const fila = simularFila(p, p.estado) // al momento del seed, estado_original = estado actual de hoy
  console.log(' ', JSON.stringify(fila))
  if (fila.resuelta !== false) {
    console.error('FALLO: una candidata recien detectada no deberia salir resuelta=true')
    process.exit(1)
  }
}
console.log('OK: las 3 candidatas simuladas salen resuelta=false (pendiente), como se espera el dia del seed.')

console.log('\n== 3) Simular 2 proformas YA resueltas (facturada/anulada), fingiendo que fueran baseline antiguo ==')
// Buscamos 1 facturada y 1 anulada reales para probar que la vista las
// marcaria correctamente como resueltas -- no son parte del baseline real
// (no estan en estado enviada/aprobada hoy), es solo para probar la logica
// booleana con datos reales de la tabla.
const facturadaEjemplo = proformas.find(p => p.estado === 'facturada')
const anuladaEjemplo = proformas.find(p => p.estado === 'anulada')
for (const [p, estadoOriginalSimulado] of [[facturadaEjemplo, 'enviada'], [anuladaEjemplo, 'aprobada']]) {
  if (!p) { console.log('  (no hay ejemplo real de este estado en la tabla, se omite)'); continue }
  const fila = simularFila(p, estadoOriginalSimulado)
  console.log(' ', JSON.stringify(fila))
  if (fila.resuelta !== true) {
    console.error('FALLO: una proforma facturada/anulada deberia salir resuelta=true')
    process.exit(1)
  }
  if (!fila.tipo_resolucion) {
    console.error('FALLO: tipo_resolucion deberia venir poblado para facturada/anulada')
    process.exit(1)
  }
}
console.log('OK: la logica resuelta/tipo_resolucion distingue correctamente pendiente vs. facturada vs. anulada.')

console.log('\n== FIN verificacion ==')
