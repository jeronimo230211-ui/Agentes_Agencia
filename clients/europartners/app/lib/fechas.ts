// Helpers de fecha de negocio compartidos — extraídos del patrón ya probado
// en app/api/revision-atrasadas/route.ts (no se tocó ese archivo: sigue
// usando su propia copia local, consistente con cómo ya vivía antes de
// este archivo). Se centralizan aquí porque los 2 crons de reportes
// (reporte-semanal y reporte-uso-interno) necesitan la misma aritmética de
// "semana de negocio" y no tenía sentido duplicarla dos veces más.
//
// Regla de la agencia: las fechas de negocio se calculan en la zona del
// negocio (America/Bogota), nunca en UTC del servidor de Vercel.
const ZONA_NEGOCIO = 'America/Bogota'

// Convierte cualquier timestamp (o Date) a su fecha calendario 'YYYY-MM-DD'
// EN LA ZONA DEL NEGOCIO. Sin argumento, usa el momento actual.
export function fechaBogota(fecha: string | Date = new Date()): string {
  const d = typeof fecha === 'string' ? new Date(fecha) : fecha
  return new Intl.DateTimeFormat('en-CA', { timeZone: ZONA_NEGOCIO, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
}

// Suma días calendario a una fecha 'YYYY-MM-DD' (ya en zona de negocio).
// Aritmética pura en UTC a partir de los componentes y/m/d -- no reinterpreta
// huso horario sobre el resultado (mismo cuidado documentado en
// revision-atrasadas/route.ts: reformatear por timezone acá sí introduciría
// un corrimiento de 1 día).
export function sumarDias(fechaISO: string, dias: number): string {
  const [y, m, d] = fechaISO.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d) + dias * 86_400_000)
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`
}

// 0=domingo .. 6=sábado, para una fecha 'YYYY-MM-DD' ya en zona de negocio.
function diaSemanaISO(fechaISO: string): number {
  const [y, m, d] = fechaISO.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}

// Rango [lunes, domingo] de la semana de negocio que ya CERRÓ antes de
// `fechaISO` -- si `fechaISO` es un lunes (caso normal: el cron corre los
// lunes 8am Bogotá), devuelve la semana completa inmediatamente anterior
// (la que terminó el domingo de ayer). Si se llama con cualquier otro día
// de la semana, igual devuelve la última semana lunes-domingo ya cerrada.
export function semanaCerradaAntesDe(fechaISO: string): { inicio: string; fin: string } {
  const dow = diaSemanaISO(fechaISO)
  const fin = sumarDias(fechaISO, dow === 0 ? -7 : -dow)
  const inicio = sumarDias(fin, -6)
  return { inicio, fin }
}

// Formato legible para el cliente/equipo, en español (regla de la agencia:
// fechas mostradas al usuario en locale 'es', no 'YYYY-MM-DD' crudo).
export function formatFechaEs(fechaISO: string): string {
  const [y, m, d] = fechaISO.split('-').map(Number)
  return new Intl.DateTimeFormat('es-CO', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' }).format(Date.UTC(y, m - 1, d))
}
