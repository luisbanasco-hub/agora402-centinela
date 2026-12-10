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
//
// La firma (9-dic-2026): además mira que lo publicado salga firmado y que la firma verifique con la llave de
// /.well-known/did.json — la lista firmada, la tarjeta A2A, una medición, su puntaje y el state of x402 —, y
// que /v1/lista-firmada no conteste ≥ 400. Del 8-dic 06:20 al 9-dic salió todo sin firma y la lista contestó
// 500, y nadie lo marcó. La verificación está escrita acá de nuevo (JCS, Ed25519 con WebCrypto, Merkle de
// RFC 9162) sin importar nada, ni siquiera de Node: solo `crypto.subtle` y `Buffer`, que son globales.
// Las pruebas la comparan con la del repo.

const HORA = 3_600_000;

/** Lo que devolvió un pedido: el código, el JSON si lo era, o por qué no se pudo. */
export interface Documento {
  url: string;
  estado: number | null;
  json: unknown;
  error?: string;
  /** El cuerpo tal cual (hace falta para comparar el SHA-256 de un archivo firmado). */
  texto?: string;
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
  /** La fila de la firma (`mirarFirmaDesdeAfuera`): sin firma, firma inválida o la lista ≥ 400 es alarma. */
  firma?: FilaAfuera,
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
  if (firma) filas.push(firma);
  if (cron) filas.push(cron);

  const falta = (f: FilaAfuera) => f.ok === false;
  let resumen = "Agora402 al día: lo público se renueva.";
  if (caidos.length > 0)
    resumen = `agora402.com no responde bien (${caidos.length} de 3 documentos): desde afuera no se puede saber si Ítaca mide.`;
  else if (firma && falta(firma))
    resumen = `Lo publicado en agora402.com no se puede comprobar: ${firma.encontro}. Sin firma, nadie de afuera puede comprobar que lo dijimos nosotros.`;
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

// --- la firma de lo publicado ---------------------------------------------------------------------

/** Lo que se baja para la fila de la firma (las del servicio, con `rutasDeServicioAfuera`). */
export const RUTAS_FIRMADAS_AFUERA = {
  did: "/.well-known/did.json",
  lista: "/v1/lista-firmada",
  tarjeta: "/.well-known/agent-card.json",
  estadoX402: "/state-of-x402.json",
  estadoX402Firma: "/state-of-x402.sig.json",
} as const;

/** La medición y el fragmento de puntajes de un servicio (el fragmento: la letra después de `srv_`). */
export const rutasDeServicioAfuera = (id: string) => ({
  medicion: `/v1/servicios/${encodeURIComponent(id)}/medicion`,
  puntajes: `/plaza/puntajes/${/^srv_([a-z2-7])/.exec(id)?.[1] ?? "_"}.json`,
});

export interface FirmadoAfuera {
  did: Documento;
  lista: Documento;
  tarjeta: Documento;
  estadoX402: Documento;
  estadoX402Firma: Documento;
  /** El servicio de la primera fila de la lista, con su medición y sus puntajes; null si no hubo lista. */
  servicio: { id: string; medicion: Documento; puntajes: Documento } | null;
}

/** El `servicio_id` de la primera fila de la lista bajada, o null. */
export function servicioDeLaListaAfuera(lista: Documento): string | null {
  const f = objeto(lista.json)?.filas;
  const id = Array.isArray(f) ? objeto(f[0])?.servicio_id : null;
  return typeof id === "string" ? id : null;
}

/** JCS (RFC 8785): claves en orden de unidades UTF-16, sin espacios; números y textos como ES6. */
export function jcs(v: unknown): string {
  if (v === null || typeof v === "boolean" || typeof v === "string")
    return JSON.stringify(v);
  if (typeof v === "number") {
    if (!Number.isFinite(v)) throw new Error("número no finito");
    return JSON.stringify(v);
  }
  if (Array.isArray(v)) return `[${v.map(jcs).join(",")}]`;
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    const claves = Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort();
    return `{${claves.map((k) => `${JSON.stringify(k)}:${jcs(o[k])}`).join(",")}}`;
  }
  throw new Error("valor no JSON");
}

