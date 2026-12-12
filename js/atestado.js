// Lê os dados de um atestado médico (qualquer modelo) e faz as conferências possíveis só com o
// próprio documento: datas, dias por número x por extenso, CRM, clínica, CID consta ou não etc.
//
// O que depende de fonte externa (CRM ativo no CFM, clínica no Google/CNES, assinatura digital no
// ITI) NÃO é feito aqui: o portal do CFM pede CAPTCHA e os sites não aceitam consulta direta do
// navegador. Esses campos saem como "Conferir" e o RH confere pelos links. Por isso o status
// automático nunca é 🟢: no máximo 🟡 (falta a conferência externa) ou 🔴 (indício no próprio papel).
//
// Regra da empresa: o código CID e o diagnóstico NUNCA são guardados nem exportados. Só "consta?".

import { normalizar, extrairColaborador, extrairData } from "./classificador.js";

export const STATUS = { verde: "🟢 VERIFICADO", amarelo: "🟡 SUSPEITO", vermelho: "🔴 INDÍCIO DE FALSO" };
export const LINK_CFM = "https://portal.cfm.org.br/busca-medicos/";
export const LINK_CNES = "https://cnes.datasus.gov.br/";
export const LINK_ITI = "https://validar.iti.gov.br/";

const UFS = new Set("ac al ap am ba ce df es go ma mt ms mg pa pb pr pe pi rj rn rs ro rr sc sp se to".split(" "));
const MESES = { janeiro: 1, fevereiro: 2, marco: 3, abril: 4, maio: 5, junho: 6, julho: 7, agosto: 8, setembro: 9, outubro: 10, novembro: 11, dezembro: 12 };

// ------------------------------------------------------------------ números por extenso

const UNIDADES = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9,
  dez: 10, onze: 11, doze: 12, treze: 13, quatorze: 14, catorze: 14, quinze: 15, dezesseis: 16, dezessete: 17,
  dezoito: 18, dezenove: 19 };
const DEZENAS = { vinte: 20, trinta: 30, quarenta: 40, cinquenta: 50, sessenta: 60, setenta: 70, oitenta: 80, noventa: 90 };
const PALAVRA_NUMERO = [...Object.keys(DEZENAS), ...Object.keys(UNIDADES)].join("|");
const EXTENSO_RE = String.raw`(?:(?:${PALAVRA_NUMERO})(?:\s+e\s+(?:${PALAVRA_NUMERO}))?)`;

/** "vinte e um" -> 21; "" ou desconhecido -> null. */
export function porExtenso(texto) {
  const partes = texto.trim().split(/\s+e\s+|\s+/).filter(Boolean);
  if (!partes.length) return null;
  let total = 0;
  for (const p of partes) {
    if (p in DEZENAS) total += DEZENAS[p];
    else if (p in UNIDADES) total += UNIDADES[p];
    else return null;
  }
  return total;
}

// ------------------------------------------------------------------ datas

const paraData = (s) => { const [d, m, a] = s.split("/").map(Number); return new Date(a, m - 1, d); };
const paraTexto = (dt) => `${String(dt.getDate()).padStart(2, "0")}/${String(dt.getMonth() + 1).padStart(2, "0")}/${dt.getFullYear()}`;
const somarDias = (s, n) => { const dt = paraData(s); dt.setDate(dt.getDate() + n); return paraTexto(dt); };
const diferencaDias = (a, b) => Math.round((paraData(b) - paraData(a)) / 86400000); // b - a

/** Formata dia/mês/ano válidos em dd/mm/aaaa, ou "". */
function formatar(d, m, a) {
  d = Number(d); m = Number(m);
  if (!(d >= 1 && d <= 31 && m >= 1 && m <= 12)) return "";
  const ano = String(a).length === 2 ? "20" + a : String(a);
  const dt = new Date(Number(ano), m - 1, d);
  if (dt.getDate() !== d) return ""; // 31/02 e afins
  return paraTexto(dt);
}

const DATA = String.raw`(\d{1,2})\s?[/.\-]\s?(\d{1,2})\s?[/.\-]\s?(\d{4}|\d{2})\b|(\d{1,2})[o°º]?\s+de\s+([a-z]+)\s+de\s+(\d{4})`;
function dataDoMatch(m, base = 0) {
  if (m[base + 1]) return formatar(m[base + 1], m[base + 2], m[base + 3]);
  const mes = MESES[m[base + 5]];
  return mes ? formatar(m[base + 4], mes, m[base + 6]) : "";
}

