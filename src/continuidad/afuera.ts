// El vigía de afuera (docs/CONTINUIDAD-DATOS.md §4.2): lo que se puede saber de Ítaca sin entrar a Ítaca.
//
// Lee tres documentos públicos de agora402.com y dice si se siguen renovando. No usa ninguna credencial
// y no importa nada del repo: corre con Node solo, en cualquier máquina (GitHub Actions, Troya, un VPS).
//
// Límite que hay que tener presente: desde afuera no se distingue «Ítaca no midió» de «Ítaca midió y no
// pudo publicar». Lo que se ve es que lo público no se renovó; por eso el aviso dice eso y no otra cosa.
// Y lo público se renueva cuando el sondeo despliega (cuatro veces por día, ~1 h 45 después del turno):
// con solo esto, una caída se ve entre 3 y 9 horas después. Para verla antes hace falta un latido por
// hora (§3.1 del documento).

const HORA = 3_600_000;

/** Lo que devolvió un pedido: el código, el JSON si lo era, o por qué no se pudo. */
export interface Documento {
  url: string;
  estado: number | null;
  json: unknown;
  error?: string;
}

export interface Umbrales {
  /** Edad máxima de la última corrida sellada publicada (turno cada 6 h + ~2,5 h para publicar + 1 h). */
  sondeoMaxH: number;
  /** Edad máxima de `datos_al` de /v1/estado (se arma al terminar cada sondeo). */
  datosMaxH: number;
  /** Edad máxima de lo último cubierto por los cobros por hora en /pulse.json. */
  cobrosMaxH: number;
  /** Edad máxima de la última ronda de compras de prueba (diaria; se publica ~3 h después). */
  comprasMaxH: number;
}
export const UMBRALES: Umbrales = {
  sondeoMaxH: 9.5,
  datosMaxH: 9.5,
  cobrosMaxH: 12,
  comprasMaxH: 31,
};

export interface FilaAfuera {
  que: string;
  esperaba: string;
  encontro: string;
  /** null: no se puede saber (el documento no trae el dato). */
  ok: boolean | null;
}

