import { createServerComponentClient } from '@supabase/auth-helpers-nextjs'
import { createClient } from '@supabase/supabase-js'
import { cookies } from 'next/headers'

// Para Server Components y API Routes con sesión de usuario
export function createServerClient() {
  return createServerComponentClient({ cookies })
}

// Para operaciones que requieren permisos de servicio (bypass RLS)
export function createAdminClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  )
}

// Regla de datos de la agencia: PostgREST no garantiza traer más filas que su
// límite configurado en una sola llamada -- una consulta "todos" que devuelve
// justo 1000 filas puede estar truncada sin que nadie lo note. `query` recibe
// el rango (desde/hasta, ambos inclusive, iguales a los que espera
// `.range()`) y debe devolver esa página; este helper pagina de 1000 en 1000
// hasta agotar los resultados. Lanza si cualquier página falla -- nunca traga
// el error de la BD (regla de datos #1).
export async function fetchAllRows<T>(
  query: (desde: number, hasta: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>
): Promise<T[]> {
  const LOTE = 1000
  const filas: T[] = []
  let desde = 0
  for (;;) {
    const { data, error } = await query(desde, desde + LOTE - 1)
    if (error) throw new Error(error.message)
    if (!data || data.length === 0) break
    filas.push(...data)
    if (data.length < LOTE) break
    desde += LOTE
  }
  return filas
}