const B64URL = /^[A-Za-z0-9_-]*$/;
const aB64url = (t: string) => Buffer.from(t, "utf8").toString("base64url");
const sha256 = async (d: string | Uint8Array): Promise<Uint8Array> =>
  new Uint8Array(
    await crypto.subtle.digest(
      "SHA-256",
      typeof d === "string" ? new TextEncoder().encode(d) : new Uint8Array(d),
    ),
  );
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");

/** Las llaves Ed25519 de did.json que sirven para afirmar (`assertionMethod`): kid → x (base64url). */
export function llavesDeDid(doc: unknown): Map<string, string> {
  const d = objeto(doc);
  const afirman = new Set(
    Array.isArray(d?.assertionMethod) ? d!.assertionMethod : [],
  );
  const llaves = new Map<string, string>();
  for (const m of Array.isArray(d?.verificationMethod)
    ? d!.verificationMethod
    : []) {
    const v = objeto(m);
    const j = objeto(v?.publicKeyJwk);
    if (
      typeof v?.id === "string" &&
      afirman.has(v.id) &&
      j?.kty === "OKP" &&
      j.crv === "Ed25519" &&
      typeof j.x === "string" &&
      j.d === undefined
    )
      llaves.set(v.id, j.x);
  }
  return llaves;
}

async function ed25519(
  x: string,
  firma: string,
  datos: string,
): Promise<boolean> {
  try {
    const k = await crypto.subtle.importKey(
      "jwk",
      { kty: "OKP", crv: "Ed25519", x },
      { name: "Ed25519" },
      false,
      ["verify"],
    );
    return await crypto.subtle.verify(
      { name: "Ed25519" },
      k,
      new Uint8Array(Buffer.from(firma, "base64url")),
      new TextEncoder().encode(datos),
    );
  } catch {
    return false;
  }
}

/** Un JWS compacto (cabecera.carga.firma) EdDSA con un kid de did.json: su carga, o por qué no verifica. */
export async function verificarJwsAfuera(
  compacto: unknown,
  llaves: Map<string, string>,
): Promise<{ carga: Record<string, unknown>; kid: string } | { motivo: string }> {
  const partes = typeof compacto === "string" ? compacto.split(".") : [];
  if (partes.length !== 3 || !partes.every((p) => B64URL.test(p)))
    return { motivo: "no es un JWS compacto" };
  let cabecera: Record<string, unknown> | null;
  let carga: Record<string, unknown> | null;
  try {
    cabecera = objeto(JSON.parse(Buffer.from(partes[0]!, "base64url").toString("utf8")));
    carga = objeto(JSON.parse(Buffer.from(partes[1]!, "base64url").toString("utf8")));
  } catch {
    return { motivo: "cabecera o carga ilegibles" };
  }
  if (!cabecera || !carga) return { motivo: "cabecera o carga no son objetos" };
  if (cabecera.alg !== "EdDSA") return { motivo: `alg ${String(cabecera.alg)}` };
  const x = typeof cabecera.kid === "string" ? llaves.get(cabecera.kid) : undefined;
  if (!x) return { motivo: `kid ${String(cabecera.kid)} no está en did.json` };
  if (!(await ed25519(x, partes[2]!, `${partes[0]}.${partes[1]}`)))
    return { motivo: "la firma Ed25519 no verifica con la llave de did.json" };
  return { carga, kid: cabecera.kid as string };
}

/** Raíz Merkle (RFC 9162) de los hashes de las filas: hoja = SHA-256(0x00 ‖ hash), nodo = SHA-256(0x01 ‖ i ‖ d). */
export async function raizMerkleAfuera(
  hashes: readonly Uint8Array[],
): Promise<string> {
  const mth = async (h: readonly Uint8Array[]): Promise<Uint8Array> => {
    if (h.length === 0) return sha256(new Uint8Array(0));
    if (h.length === 1) return sha256(Buffer.concat([Buffer.of(0), h[0]!]));
    let k = 1;
    while (k * 2 < h.length) k *= 2;
    return sha256(
      Buffer.concat([Buffer.of(1), await mth(h.slice(0, k)), await mth(h.slice(k))]),
    );
  };
  return hex(await mth(hashes));
}

