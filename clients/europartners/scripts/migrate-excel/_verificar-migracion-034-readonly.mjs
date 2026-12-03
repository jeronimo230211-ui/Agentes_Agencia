/**
 * VERIFICACIÓN DE SOLO LECTURA de la migración 034 ya corrida en producción.
 * No hace ningún insert/update/delete -- solo SELECT, igual que los demás
 * scripts *-readonly de esta carpeta.
 *
 * Uso: node _verificar-migracion-034-readonly.mjs
 */
import { createClient } from '@supabase/supabase-js'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const envPath = path.join(__dirname, '..', '..', 'app', '.env.local')
const env = Object.fromEntries(
  fs.readFileSync(envPath, 'utf8').split('\n').filter(l => l.includes('='))
    .map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()] })
)
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_KEY)

let fallas = 0
function ok(msg) { console.log(`  OK  ${msg}`) }
function fail(msg) { console.log(`  FALLA  ${msg}`); fallas++ }

async function main() {
  console.log('\n=== 1) Tabla accesos_usuario existe ===')
  {
    const { data, error } = await admin.from('accesos_usuario').select('id, usuario_id, dia').order('dia', { ascending: false }).limit(5)
    if (error) fail(`select accesos_usuario: ${error.message}`)
    else ok(`accesos_usuario responde -- ${data.length} fila(s) existentes (puede ser 0, tabla nueva)`)
  }

  console.log('\n=== 2) Columna despachos.actualizado_por existe ===')
  {
    const { data, error } = await admin.from('despachos').select('id, actualizado_por, updated_at').order('updated_at', { ascending: false }).limit(3)
    if (error) fail(`select despachos.actualizado_por: ${error.message}`)
    else ok(`despachos.actualizado_por responde -- últimos 3: ${JSON.stringify(data.map(d => ({ id: d.id, actualizado_por: d.actualizado_por })))}`)
  }

  console.log('\n=== 3) Columna usuarios.actualizado_por existe ===')
  {
    const { data, error } = await admin.from('usuarios').select('id, actualizado_por').limit(3)
    if (error) fail(`select usuarios.actualizado_por: ${error.message}`)
    else ok(`usuarios.actualizado_por responde -- ${data.length} fila(s) leídas`)
  }

  console.log('\n=== 4) Vista actividad_interna_v responde ===')
  {
    const { data, error } = await admin.from('actividad_interna_v').select('*')
    if (error) fail(`select actividad_interna_v: ${error.message}`)
    else {
      ok(`actividad_interna_v devolvió ${data.length} fila(s)`)
      for (const row of data) {
        console.log(`    - ${row.nombre} (${row.rol}): ultimo_acceso=${row.ultimo_acceso}, dias_activos_30d=${row.dias_activos_30d}, proformas_creadas_30d=${row.proformas_creadas_30d}, cambios_despachos_total=${row.cambios_despachos_total}`)
      }
    }
  }

  console.log('\n=== 5) auditoria_eventos ya tiene eventos de despachos/usuarios (de la vida normal de la app, no de prueba) ===')
  {
    const { data, error } = await admin
      .from('auditoria_eventos').select('tabla_afectada, accion, usuario_id, created_at')
      .in('tabla_afectada', ['despachos', 'usuarios'])
      .order('created_at', { ascending: false }).limit(5)
    if (error) fail(`select auditoria_eventos: ${error.message}`)
    else ok(`${data.length} evento(s) recientes de despachos/usuarios: ${JSON.stringify(data)}`)
  }

  console.log(`\n=== Resultado: ${fallas === 0 ? 'TODO OK (solo lectura)' : `${fallas} falla(s)`} ===\n`)
  process.exit(fallas === 0 ? 0 : 1)
}

main()