const objeto = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
const fecha = (v: unknown): Date | null => {
  if (typeof v !== "string") return null;
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : new Date(t);
};
/** `c-20261208T092007Z` → cuándo empezó la corrida. */
export function inicioDeCorrida(id: unknown): Date | null {
  if (typeof id !== "string") return null;
  const m = /^[a-z]-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z/.exec(id);
  return m ? fecha(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z`) : null;
}
const horas = (n: number) =>
  n < 48 ? `${n.toFixed(1).replace(".", ",")} h` : `${Math.round(n / 24)} días`;

function fila(
  que: string,
  esperaba: string,
  cuando: Date | null,
  maxH: number,
  ahora: Date,
  sinDato: string,
): FilaAfuera {
  if (cuando === null) return { que, esperaba, encontro: sinDato, ok: null };
  const edad = (ahora.getTime() - cuando.getTime()) / HORA;
  return {
    que,
    esperaba,
    encontro: `${cuando.toISOString().slice(0, 16)}Z, hace ${horas(Math.max(0, edad))}`,
    ok: edad <= maxH,
  };
}

/**
 * Mira los tres documentos. `alarma` es true si alguno no respondió o si algo que tenía que renovarse
 * no se renovó. La primera línea del resumen es la que va al teléfono: una frase, sin jerga.
 */
export function mirarDesdeAfuera(
  d: { sellos: Documento; estado: Documento; pulse: Documento },
  ahora: Date,
  u: Umbrales = UMBRALES,
  /** La fila de su propio cron (`mirarCronPropio`): si hubo un hueco, también es alarma. */
  cron?: FilaAfuera,
): { filas: FilaAfuera[]; alarma: boolean; resumen: string } {
  const filas: FilaAfuera[] = [];
  const caidos = [d.sellos, d.estado, d.pulse].filter(
    (x) => x.estado !== 200 || objeto(x.json) === null,
  );
  filas.push({
    que: "el sitio responde",
    esperaba: "los tres documentos con 200 y JSON",
    encontro:
      caidos.length === 0
        ? "los tres"
        : caidos
            .map(
              (x) =>
                `${x.url}: ${x.error ?? (x.estado === 200 ? "no es JSON" : `respondió ${x.estado ?? "nada"}`)}`,
            )
            .join("; "),
    ok: caidos.length === 0,
  });

  const corridas = objeto(d.sellos.json)?.corridas;
  const ultimaCorrida = (Array.isArray(corridas) ? corridas : [])
    .map((c) => inicioDeCorrida(objeto(c)?.corrida))
    .filter((x): x is Date => x !== null)
    .sort((a, b) => a.getTime() - b.getTime())
    .at(-1);
  const sondeo = fila(
    "sondeo publicado",
    `una corrida sellada nueva cada 6 h (la última, a ≤ ${horas(u.sondeoMaxH)})`,
    ultimaCorrida ?? null,
    u.sondeoMaxH,
    ahora,
    "sellos.json no trae corridas",
  );
  const estado = objeto(d.estado.json);
  const datos = fila(
    "datos publicados",
    `datos_al a ≤ ${horas(u.datosMaxH)}`,
    fecha(estado?.datos_al),
    u.datosMaxH,
    ahora,
    "/v1/estado no trae datos_al",
  );
  const cobertura = objeto(objeto(d.pulse.json)?.pagos)?.cobertura;
  const cobros = fila(
    "cobros por hora",
    `cubierto hasta hace ≤ ${horas(u.cobrosMaxH)}`,
    fecha(objeto(Array.isArray(cobertura) ? cobertura.at(-1) : null)?.hasta),
    u.cobrosMaxH,
    ahora,
    "/pulse.json no trae cobertura",
  );
  const compras = objeto(estado?.compras_de_prueba);
  const ronda =
    compras?.diaria === true
      ? fila(
          "compras de prueba",
          `una ronda por día (la última, a ≤ ${horas(u.comprasMaxH)})`,
          fecha(compras.ultima_ronda),
          u.comprasMaxH,
          ahora,
          "/v1/estado no trae la última ronda",
        )
      : {
          que: "compras de prueba",
          esperaba: "una ronda por día",
          encontro: "el sitio no las anuncia como diarias",
          ok: null,
        };
  // Un documento que no respondió no dice nada de Ítaca: sus filas quedan sin dato, no en falta.
  filas.push(sondeo, datos, cobros, ronda);
  if (cron) filas.push(cron);

  const falta = (f: FilaAfuera) => f.ok === false;
  let resumen = "Agora402 al día: lo público se renueva.";
  if (caidos.length > 0)
    resumen = `agora402.com no responde bien (${caidos.length} de 3 documentos): desde afuera no se puede saber si Ítaca mide.`;
  else if (falta(sondeo) || falta(datos))
    resumen = `Ítaca no publica: la última corrida publicada es de ${sondeo.encontro}. O no está midiendo o no puede desplegar; cada 6 h así es un turno de sondeo que no vuelve.`;
  else if (falta(cobros))
    resumen = `Los cobros por hora están frenados: lo último cubierto es de ${cobros.encontro}. Se recuperan, pero algo quedó colgado en Ítaca.`;
  else if (falta(ronda))
    resumen = `La ronda de compras de prueba de hoy no salió publicada (la última: ${ronda.encontro}). Se puede correr tarde hasta las 21:00 de Argentina; después el día se pierde.`;
  else if (cron && falta(cron))
    resumen = `El Centinela estuvo apagado: ${cron.encontro}. Ahora volvió y lo público está al día, pero en ese hueco nadie miraba desde afuera.`;
  return { filas, alarma: filas.some(falta), resumen };
}

/** El Centinela corre cada hora: más de esto entre dos corridas programadas es un hueco que hay que decir. */
export const CRON_MAX_H = 2;

/**
 * El Centinela se mira a sí mismo: ¿su cron corrió en la hora anterior? `salida` es lo que devolvió
 * `gh run list --workflow vigia-externo.yml --event schedule --json databaseId,createdAt` con el token de
 * la corrida (o null si no se pudo preguntar); `estaCorrida`, el GITHUB_RUN_ID, para no contarse a sí
 * mismo. Si entre la corrida anterior programada y ahora pasaron más de `maxH` horas, el cron estuvo
 * apagado o GitHub se lo salteó: nadie miraba desde afuera, y eso se dice.
 *
 * Desde adentro no se puede ver que el Centinela está apagado (si está apagado no corre): esto ve el
 * hueco cuando vuelve. Que se vea mientras dura lo hace el vigía de Ítaca (src/vigia/centinela.ts).
 */
export function mirarCronPropio(
  salida: string | null,
  estaCorrida: string | undefined,
  ahora: Date,
  maxH: number = CRON_MAX_H,
): FilaAfuera {
  const que = "su propio cron";
  const esperaba = `la corrida programada anterior a ≤ ${horas(maxH)}`;
  let lista: unknown;
  try {
    lista = salida === null ? null : JSON.parse(salida);
  } catch {
    lista = null;
  }
  if (!Array.isArray(lista))
    return {
      que,
      esperaba,
      encontro: `no pude preguntar a GitHub${salida ? ` (${salida.split("\n")[0]!.slice(0, 120)})` : ""}`,
      ok: null,
    };
  const anterior = lista
    .map((c) => objeto(c))
    .filter((c) => c !== null && String(c.databaseId) !== String(estaCorrida))
    .map((c) => fecha(c!.createdAt))
    .filter((x): x is Date => x !== null && x.getTime() <= ahora.getTime())
    .sort((a, b) => b.getTime() - a.getTime())[0];
  if (!anterior)
    return { que, esperaba, encontro: "no hay corrida programada anterior", ok: null };
  const hueco = (ahora.getTime() - anterior.getTime()) / HORA;
  const desde = `${anterior.toISOString().slice(0, 16)}Z`;
  return hueco <= maxH
    ? { que, esperaba, encontro: `la anterior empezó ${desde}, hace ${horas(hueco)}`, ok: true }
    : {
        que,
        esperaba,
        encontro: `entre ${desde} y ${ahora.toISOString().slice(0, 16)}Z no corrió (hueco de ${horas(hueco)})`,
        ok: false,
      };
}

/** La tabla que se imprime (y el cuerpo del aviso). */
export function tablaDeAfuera(filas: readonly FilaAfuera[]): string {
  const ancho = (k: "que" | "esperaba") =>
    Math.max(...filas.map((f) => f[k].length));
  return filas
    .map(
      (f) =>
        `${f.ok === false ? "FALTA" : f.ok === null ? "—    " : "ok   "} ${f.que.padEnd(ancho("que"))}  ${f.esperaba.padEnd(ancho("esperaba"))}  ${f.encontro}`,
    )
    .join("\n");
}
