// npm run vigia:afuera — mira desde afuera si lo público de agora402.com se sigue renovando
// (src/continuidad/afuera.ts, docs/CONTINUIDAD-DATOS.md §4.2). Tres pedidos GET a documentos públicos;
// sin credenciales, sin node_modules y sin nada de Ítaca: es lo que corre el cron de GitHub Actions
// de .github/workflows/vigia-externo.yml (encendido el 8-dic-2026).
//
// La primera línea que imprime es la frase del aviso. Sale con 0 si todo se renueva, con 1 si algo no
// (o el sitio no responde), con 2 si el vigía mismo falló.
//
// Variables (opcionales): VIGIA_EXTERNO_SITIO (https://agora402.com); VIGIA_EXTERNO_CORRIDAS, lo que
// devolvió `gh run list` de este mismo workflow (el yml lo pide con el token de la corrida) y GITHUB_RUN_ID,
// para que el Centinela diga si su propio cron tuvo un hueco de más de 2 h. Sin ellas, esa fila no sale.
import { mirarCronPropio, mirarDesdeAfuera, tablaDeAfuera, type Documento } from '../../src/continuidad/afuera.ts'

const sitio = (process.env.VIGIA_EXTERNO_SITIO || 'https://agora402.com').replace(/\/$/, '')

/** Dos intentos con cinco segundos en el medio: un tropiezo de red no es una alarma. */
async function bajar(ruta: string): Promise<Documento> {
  const url = `${sitio}${ruta}`
  let ultimo: Documento = { url, estado: null, json: null, error: 'sin intentar' }
  for (let intento = 0; intento < 2; intento++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(20_000), headers: { 'user-agent': 'agora402-vigia-externo' } })
      const texto = await r.text()
      let json: unknown = null
      try {
        json = JSON.parse(texto)
      } catch {
        // No es JSON: lo dice la fila «el sitio responde».
      }
      ultimo = { url, estado: r.status, json }
      if (r.status === 200 && json !== null) return ultimo
    } catch (e) {
      ultimo = { url, estado: null, json: null, error: e instanceof Error ? e.message.slice(0, 120) : 'error' }
    }
    if (intento === 0) await new Promise((seguir) => setTimeout(seguir, 5_000))
  }
  return ultimo
}

try {
  const [sellos, estado, pulse] = await Promise.all([bajar('/sellos.json'), bajar('/v1/estado'), bajar('/pulse.json')])
  const ahora = new Date()
  const corridas = process.env.VIGIA_EXTERNO_CORRIDAS
  const cron = corridas === undefined ? undefined : mirarCronPropio(corridas.trim() || null, process.env.GITHUB_RUN_ID, ahora)
  const r = mirarDesdeAfuera({ sellos, estado, pulse }, ahora, undefined, cron)
  console.log(r.resumen)
  console.log(`\nvigía de afuera ${ahora.toISOString()} · ${sitio}`)
  console.log(tablaDeAfuera(r.filas))
  process.exitCode = r.alarma ? 1 : 0
} catch (e) {
  console.log(`El vigía de afuera falló y no pudo mirar (${e instanceof Error ? e.message.slice(0, 200) : 'error'}).`)
  process.exitCode = 2
}
