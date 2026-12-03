// Detecta si un insert/update de Supabase falló porque le mandamos una
// columna que todavía no existe -- caso real de este repo: la migración 034
// (actualizado_por en despachos/usuarios) queda escrita y commiteada antes de
// que Jero la corra a mano en el SQL Editor, así que puede haber una ventana
// donde el código nuevo ya está en producción pero la columna todavía no.
//
// Permite reintentar la misma operación SIN el campo de actor en vez de
// tumbar por completo el guardado -- regla de la agencia: un dato "nice to
// have" (quién hizo el cambio, para auditoría) nunca puede bloquear la
// operación principal (crear/editar el despacho).
//
// Postgres devuelve 42703 (undefined_column) cuando el insert/update referencia
// una columna inexistente; se revisa también el texto del mensaje porque
// distintas versiones de PostgREST lo envuelven distinto (ej. "schema cache").
export function esColumnaInexistente(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false
  if (error.code === '42703') return true
  const msg = (error.message || '').toLowerCase()
  return msg.includes('column') && (msg.includes('does not exist') || msg.includes('schema cache'))
}