/**
 * La fila de la firma: cada documento firmado verifica con la llave de did.json, y /v1/lista-firmada
 * contesta < 400. Un documento que no respondió (red) no dice nada: la fila queda sin dato si no hay otra falta.
 */
export async function mirarFirmaDesdeAfuera(
  d: FirmadoAfuera,
  ahora: Date,
): Promise<FilaAfuera> {
  const que = "firma";
  const esperaba = "lo publicado firmado con la llave de did.json; /v1/lista-firmada < 400";
  const faltas: string[] = [];
  const sinDato: string[] = [];
  const bien: string[] = [];
  const leido = (x: Documento, nombre: string): Record<string, unknown> | null => {
    if (x.estado === null) sinDato.push(`${nombre}: ${x.error ?? "sin respuesta"}`);
    else if (x.estado >= 400) faltas.push(`${nombre} respondió ${x.estado}`);
    else if (objeto(x.json) === null) faltas.push(`${nombre} no es JSON`);
    else return objeto(x.json);
    return null;
  };
  const did = leido(d.did, "did.json");
  const llaves = llavesDeDid(did);
  if (did && llaves.size === 0) faltas.push("did.json no publica ninguna llave Ed25519");
  const lista = leido(d.lista, "/v1/lista-firmada");
  if (llaves.size > 0) {
    // 1. La lista: firmada, verifica, vigente, y las filas dan la raíz firmada.
    if (lista) {
      const sobre = objeto(lista.lista);
      if (lista.firmada !== true || !sobre)
        faltas.push(`la lista sale sin firma${typeof lista.motivo === "string" ? ` (${lista.motivo})` : ""}`);
      else {
        const v = await verificarJwsAfuera(sobre.signature, llaves);
        const filas = Array.isArray(lista.filas) ? lista.filas : null;
        if ("motivo" in v) faltas.push(`lista: ${v.motivo}`);
        else if (typeof v.carga.validUntil !== "number" || v.carga.validUntil * 1000 < ahora.getTime())
          faltas.push(`lista vencida (validUntil ${String(v.carga.validUntil)})`);
        else if (!filas || filas.length !== v.carga.filas || (await raizMerkleAfuera(await Promise.all(filas.map((f) => sha256(jcs(f)))))) !== v.carga.raiz)
          faltas.push("lista: las filas no dan la raíz firmada");
        else bien.push(`lista (${filas.length} filas)`);
      }
    }
    // 2. La tarjeta A2A: alguna de sus firmas, sobre la tarjeta sin `signatures`.
    const tarjeta = leido(d.tarjeta, "tarjeta A2A");
    if (tarjeta) {
      const firmas = Array.isArray(tarjeta.signatures) ? tarjeta.signatures : [];
      const { signatures: _s, ...cuerpo } = tarjeta;
      let ok = false;
      for (const f of firmas) {
        const o = objeto(f);
        if (typeof o?.protected !== "string" || typeof o.signature !== "string") continue;
        const v = await verificarJwsAfuera(`${o.protected}.${aB64url(jcs(cuerpo))}.${o.signature}`, llaves);
        if (!("motivo" in v)) ok = true;
      }
      if (firmas.length === 0) faltas.push("tarjeta A2A sin firma");
      else if (!ok) faltas.push("tarjeta A2A: ninguna firma verifica con la llave de did.json");
      else bien.push("tarjeta A2A");
    }
    // 3 y 4. La medición de un servicio de la lista y su puntaje.
    if (d.servicio) {
      const { id } = d.servicio;
      const med = leido(d.servicio.medicion, `medición de ${id}`);
      if (med) {
        const v = med.firma ? await verificarJwsAfuera(objeto(med.firma)?.signature, llaves) : null;
        if (!v) faltas.push(`medición de ${id} sin firma`);
        else if ("motivo" in v) faltas.push(`medición de ${id}: ${v.motivo}`);
        else if (jcs(v.carga) !== jcs(med.registro)) faltas.push(`medición de ${id}: la firma no cubre el registro`);
        else bien.push("medición");
      }
      if (d.servicio.puntajes.estado !== 404) {
        const pun = leido(d.servicio.puntajes, `puntajes de ${id}`);
        const servicios = objeto(pun?.servicios) ?? {};
        const de = id in servicios ? id : Object.keys(servicios)[0];
        const g = de ? objeto(servicios[de]) : null;
        if (pun && g) {
          const v = typeof pun.kid === "string" && typeof g.firma === "string"
            ? await verificarJwsAfuera(`${aB64url(jcs({ alg: "EdDSA", kid: pun.kid }))}.${aB64url(jcs(g.explicacion))}.${g.firma}`, llaves)
            : null;
          if (!v) faltas.push(`puntaje de ${de} sin firma`);
          else if ("motivo" in v) faltas.push(`puntaje de ${de}: ${v.motivo}`);
          else bien.push("puntaje");
        }
      }
    }
    // 5. «The state of x402»: JWS separado cuya carga lleva el SHA-256 del JSON publicado.
    const sig = leido(d.estadoX402Firma, "state-of-x402.sig.json");
    const ex = leido(d.estadoX402, "state-of-x402.json");
    if (sig && ex) {
      const f = objeto(sig.firma);
      const v = sig.firmada === true && f && typeof f.kid === "string" && typeof f.firma === "string"
        ? await verificarJwsAfuera(`${aB64url(jcs({ alg: "EdDSA", kid: f.kid }))}.${aB64url(jcs(sig.carga))}.${f.firma}`, llaves)
        : null;
      if (!v) faltas.push(`state of x402 sin firma${typeof sig.motivo === "string" ? ` (${sig.motivo})` : ""}`);
      else if ("motivo" in v) faltas.push(`state of x402: ${v.motivo}`);
      else if (objeto(objeto(v.carga)?.archivos)?.[RUTAS_FIRMADAS_AFUERA.estadoX402] !== hex(await sha256(d.estadoX402.texto ?? "")))
        faltas.push("state of x402: el SHA-256 del JSON publicado no es el firmado");
      else bien.push("state of x402");
    }
  }
  if (faltas.length > 0) return { que, esperaba, encontro: faltas.join("; "), ok: false };
  if (sinDato.length > 0) return { que, esperaba, encontro: `no pude leer ${sinDato.join("; ")}`, ok: null };
  return { que, esperaba, encontro: `verifican: ${bien.join(", ")}`, ok: true };
}