// ------------------------------------------------------------------ recortes

const LIMPAR_BORDA = /^[\s|:;,.\-–—_*•]+|[\s|:;,.\-–—_*•]+$/g;
/** Linha do texto ORIGINAL que contém a posição `pos` (o normalizado tem o mesmo tamanho). */
function linhaEm(texto, pos) {
  const ini = texto.lastIndexOf("\n", pos - 1) + 1;
  const fim = texto.indexOf("\n", pos);
  return texto.slice(ini, fim < 0 ? texto.length : fim);
}
const curto = (s, max = 90) => { s = s.replace(/\s+/g, " ").replace(LIMPAR_BORDA, ""); return s.length > max ? s.slice(0, max - 1) + "…" : s; };

/** Nome próprio a partir de `pos` no texto original: até 6 palavras com letra maiúscula/conectivos. */
function nomeEm(texto, pos) {
  const resto = texto.slice(pos, pos + 80).split(/\n|,|;|\||\bCRM\b|\bcrm\b|\d/)[0];
  const palavras = [];
  for (const p of resto.trim().split(/\s+/)) {
    const limpa = p.replace(/[^A-Za-zÀ-ÿ'.]/g, "").replace(/\.$/, "");
    if (!limpa) break;
    if (/^(da|de|do|das|dos|e)$/i.test(limpa)) { if (palavras.length) palavras.push(limpa.toLowerCase()); continue; }
    if (!/^[A-ZÀ-Ý]/.test(limpa) && !/^[A-ZÀ-Ý]+$/.test(limpa)) break;
    if (/^(CRM|CPF|RG|Médic[oa]|Medic[oa]|Clínic[oa]|Clinic[oa]|Especialidade|Assinatura|Carimbo)$/i.test(limpa)) break;
    palavras.push(limpa.length > 2 && limpa === limpa.toUpperCase() ? limpa[0] + limpa.slice(1).toLowerCase() : limpa);
    if (palavras.length >= 6) break;
  }
  while (palavras.length && /^(da|de|do|das|dos|e)$/.test(palavras.at(-1))) palavras.pop();
  return palavras.length >= 2 ? palavras.join(" ") : "";
}

// ------------------------------------------------------------------ extração

/**
 * Conferências de datas e dias, iguais para a leitura por regras e pela IA. Completa `alertas`/`obs`.
 * Devolve início (emissão, se não escrito), fim calculado (início + dias − 1), dias e se é 🔴.
 */
function conferirDatas({ dias, inicio, fimInformado, emissao, hoje, alertas, obs }) {
  if (!inicio && dias !== null && emissao) {
    inicio = emissao;
    obs.push("Início do afastamento não escrito: considerado a data de emissão");
  }
  let fim = "";
  if (inicio && dias > 0) fim = somarDias(inicio, dias - 1);
  else if (inicio && dias === 0) fim = inicio;
  if (fimInformado) {
    if (!fim) fim = fimInformado;
    else if (fimInformado !== fim) alertas.push(`Período escrito termina em ${fimInformado}, mas ${dias} dia(s) a partir de ${inicio} terminam em ${fim}`);
    if (dias === null && inicio) dias = diferencaDias(inicio, fimInformado) + 1;
  }

  let vermelho = false;
  const hojeTxt = paraTexto(hoje);
  if (emissao && diferencaDias(hojeTxt, emissao) > 0) { alertas.push(`Data de emissão no futuro (${emissao})`); vermelho = true; }
  if (inicio && fimInformado && diferencaDias(inicio, fimInformado) < 0) { alertas.push("Fim do afastamento antes do início"); vermelho = true; }
  if (emissao && inicio && diferencaDias(inicio, emissao) > 0) alertas.push(`Emitido em ${emissao}, depois do início do afastamento (${inicio}): retroativo`);
  if (emissao && inicio && diferencaDias(emissao, inicio) > 30) alertas.push("Início do afastamento mais de 30 dias depois da emissão");
  if (dias !== null && dias > 60) alertas.push(`Afastamento longo (${dias} dias): acima de 15 dias o caso vai para o INSS`);
  else if (dias !== null && dias > 15) obs.push("Acima de 15 dias: verificar encaminhamento ao INSS");
  if (dias === null) alertas.push("Quantidade de dias não encontrada");
  if (!emissao) alertas.push("Data de emissão não encontrada");

  return { inicio, fim, dias, vermelho };
}


/**
 * Lê o atestado. `recebimento` = data em que foi lido/entregue (dd/mm/aaaa); `hoje` só para testes.
 * Devolve todos os campos da aba ATESTADOS que vêm do papel, mais `alertas` e o `status` automático.
 */
export function extrairAtestado(texto, { recebimento = "", hoje = new Date() } = {}) {
  const norm = normalizar(texto).replace(/\b[\doil]{1,2}\s?[/.\-]\s?[\doil]{1,2}\s?[/.\-]\s?[\doil]{2,4}\b/g,
    (s) => (/\d/.test(s) ? s.replace(/[o]/g, "0").replace(/[il]/g, "1") : s))
    .replace(/\bo(\d)\b/g, "0$1"); // OCR lê "03" como "o3"
  const alertas = [];
  const obs = [];

  // Tipo
  const comparecimento = /\bcomparec\w*|declaracao\s+de\s+horas|\bpermaneceu\s+(?:em\s+)?atendimento/.test(norm);
  const acompanhante = /\bacompanh(?:ante|ando|ar|ou)\b|\bna\s+qualidade\s+de\s+acompanhante/.test(norm);

  // Dias: "03 (três) dias", "3 dias", "três dias". Preferir o que vem perto de afastamento/repouso.
  let dias = null, diasExtenso = null;
  const candidatos = [];
  for (const m of norm.matchAll(new RegExp(String.raw`\b(\d{1,3})\s*\(\s*(${EXTENSO_RE})\s*\)\s*dias?\b`, "g")))
    candidatos.push({ pos: m.index, num: Number(m[1]), ext: porExtenso(m[2]) });
  for (const m of norm.matchAll(/\b(\d{1,3})\s*(?:\(\s*\w*\s*\)\s*)?dias?\b/g))
    if (!candidatos.some((c) => c.pos === m.index)) candidatos.push({ pos: m.index, num: Number(m[1]), ext: null });
  for (const m of norm.matchAll(new RegExp(String.raw`\b(${EXTENSO_RE})\s+dias?\b`, "g")))
    if (!candidatos.some((c) => Math.abs(c.pos - m.index) < 30)) candidatos.push({ pos: m.index, num: null, ext: porExtenso(m[1]) });
  const ehIdade = (c) => /\b(?:anos?|mes(?:es)?)\s*$/.test(norm.slice(Math.max(0, c.pos - 12), c.pos));
  for (let i = candidatos.length - 1; i >= 0; i--) if (ehIdade(candidatos[i])) candidatos.splice(i, 1);
  const perto = (c) => /afast|repouso|dispens|licenc|ausent|necessit|por\s*$|durante\s*$|periodo/.test(norm.slice(Math.max(0, c.pos - 60), c.pos));
  candidatos.sort((a, b) => (perto(b) - perto(a)) || a.pos - b.pos);
  if (candidatos.length) {
    const c = candidatos[0];
    dias = c.num ?? c.ext; diasExtenso = c.ext;
    if (c.num !== null && c.ext !== null && c.num !== c.ext)
      alertas.push(`Dias por número (${c.num}) diferente do extenso (${c.ext})`);
  }

  // Horas (comparecimento): "das 08:00 às 11:30", "por 2 horas", "no período da manhã"
  let horas = "";
  const intervalo = /\bdas?\s+(\d{1,2})\s*[:h]\s*(\d{2})?\s*(?:h(?:oras|s)?)?\s*(?:as|a|ate)\s+(\d{1,2})\s*[:h]\s*(\d{2})?/.exec(norm);
  if (intervalo) {
    const ini = Number(intervalo[1]) * 60 + Number(intervalo[2] || 0), fim = Number(intervalo[3]) * 60 + Number(intervalo[4] || 0);
    const p = (h, m) => `${String(h).padStart(2, "0")}:${String(m || "00").padStart(2, "0")}`;
    horas = `${p(intervalo[1], intervalo[2])}–${p(intervalo[3], intervalo[4])}` + (fim > ini ? ` (${((fim - ini) / 60).toLocaleString("pt-BR")} h)` : "");
  } else {
    const h = /\b(\d{1,2})\s*(?:\(\s*\w+\s*\)\s*)?horas?\b/.exec(norm);
    if (h) horas = `${h[1]} h`;
    else if (/periodo\s+(?:da|de)\s+(manha|tarde|noite)/.test(norm)) horas = "período da " + /periodo\s+(?:da|de)\s+(manha|tarde|noite)/.exec(norm)[1].replace("manha", "manhã");
  }
  const tipo = comparecimento && !(dias > 0 && /afast|repouso/.test(norm)) ? "Comparecimento (horas)" : acompanhante ? "Acompanhante" : "Afastamento";
  if (tipo === "Comparecimento (horas)") { dias = 0; diasExtenso = null; }

  // Datas
  const emissao = extrairData(texto);
  let inicio = "", fimInformado = "";
  const periodo = new RegExp(String.raw`(?:periodo\s+de|de|entre)\s+(?:${DATA})\s+(?:a|ate|e)\s+(?:${DATA})`).exec(norm);
  if (periodo) { inicio = dataDoMatch(periodo, 0); fimInformado = dataDoMatch(periodo, 6); }
  if (!inicio) {
    const aPartir = new RegExp(String.raw`(?:a\s+partir\s+d[eo]|a\s+contar\s+d[eo]|iniciando\s+em|com\s+inicio\s+em|inicio\s*[:\-]?)\s*(?:dia\s+)?(?:${DATA})`).exec(norm);
    if (aPartir) inicio = dataDoMatch(aPartir, 0);
  }
  let fim, vermelho;
  ({ inicio, fim, dias, vermelho } = conferirDatas({ dias, inicio, fimInformado, emissao, hoje, alertas, obs }));

  // Paciente
  let paciente = extrairColaborador(texto);
  if (!paciente) { // "o paciente Fulano", "a paciente Fulana", "o(a) paciente Fulano"
    const p = /\b(?:o|a)\s*(?:\(a\)\s*)?paciente\s+(?:sr\.?\s*|sra\.?\s*)?/.exec(norm);
    if (p) paciente = nomeEm(texto, p.index + p[0].length);
  }
  if (!paciente) alertas.push("Nome do paciente não encontrado");

  // CRM
  let crm = "", uf = "";
  const crmM = /\bc\.?r\.?m\.?\s*(?:[-/:.]\s*)?(?:([a-z]{2})\b\s*[-/:.]?\s*)?(?:n[o°º.]*\s*)?(\d[\d.\s]{1,8}\d|\d{2,7})\b(?:\s*[-/]\s*|[ \t]+)?([a-z]{2}\b)?/.exec(norm);
  if (crmM) {
    crm = crmM[2].replace(/\D/g, "");
    const u = (UFS.has(crmM[1]) && crmM[1]) || (UFS.has(crmM[3]) && crmM[3]) || "";
    uf = u.toUpperCase();
  }
  if (crm && !uf) {
    const ufCarimbo = [...norm.matchAll(/\bc\.?r\.?m\.?\s*[-/:.]?\s*([a-z]{2})\b/g)].map((m) => m[1]).find((u) => UFS.has(u));
    if (ufCarimbo) uf = ufCarimbo.toUpperCase();
  }
  if (!crm) alertas.push("CRM não encontrado ou ilegível");
  else if (!uf) alertas.push("UF do CRM não encontrada");

  // Médico: "Dr(a). Nome"; senão a linha acima do CRM (bloco de assinatura)
  let medico = "";
  const dr = /\b(?:dra?|doutora?)\s*\.?\s*(?:\(a\)\s*\.?\s*)?(?=[a-z])/.exec(norm);
  if (dr) medico = nomeEm(texto, dr.index + dr[0].length);
  if (!medico && crmM) {
    const antes = texto.slice(0, crmM.index);
    const mesma = antes.slice(antes.lastIndexOf("\n") + 1);
    medico = nomeEm(mesma.replace(/[-–—|,]\s*$/, ""), 0);
    if (!medico) {
      const linhas = antes.split("\n").map((l) => l.trim()).filter(Boolean);
      for (const l of linhas.slice(-3).reverse()) { medico = nomeEm(l, 0); if (medico) break; }
    }
  }
  if (!medico) alertas.push("Nome do médico não encontrado");

  // Clínica, endereço, telefone, CNPJ, CNES
  const clinicaM = /\b(?:clinica|hospital|upa|unidade\s+(?:de\s+)?(?:saude|basica|pronto)|policlinica|centro\s+(?:medico|clinico|de\s+saude)|consultorio|pronto[\s-]?(?:socorro|atendimento)|ubs|usf|maternidade|instituto|laboratorio|ambulatorio|medical|saude\s+ltda)\b/.exec(norm);
  const clinica = clinicaM ? curto(texto.slice(clinicaM.index).split("\n")[0], 80) : "";
  if (!clinica) alertas.push("Clínica/unidade não encontrada no atestado");
  const endM = /\b(?:rua|r\.|av\.?|avenida|travessa|tv\.|rodovia|estrada|praca|alameda|largo)\s/.exec(norm);
  const endereco = endM ? curto(linhaEm(texto, endM.index), 100) : "";
  const telM = /(?:tel(?:efone)?|fone|contato|whats\w*)\s*[:.]?\s*(\(?\d{2}\)?\s*9?\s?\d{4}[\s.-]?\d{4})/.exec(norm)
    || /(\(\d{2}\)\s*9?\s?\d{4}[\s.-]?\d{4})/.exec(norm);
  const telefone = telM ? telM[1].replace(/\s+/g, " ").trim() : "";
  const cnpjM = /\b(\d{2}\.?\d{3}\.?\d{3}\s?\/\s?\d{4}\s?-?\s?\d{2})\b/.exec(norm);
  const cnesM = /\bcnes\s*[:nº°.]*\s*(\d{7})\b/.exec(norm);

  // CID: só se consta. O código não sai daqui.
  const cidM = /\bc\.?i\.?d\.?\s*(?:-?\s*1[01])?\s*[:\-]?\s*([a-z]\s?\d{2}(?:\.\d{1,2})?)?/.exec(norm);
  const cidLivre = /\b[a-tv-z]\d{2}\.\d\b/.test(norm);
  let cidConsta = "Não", cidValido = "N.A.";
  if (cidM && cidM[1]) { cidConsta = "Sim"; cidValido = /^[a-z]\s?\d{2}/.test(cidM[1]) ? "Formato válido; conferir coerência" : "Não"; }
  else if (cidLivre) { cidConsta = "Sim"; cidValido = "Formato válido; conferir coerência"; }
  else if (cidM && /\bcid\b[^\n]{0,20}(?:nao\s+inform|omitid|a\s+pedido|sigilo)/.test(norm)) obs.push("CID omitido (permitido)");

  // Assinatura
  const digital = /assinad[oa]\s+digitalmente|assinatura\s+(?:eletronica|digital)|icp[\s-]?brasil|validar\.iti|codigo\s+(?:de\s+)?(?:verificacao|validacao|autenticacao)|qr\s?code|memed|docusign/.test(norm);
  const assinatura = digital ? (/qr\s?code|codigo\s+(?:de\s+)?(?:verificacao|validacao)/.test(norm) ? "Digital / QR code" : "Digital") : "Física/carimbo (conferir no papel)";

  const status = vermelho ? STATUS.vermelho : STATUS.amarelo;
  return {
    status, dias, dias_extenso: diasExtenso, inicio, fim, emissao, recebimento, tipo, horas,
    paciente, medico, crm, uf, crm_ativo: crm ? "Conferir no CFM" : "Não encontrado", especialidade: "",
    clinica, endereco, telefone, clinica_encontrada: clinica ? "Conferir (Google/CNES)" : "Não",
    cnpj: cnpjM ? cnpjM[1].replace(/\s/g, "") : "", cnes: cnesM ? cnesM[1] : "",
    assinatura, assinatura_validada: digital ? "Conferir em validar.iti.gov.br" : "N.A.",
    cid_consta: cidConsta, cid_valido: cidValido, alertas, observacoes: obs,
  };
}

/**
 * Alertas que dependem dos outros atestados da biblioteca: mesmo CRM para muitos pacientes diferentes.
 * Recebe a lista de registros ({atestado}) e devolve Map id -> [alertas extras].
 */
export function alertasDoConjunto(registros, minimo = 3) {
  const porCrm = new Map();
  for (const r of registros) {
    const a = r.atestado;
    if (!a?.crm) continue;
    const chave = a.crm + "/" + a.uf;
    if (!porCrm.has(chave)) porCrm.set(chave, []);
    porCrm.get(chave).push(r);
  }
  const extra = new Map();
  for (const [chave, lista] of porCrm) {
    const pacientes = new Set(lista.map((r) => (r.atestado.paciente || r.colaborador || "").toLowerCase()).filter(Boolean));
    if (pacientes.size >= minimo)
      for (const r of lista) extra.set(r.id, [`Mesmo médico (CRM ${chave}) em atestados de ${pacientes.size} colaboradores diferentes`]);
  }
  return extra;
}

// ------------------------------------------------------------------ leitura pela IA

const dataValida = (s) => (/^\d{2}\/\d{2}\/\d{4}$/.test(s || "") && formatar(...s.split("/")) === s ? s : "");
const numeroOuNulo = (n) => (Number.isInteger(n) && n >= 0 ? n : null);

/**
 * Campos do atestado devolvidos pela IA (api/ler.js) -> mesmo formato de extrairAtestado, com as mesmas
 * conferências. A IA só lê; quem decide alertas e status é este código.
 */
export function atestadoDaIA(c, { recebimento = "", hoje = new Date(), legibilidade = "", observacoes = "" } = {}) {
  const alertas = [];
  const obs = [];
  let dias = numeroOuNulo(c.dias);
  const extenso = numeroOuNulo(c.dias_extenso);
  if (dias !== null && extenso !== null && dias !== extenso) alertas.push(`Dias por número (${dias}) diferente do extenso (${extenso})`);
  if (dias === null) dias = extenso;
  const tipo = c.tipo_atestado || "Afastamento";
  if (tipo === "Comparecimento (horas)") dias = 0;

  const emissao = dataValida(c.emissao);
  if (c.emissao && !emissao) alertas.push(`Data de emissão impossível ou ilegível ("${c.emissao}")`);
  let inicio = dataValida(c.inicio);
  const fimInformado = dataValida(c.fim_escrito);
  let fim, vermelho;
  ({ inicio, fim, dias, vermelho } = conferirDatas({ dias, inicio, fimInformado, emissao, hoje, alertas, obs }));

  if (c.rasura) { alertas.push("Rasura ou emenda nos dias ou nas datas"); vermelho = true; }
  if (!c.paciente) alertas.push("Nome do paciente não encontrado");
  const conselho = c.conselho || "CRM";
  const registro = String(c.registro || "").replace(/\D/g, "");
  const uf = /^[A-Za-z]{2}$/.test(c.uf || "") && UFS.has(c.uf.toLowerCase()) ? c.uf.toUpperCase() : "";
  if (!registro) alertas.push(`${conselho} não encontrado ou ilegível`);
  else if (!uf) alertas.push(`UF do ${conselho} não encontrada`);
  if (!c.medico) alertas.push("Nome do médico não encontrado");
  if (!c.clinica) alertas.push("Clínica/unidade não encontrada no atestado");
  if (c.assinatura === "Sem assinatura") alertas.push("Atestado sem assinatura");
  if (legibilidade === "ruim") alertas.push("Documento difícil de ler: conferir os dados no papel");
  if (observacoes) obs.push("Leitura: " + observacoes);
  if (conselho === "CRO") obs.push("Dentista (CRO): conferir no CFO/CRO-PE, não no CFM");

  const digital = /^Digital/.test(c.assinatura || "");
  return {
    status: vermelho ? STATUS.vermelho : STATUS.amarelo, dias, dias_extenso: extenso, inicio, fim, emissao, recebimento, tipo,
    horas: c.horas || "", paciente: c.paciente || "", medico: c.medico || "", crm: registro, uf, conselho,
    crm_ativo: registro ? (conselho === "CRO" ? "Conferir no CRO" : "Conferir no CFM") : "Não encontrado",
    especialidade: c.especialidade_escrita || "",
    clinica: c.clinica || "", endereco: c.endereco || "", telefone: c.telefone || "",
    clinica_encontrada: c.clinica ? "Conferir (Google/CNES)" : "Não", cnpj: c.cnpj || "", cnes: c.cnes || "",
    assinatura: c.assinatura || "Ilegível", assinatura_validada: digital ? "Conferir em validar.iti.gov.br" : "N.A.",
    cid_consta: c.cid_consta ? "Sim" : "Não", cid_valido: c.cid_consta ? "Conferir coerência" : "N.A.",
    alertas, observacoes: obs,
  };
}
