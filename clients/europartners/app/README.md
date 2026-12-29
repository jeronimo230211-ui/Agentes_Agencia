# Europartners — App interna

Next.js 14 + Supabase. Catálogo, proformas, fichas técnicas y reportes operativos para Europartners (Panamá).

## Desarrollo local

```bash
npm install
npm run dev
```

Abre [http://localhost:3000](http://localhost:3000).

## Despliegue

Conectado a Vercel (team `europartners-global`, proyecto `europartners-demo`) vía integración Git: cada push a `master` despliega a producción, cada rama/PR genera un preview deployment protegido (requiere login de Vercel). Root Directory del proyecto en Vercel: `clients/europartners/app`.

Dominio objetivo: `egispty.com` (pendiente de apuntar DNS hacia Vercel — ver `PROJECT.md`).