/**
 * El Centinela corre dos veces por hora (:41 y :11), pero GitHub dispara los cron de forma irregular (10-dic-2026:
 * huecos de 5,2 h). Más de esto entre su corrida anterior y esta es un hueco que hay que decir. 3 h y no 2: con
 * Ítaca andando, su vigía dispara una corrida a mano a las 2 h sin ninguna (src/vigia/centinela.ts), así que un
 * hueco de más de 3 h es uno que ni el cron ni Ítaca taparon.
 */
export const CRON_MAX_H = 3;

/** Las corridas que cuentan: las del cron y las disparadas a mano (por el vigía de Ítaca o por una persona). */
export const EVENTOS_DEL_CRON: readonly string[] = ["schedule", "workflow_dispatch"];

/**
 * El Centinela se mira a sí mismo: ¿corrió hace poco? `salida` es lo que devolvió
 * `gh run list --workflow centinela.yml --limit 10 --json databaseId,createdAt,event` con el token de
 * la corrida (o null si no se pudo preguntar); `estaCorrida`, el GITHUB_RUN_ID, para no contarse a sí
 * mismo. Cuenta tanto `schedule` como `workflow_dispatch`; una corrida sin `event` (la pregunta vieja, que
 * filtraba con `--event schedule`) cuenta como del cron. Si entre la corrida anterior y ahora pasaron más de
 * `maxH` horas, nadie miraba desde afuera, y eso se dice.
 *
 * La regla dura: con Ítaca apagada nadie dispara a mano, el cron de GitHub es la única fuente de corridas y un
 * hueco de más de `maxH` sigue fallando. Las corridas a mano solo tapan huecos mientras Ítaca anda.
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
  const esperaba = `la corrida anterior (programada o a mano) a ≤ ${horas(maxH)}`;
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
    .filter((c) => EVENTOS_DEL_CRON.includes(String(c!.event ?? "schedule")))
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
