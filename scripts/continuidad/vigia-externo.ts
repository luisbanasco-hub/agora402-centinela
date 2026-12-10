// npm run vigia:afuera — mira desde afuera si lo público de agora402.com se sigue renovando
// (src/continuidad/afuera.ts, docs/CONTINUIDAD-DATOS.md §4.2), y si sale firmado: did.json, la lista firmada,
// la tarjeta A2A, una medición, su puntaje y el state of x402 (fila «firma»). Solo pedidos GET a documentos públicos;
// sin credenciales, sin node_modules y sin nada de Ítaca: es lo que corre el cron de GitHub Actions
// de .github/workflows/vigia-externo.yml (encendido el 8-dic-2026).
//
// La primera línea que imprime es la frase del aviso. Sale con 0 si todo se renueva, con 1 si algo no
// (o el sitio no responde), con 2 si el vigía mismo falló.
//
// Variables (opcionales): VIGIA_EXTERNO_SITIO (https://agora402.com); VIGIA_EXTERNO_CORRIDAS, lo que
// devolvió `gh run list` de este mismo workflow (el yml lo pide con el token de la corrida) y GITHUB_RUN_ID,
// para que el Centinela diga si su propio cron tuvo un hueco de más de 3 h (cuentan las programadas y las disparadas a mano). Sin ellas, esa fila no sale.
import { mirarCronPropio, mirarDesdeAfuera, mirarFirmaDesdeAfuera, RUTAS_FIRMADAS_AFUERA, rutasDeServicioAfuera, servicioDeLaListaAfuera, tablaDeAfuera, type Documento } from '../../src/continuidad/afuera.ts'

const sitio = (process.env.VIGIA_EXTERNO_SITIO || 'https://agora402.com').replace(/\/$/, '')

/** Dos intentos con cinco segundos en el medio: un tropiezo de red no es una alarma. */
async function bajar(ruta: string): Promise<Documento> {
  const url = `${sitio}${ruta}`
  let ultimo: Documento = { url, estado: null, json: null, error: 'sin intentar' }
  for (let intento = 0; intento < 2; intento++) {
    try {
      // 60 s: la lista firmada pesa megas.
      const r = await fetch(url, { signal: AbortSignal.timeout(60_000), headers: { 'user-agent': 'agora402-vigia-externo' } })
      const texto = await r.text()
      let json: unknown = null
      try {
        json = JSON.parse(texto)
      } catch {
        // No es JSON: lo dice la fila «el sitio responde».
      }
      ultimo = { url, estado: r.status, json, texto }
      if (r.status === 200 && json !== null) return ultimo
    } catch (e) {
      ultimo = { url, estado: null, json: null, error: e instanceof Error ? e.message.slice(0, 120) : 'error' }
    }
    if (intento === 0) await new Promise((seguir) => setTimeout(seguir, 5_000))
  }
  return ultimo
}

try {
  const R = RUTAS_FIRMADAS_AFUERA
  const [sellos, estado, pulse, did, lista, tarjeta, estadoX402, estadoX402Firma] = await Promise.all(['/sellos.json', '/v1/estado', '/pulse.json', R.did, R.lista, R.tarjeta, R.estadoX402, R.estadoX402Firma].map(bajar))
  const id = servicioDeLaListaAfuera(lista!)
  const servicio = id ? { id, medicion: await bajar(rutasDeServicioAfuera(id).medicion), puntajes: await bajar(rutasDeServicioAfuera(id).puntajes) } : null
  const ahora = new Date()
  const firma = await mirarFirmaDesdeAfuera({ did: did!, lista: lista!, tarjeta: tarjeta!, estadoX402: estadoX402!, estadoX402Firma: estadoX402Firma!, servicio }, ahora)
  const corridas = process.env.VIGIA_EXTERNO_CORRIDAS
  const cron = corridas === undefined ? undefined : mirarCronPropio(corridas.trim() || null, process.env.GITHUB_RUN_ID, ahora)
  const r = mirarDesdeAfuera({ sellos: sellos!, estado: estado!, pulse: pulse! }, ahora, undefined, cron, firma)
  console.log(r.resumen)
  console.log(`\nvigía de afuera ${ahora.toISOString()} · ${sitio}`)
  console.log(tablaDeAfuera(r.filas))
  process.exitCode = r.alarma ? 1 : 0
} catch (e) {
  console.log(`El vigía de afuera falló y no pudo mirar (${e instanceof Error ? e.message.slice(0, 200) : 'error'}).`)
  process.exitCode = 2
}
