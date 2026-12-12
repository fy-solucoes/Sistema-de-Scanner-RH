// Tela do sistema: login, fila de PDFs, leitura no navegador (texto do PDF ou OCR), biblioteca e exportação.
import { banco, MIN_SENHA } from "./banco.js";
import { analisar, TIPOS } from "./classificador.js";
import { CDN, VERSAO, VERSOES } from "./config.js";
import { lerDocx } from "./docx.js";
import { extrairAtestado, atestadoDaIA, alertasDoConjunto, STATUS, LINK_CFM, LINK_CNES } from "./atestado.js";

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const classeTipo = (t) => ({ "Advertência": "t-advertencia", "Suspensão": "t-suspensao", "Feedback/Avaliação": "t-feedback", "Atestado": "t-atestado" }[t] || "t-vazio");
const NIVEL = { alta: 3, media: 2, baixa: 1 };
const temMotivo = (tipo) => tipo === "Advertência" || tipo === "Suspensão"; // motivo só existe nesses dois
const MIN_CARACTERES_TEXTO = 80; // abaixo disso a página é tratada como imagem (escaneada)
const OCR_ESCALA = 300 / 72;     // 300 DPI, igual à versão Python

let biblioteca = [];
let fila = [];          // [{ id, arquivo: File, estado, detalhe }]
let filtro = "Todos";
let lendo = false;
let novos = new Set();  // ids lidos agora, destacados na tabela
let proximoId = 1;

// ------------------------------------------------------------- avisos e passos

function aviso(titulo, texto, erro = false) {
  const el = $("#aviso");
  el.className = erro ? "erro" : "";
  el.innerHTML = `<b>${esc(titulo)}</b>${esc(texto)}`;
  el.style.display = "block";
}

function passos() {
  const temFila = fila.some((f) => f.estado === "aguardando"), temBib = biblioteca.length > 0;
  const atual = temFila ? 2 : temBib ? 3 : 1;
  [1, 2, 3].forEach((n) => {
    $("#p" + n).className = n === atual ? "ativo" : n < atual || (n === 1 && temBib) ? "feito" : "";
  });
}

// ------------------------------------------------------------- fila

function desenharFila() {
  const aguardando = fila.filter((f) => f.estado === "aguardando").length;
  $("#contador").textContent = aguardando;
  $("#contador").className = "contador" + (aguardando ? "" : " zero");
  const btn = $("#ler");
  btn.disabled = !aguardando || lendo;
  btn.innerHTML = lendo ? `<span class="girando"></span> Lendo… não feche a página`
    : aguardando ? `Ler ${aguardando} documento${aguardando > 1 ? "s" : ""}` : "Ler documentos";
  const rotulo = { aguardando: "", lendo: "lendo…", ok: "salvo ✓", falhou: "não lido" };
  $("#fila").innerHTML = fila.length ? fila.map((f) => `
    <li><span class="formato">${FORMATOS[f.formato].nome}</span><span class="nome" title="${esc(f.arquivo.name)}">${esc(f.arquivo.name)}</span>
      <span class="estado ${f.estado}" title="${esc(f.detalhe || "")}">${esc(f.detalhe && f.estado === "lendo" ? f.detalhe : rotulo[f.estado])}</span>
      ${f.estado === "aguardando" ? `<span class="kb">${Math.round(f.arquivo.size / 1024)} KB</span>
      <button class="x" data-tirar="${f.id}" ${lendo ? "disabled" : ""} title="Tirar da fila" aria-label="Tirar ${esc(f.arquivo.name)} da fila">×</button>` : ""}</li>`).join("")
    : `<li class="vazio">Nenhum documento aguardando. Adicione no passo 1.</li>`;
  passos();
}

const FORMATOS = {
  pdf: { accept: "application/pdf,.pdf", nome: "PDF" },
  docx: { accept: ".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document", nome: "Word" },
};
const formatoDe = (a) => (/\.pdf$/i.test(a.name) || a.type === "application/pdf" ? "pdf" : /\.docx$/i.test(a.name) ? "docx" : null);

function adicionar(arquivos) {
  const todos = [...arquivos];
  const aceitos = todos.filter(formatoDe);
  const antigos = todos.filter((a) => /\.doc$/i.test(a.name)).length;   // Word antigo: precisa salvar como .docx
  const ignorados = todos.length - aceitos.length - antigos;
  fila = fila.filter((f) => f.estado === "aguardando"); // limpa os já lidos da leitura anterior
  aceitos.forEach((arquivo) => fila.push({ id: proximoId++, arquivo, formato: formatoDe(arquivo), estado: "aguardando" }));
  desenharFila();
  let extra = "";
  if (antigos) extra += ` ${antigos} arquivo(s) .doc (Word antigo) não aceito(s): abra no Word e use "Salvar como" .docx.`;
  if (ignorados) extra += ` ${ignorados} arquivo(s) ignorado(s): só PDF e Word (.docx) são aceitos.`;
  if (aceitos.length) {
    aviso("Pronto para ler", ` ${aceitos.length} documento(s) na fila. Agora clique em "Ler documentos".` + extra);
  } else if (antigos || ignorados) {
    aviso("Nenhum documento adicionado", extra, true);
  }
}

// ------------------------------------------------------------- leitura (no navegador)

let pdfjs, ocr;

async function carregarPdfjs() {
  if (!pdfjs) {
    pdfjs = await import(CDN.pdfjs);
    pdfjs.GlobalWorkerOptions.workerSrc = CDN.pdfjsWorker;
  }
  return pdfjs;
}

async function carregarOcr(aoAndar) {
  if (!ocr) {
    const modulo = await import(CDN.tesseract);
    const { createWorker, PSM } = modulo.default ?? modulo; // a versão em módulo exporta tudo em "default"
    ocr = await createWorker("por", 1, {
      langPath: new URL("tessdata", location.href).href.replace(/\/?$/, ""), // idioma servido pelo próprio site
      gzip: false,
      logger: (m) => aoAndar?.(m),
    });
    await ocr.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK }); // psm 6, igual à versão Python
  }
  return ocr;
}

async function textoDaPagina(pagina) {
  const conteudo = await pagina.getTextContent();
  return conteudo.items.map((i) => i.str + (i.hasEOL ? "\n" : "")).join("").trim();
}

async function ocrDaPagina(pagina, aoAndar) {
  const viewport = pagina.getViewport({ scale: OCR_ESCALA });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await pagina.render({ canvasContext: ctx, viewport }).promise;
  const worker = await carregarOcr(aoAndar);
  const { data } = await worker.recognize(canvas);
  canvas.width = canvas.height = 0; // libera a memória da imagem
  return data.text;
}

// ------------------------------------------------------------- leitura pela IA (api/ler.js na Vercel)

const IA_LADO_MAX = 1568;      // maior lado que a IA usa sem reduzir a imagem
const IA_MAX_PAGINAS = 4;
const IA_QUALIDADE_JPEG = 0.85;

/** Páginas do PDF como JPEG em base64, no tamanho que a IA lê. */
async function imagensDoPdf(arquivo) {
  const lib = await carregarPdfjs();
  const doc = await lib.getDocument({ data: new Uint8Array(await arquivo.arrayBuffer()) }).promise;
  try {
    const imagens = [];
    for (let n = 1; n <= Math.min(doc.numPages, IA_MAX_PAGINAS); n++) {
      const pagina = await doc.getPage(n);
      const base = pagina.getViewport({ scale: 1 });
      const viewport = pagina.getViewport({ scale: IA_LADO_MAX / Math.max(base.width, base.height) });
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await pagina.render({ canvasContext: ctx, viewport }).promise;
      imagens.push(canvas.toDataURL("image/jpeg", IA_QUALIDADE_JPEG).split(",")[1]);
      canvas.width = canvas.height = 0;
      pagina.cleanup();
    }
    return { imagens, paginas: doc.numPages };
  } finally {
    doc.destroy();
  }
}

/** Manda o documento para a IA e devolve o registro pronto para a biblioteca. */
async function lerComIa(item, codigo) {
  let corpo, paginas;
  if (item.formato === "docx") {
    const l = await lerDocx(item.arquivo);
    corpo = { texto: l.texto };
    paginas = l.paginas;
  } else {
    const p = await imagensDoPdf(item.arquivo);
    corpo = { paginas: p.imagens };
    paginas = p.paginas;
  }
  const resposta = await fetch("api/ler", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-codigo-acesso": codigo },
    body: JSON.stringify(corpo),
  });
  const json = await resposta.json().catch(() => ({}));
  if (!resposta.ok) throw Object.assign(new Error(json.erro || `IA indisponível (${resposta.status}).`), { ia: resposta.status });
  const c = json.campos;
  const tipo = c.tipo === "Não identificado" ? "" : c.tipo;
  const atestado = tipo === "Atestado" ? atestadoDaIA(c.atestado, {
    recebimento: hojeTexto(), legibilidade: c.legibilidade, observacoes: c.observacoes_leitura }) : null;
  return {
    arquivo: item.arquivo.name, tipo, confianca: c.confianca, data_documento: c.data_documento,
    colaborador: c.colaborador || atestado?.paciente || "", supervisor_coordenador: c.supervisor_coordenador,
    motivo: temMotivo(tipo) ? c.motivo : "", paginas, metodo: "ia",
    ...(atestado ? { atestado } : {}),
  };
}

/** Leitura neste computador (texto do PDF/Word ou OCR) + regras. */
async function lerLocal(item) {
  const leitura = item.formato === "docx" ? await lerDocx(item.arquivo)
    : await lerPdf(item.arquivo, (d) => { item.detalhe = d; desenharFila(); });
  const r = analisar(leitura.texto);
  const atestado = r.tipo === "Atestado" ? extrairAtestado(leitura.texto, { recebimento: hojeTexto() }) : null;
  return {
    arquivo: item.arquivo.name, tipo: r.tipo, confianca: r.confianca, data_documento: r.data,
    colaborador: r.colaborador || atestado?.paciente || "", supervisor_coordenador: r.supervisor_coordenador, motivo: r.motivo,
    paginas: leitura.paginas, metodo: leitura.metodo,
    ...(atestado ? { atestado } : {}),
  };
}

/** Lê um PDF e devolve { texto, paginas, metodo }. */
async function lerPdf(arquivo, aoAndar) {
  const lib = await carregarPdfjs();
  const doc = await lib.getDocument({ data: new Uint8Array(await arquivo.arrayBuffer()) }).promise;
  const partes = [];
  let usouOcr = false;
  try {
    for (let n = 1; n <= doc.numPages; n++) {
      const pagina = await doc.getPage(n);
      let texto = await textoDaPagina(pagina);
      if (texto.length < MIN_CARACTERES_TEXTO) {
        aoAndar(`página ${n}/${doc.numPages} (OCR)`);
        texto = await ocrDaPagina(pagina, (m) => {
          if (m.status === "loading language traineddata") aoAndar("baixando leitor de texto…");
        });
        usouOcr = true;
      }
      partes.push(texto);
      pagina.cleanup();
    }
    return { texto: partes.join("\n\n"), paginas: doc.numPages, metodo: usouOcr ? "ocr" : "texto" };
  } finally {
    doc.destroy();
  }
}

function mensagemDeErro(e) {
  if (e?.name === "PasswordException") return "PDF protegido por senha.";
  if (e?.name === "InvalidPDFException") return "Arquivo corrompido ou não é um PDF válido.";
  return e?.message || String(e);
}

async function ler() {
  if (lendo) return;
  lendo = true;
  novos = new Set();
  const itens = fila.filter((f) => f.estado === "aguardando");
  const barra = $("#progresso");
  barra.hidden = false;
  let ok = 0;
  const erros = [];
  const avisosIa = new Set();
  const codigoIa = banco.lerConfig().codigoIa || "";
  const usarIa = $("#usar-ia").checked && Boolean(codigoIa);
  desenharFila();
  for (const [i, item] of itens.entries()) {
    item.estado = "lendo";
    item.detalhe = "abrindo…";
    barra.firstElementChild.style.width = `${(i / itens.length) * 100}%`;
    desenharFila();
    try {
      let registro;
      if (usarIa) {
        item.detalhe = "lendo com IA…";
        desenharFila();
        try {
          registro = await lerComIa(item, codigoIa);
        } catch (e) {
          if (!e.ia) throw e; // erro do arquivo (PDF corrompido etc.): não adianta tentar o OCR
          avisosIa.add(e.message);
          item.detalhe = "IA indisponível, lendo pelo OCR…";
          desenharFila();
          registro = await lerLocal(item);
        }
      } else {
        registro = await lerLocal(item);
      }
      const salvo = await banco.inserir(registro);
      biblioteca.unshift(salvo);
      novos.add(salvo.id);
      item.estado = "ok";
      item.detalhe = "";
      ok++;
    } catch (e) {
      item.estado = "falhou";
      item.detalhe = mensagemDeErro(e);
      erros.push(`${item.arquivo.name} (${item.detalhe})`);
    }
    filtro = "Todos";
    desenharBiblioteca();
  }
  barra.firstElementChild.style.width = "100%";
  setTimeout(() => { barra.hidden = true; barra.firstElementChild.style.width = "0"; }, 600);
  lendo = false;
  desenharFila();
  let txt = ` ${ok} documento(s) lido(s) e salvo(s) na biblioteca. Destacados em laranja abaixo.`;
  const lote = biblioteca.filter((r) => novos.has(r.id) && r.atestado);
  if (lote.length) {
    const n = (s) => lote.filter((r) => r.atestado.status === s).length;
    const total = lote.reduce((t, r) => t + (r.atestado.dias || 0), 0);
    txt += ` Atestados neste lote: ${lote.length} (🟡 ${n(STATUS.amarelo)} · 🔴 ${n(STATUS.vermelho)}), ${total} dia(s) no total.` +
      " Para a conferência completa, use Exportar > Aba ATESTADOS.";
  }
  if (erros.length) txt += ` Não foi possível ler: ${erros.join("; ")}.`;
  if (avisosIa.size) txt += ` A IA falhou (${[...avisosIa].join("; ")}): esses documentos foram lidos pelo OCR deste computador.`;
  aviso(erros.length || avisosIa.size ? "Leitura concluída com avisos" : "Leitura concluída", txt, erros.length > 0 || avisosIa.size > 0);
  if (ok) $("#resultados").scrollIntoView();
}

// ------------------------------------------------------------- biblioteca

function visiveis() {
  const termo = $("#busca").value.toLowerCase();
  return biblioteca.filter((r) => (filtro === "Todos" || r.tipo === filtro) &&
    (!termo || [r.colaborador, r.supervisor_coordenador, r.motivo, r.arquivo, r.data_documento].join(" ").toLowerCase().includes(termo)));
}

const dataHora = (iso) => (iso ? new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "");

function desenharFiltros() {
  const cont = { Todos: biblioteca.length };
  TIPOS.forEach((t) => (cont[t] = biblioteca.filter((r) => r.tipo === t).length));
  $("#filtros").innerHTML = ["Todos", ...TIPOS].map((t) =>
    `<button class="chip ${filtro === t ? "ativo" : ""}" data-filtro="${esc(t)}" type="button">${esc(t)}<span>${cont[t]}</span></button>`).join("");
}

function desenharTabela() {
  const linhas = visiveis();
  const falta = (v) => (v ? esc(v) : `<span class="faltando">não encontrado</span>`);
  $("#linhas").innerHTML = linhas.length ? linhas.map((r) => {
    const n = NIVEL[r.confianca] || 1;
    const bolas = [1, 2, 3].map((i) => `<i class="${i <= n ? "on" : ""}"></i>`).join("");
    return `<tr class="${novos.has(r.id) ? "novo" : ""}">
      <td><span class="tipo ${classeTipo(r.tipo)}">${esc(r.tipo || "Não identificado")}</span></td>
      <td>${falta(r.data_documento)}</td>
      <td>${falta(r.colaborador)}</td>
      <td>${falta(r.supervisor_coordenador)}</td>
      <td>${temMotivo(r.tipo) ? falta(r.motivo) : r.atestado ? resumoAtestado(r.atestado) : ""}</td>
      <td><span class="conf" title="Confiança ${esc(r.confianca)}">${bolas}</span><span class="conf-txt">${esc(r.confianca)}</span></td>
      <td>${esc(r.arquivo)}</td>
      <td style="color:var(--cinza);white-space:nowrap">${esc(dataHora(r.lido_em))}</td>
      <td><button class="apagar" data-apagar="${r.id}" type="button" title="Apagar da biblioteca">Apagar</button></td></tr>`;
  }).join("")
    : `<tr><td colspan="9" class="vazio">${biblioteca.length ? "Nenhum documento com esse filtro."
      : "A biblioteca ainda está vazia. Siga os passos 1 e 2 acima."}</td></tr>`;
  $("#exportar").disabled = !linhas.length;
}

function desenharBiblioteca() {
  desenharFiltros();
  desenharTabela();
  passos();
}

async function carregarBiblioteca() {
  try {
    biblioteca = await banco.listar();
  } catch (e) {
    aviso("Não foi possível carregar a biblioteca", " " + mensagemDeErro(e), true);
  }
  desenharBiblioteca();
}

// ------------------------------------------------------------- exportar

const hojeTexto = () => new Date().toLocaleDateString("pt-BR");
function resumoAtestado(a) {
  const dias = a.tipo.startsWith("Comparecimento") ? `comparecimento ${esc(a.horas)}` : a.dias === null ? "dias ?" : `${a.dias} dia(s)`;
  const periodo = a.inicio ? ` · ${esc(a.inicio)}${a.fim && a.fim !== a.inicio ? "–" + esc(a.fim) : ""}` : "";
  return `<span title="${esc(a.alertas.join("\n") || "Sem alertas no papel. Falta conferir CRM e clínica.")}">${a.status.slice(0, 2)} ${dias}${periodo}</span>`;
}

// ------------------------------------------------------------- aba ATESTADOS

const COLUNAS_ATESTADO = ["Status", "Quem entregou", "Supervisor", "DIAS DE ATESTADO", "Início do afastamento",
  "Fim do afastamento", "Data de emissão", "Data de recebimento", "Tipo", "Horas (se comparecimento)",
  "Nome do paciente no atestado", "Médico", "CRM/UF", "CRM ativo?", "Especialidade (CFM)", "Clínica/Unidade", "Endereço",
  "Telefone", "Clínica encontrada?", "CNES", "Assinatura", "Assinatura digital validada?", "CID consta?",
  "CID válido e coerente?", "Alertas", "Observações", "Arquivo"];
const LARGURAS_ATESTADO = [20, 26, 18, 10, 12, 12, 12, 12, 16, 16, 26, 26, 12, 16, 16, 30, 34, 16, 22, 10, 18, 22, 8, 16, 50, 40, 30];

function linhasAtestados() {
  const lista = visiveis().filter((r) => r.atestado);
  const doConjunto = alertasDoConjunto(biblioteca.filter((r) => r.atestado));
  return lista.map((r) => {
    const a = r.atestado;
    const alertas = [...a.alertas, ...(doConjunto.get(r.id) || [])];
    const obs = [...a.observacoes, "Ligar para a clínica e confirmar o atendimento antes de decidir"];
    if (a.crm) obs.unshift(`CRM: conferir em ${LINK_CFM}`);
    if (a.clinica) obs.unshift(`Clínica: conferir no Google e em ${LINK_CNES}`);
    return {
      status: a.status,
      celulas: [a.status, r.colaborador || a.paciente || "NÃO CONSTA", r.supervisor_coordenador || "",
        a.dias ?? "ILEGÍVEL", a.inicio || "NÃO CONSTA", a.fim || "", a.emissao || "NÃO CONSTA", a.recebimento || dataHora(r.lido_em).slice(0, 10),
        a.tipo, a.horas, a.paciente || "NÃO CONSTA", a.medico || "NÃO CONSTA",
        a.crm ? `${a.crm}${a.uf ? "/" + a.uf : ""}` : "NÃO CONSTA", a.crm_ativo, a.especialidade || "Conferir no CFM",
        a.clinica || "NÃO CONSTA", a.endereco || "NÃO CONSTA", a.telefone || "NÃO CONSTA", a.clinica_encontrada,
        a.cnes || "NÃO CONSTA", a.assinatura, a.assinatura_validada, a.cid_consta, a.cid_valido,
        alertas.join("; ") || "Nenhum no papel", obs.join("; "), r.arquivo].map(seguro),
      r, alertas,
    };
  });
}

/** Aba RESUMO: totais, dias por colaborador no mês e pendências de cada 🟡/🔴. */
function resumoAtestados(linhas) {
  const n = (s) => linhas.filter((l) => l.status === s).length;
  const total = linhas.reduce((t, l) => t + (l.r.atestado.dias || 0), 0);
  const out = [["RESUMO DOS ATESTADOS"], [],
    ["🟢 Verificado", n(STATUS.verde)], ["🟡 Suspeito", n(STATUS.amarelo)], ["🔴 Indício de falso", n(STATUS.vermelho)],
    ["Total de DIAS DE ATESTADO", total], [],
    ["POR COLABORADOR"], ["Status", "Colaborador", "Dias de atestado", "Período (início–fim)", "Principal alerta"]];
  for (const l of linhas) {
    const a = l.r.atestado;
    out.push([a.status, l.celulas[1], a.dias ?? "", a.inicio ? `${a.inicio}–${a.fim || "?"}` : "", l.alertas[0] || "Conferir CRM e clínica"]);
  }
  out.push([], ["DIAS POR COLABORADOR NO MÊS (mês do início do afastamento)"], ["Mês", "Colaborador", "Total de dias"]);
  const porMes = new Map();
  for (const l of linhas) {
    const a = l.r.atestado;
    const mes = (a.inicio || a.emissao || "").slice(3) || "sem data";
    const chave = mes + "|" + l.celulas[1];
    porMes.set(chave, (porMes.get(chave) || 0) + (a.dias || 0));
  }
  for (const [chave, d] of [...porMes].sort()) out.push([...chave.split("|"), d]);
  out.push([], ["PENDÊNCIAS (🟡 e 🔴)"], ["Status", "Colaborador", "Motivo", "O que falta conferir"]);
  for (const l of linhas.filter((x) => x.status !== STATUS.verde)) {
    const a = l.r.atestado;
    const falta = [a.crm ? "CRM ativo no CFM" : "CRM (não encontrado no papel)", a.clinica ? "clínica no Google/CNES" : "clínica (não consta)",
      ...(a.assinatura.startsWith("Digital") ? ["assinatura digital no ITI"] : []), "ligar para a clínica"];
    out.push([a.status, l.celulas[1], l.alertas.join("; ") || "Sem alerta no papel", falta.join(", ")]);
  }
  return out.map((linha) => linha.map(seguro));
}

let xlsxEstilo;
function carregarXlsxEstilo() {
  xlsxEstilo ??= new Promise((ok, falha) => {
    const s = Object.assign(document.createElement("script"), { src: CDN.xlsxEstilo, crossOrigin: "anonymous" });
    s.onload = () => ok(window.XLSX);
    s.onerror = () => { xlsxEstilo = null; falha(new Error("Não foi possível carregar o gerador de Excel. Verifique a internet.")); };
    document.head.append(s);
  });
  return xlsxEstilo;
}

const COR_STATUS = { [STATUS.verde]: "D9F2D9", [STATUS.amarelo]: "FFF4C2", [STATUS.vermelho]: "F8D0D0" };
async function exportarAtestados(formato) {
  const linhas = linhasAtestados();
  if (!linhas.length) { aviso("Nenhum atestado", " Não há atestados na lista da tela (veja o filtro e a busca).", true); return; }
  if (formato === "atestados-sheets") {
    const tsv = [COLUNAS_ATESTADO, ...linhas.map((l) => l.celulas)].map((l) => l.map((v) => String(v).replace(/[\t\r\n]+/g, " ")).join("\t")).join("\n");
    await navigator.clipboard.writeText(tsv);
    aviso("Atestados copiados", ` ${linhas.length} linha(s). Na aba ATESTADOS da planilha, clique em A1 e aperte Ctrl+V. ` +
      "As cores por status não vão junto no Google Sheets: use o Excel para isso.");
    return;
  }
  const XLSX = await carregarXlsxEstilo();
  const planilha = XLSX.utils.aoa_to_sheet([COLUNAS_ATESTADO, ...linhas.map((l) => l.celulas)]);
  planilha["!cols"] = LARGURAS_ATESTADO.map((wch) => ({ wch }));
  planilha["!autofilter"] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: linhas.length, c: COLUNAS_ATESTADO.length - 1 } }) };
  planilha["!freeze"] = { xSplit: 0, ySplit: 1 };
  const borda = { style: "thin", color: { rgb: "D0D0D0" } };
  for (let c = 0; c < COLUNAS_ATESTADO.length; c++) {
    const ref = XLSX.utils.encode_cell({ r: 0, c });
    planilha[ref].s = { font: { bold: true, color: { rgb: "FFFFFF" } }, fill: { fgColor: { rgb: "1F1F1F" } }, alignment: { wrapText: true, vertical: "center" } };
    linhas.forEach((l, i) => {
      const cel = planilha[XLSX.utils.encode_cell({ r: i + 1, c })] ??= { t: "s", v: "" };
      cel.s = { fill: { fgColor: { rgb: COR_STATUS[l.status] } }, alignment: { vertical: "top", wrapText: c >= 24 },
        border: { top: borda, bottom: borda, left: borda, right: borda }, ...(c === 3 ? { font: { bold: true } } : {}) };
    });
  }
  const resumo = XLSX.utils.aoa_to_sheet(resumoAtestados(linhas));
  resumo["!cols"] = [{ wch: 20 }, { wch: 30 }, { wch: 40 }, { wch: 60 }, { wch: 40 }];
  for (const ref of Object.keys(resumo)) {
    if (ref[0] === "!") continue;
    const v = String(resumo[ref].v);
    if (/^[A-ZÇÃÉ ()/\-]{8,}$/.test(v) || v === "Status" || v === "Mês") resumo[ref].s = { font: { bold: true } };
    if (COR_STATUS[v]) resumo[ref].s = { fill: { fgColor: { rgb: COR_STATUS[v] } } };
  }
  const livro = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(livro, planilha, "ATESTADOS");
  XLSX.utils.book_append_sheet(livro, resumo, "RESUMO");
  XLSX.writeFile(livro, `atestados-${new Date().toISOString().slice(0, 10)}.xlsx`);
  aviso("Atestados exportados", ` ${linhas.length} atestado(s) na aba ATESTADOS, com a aba RESUMO.`);
}

const CABECALHO = ["Tipo", "Data do documento", "Colaborador", "Supervisor/Coordenador", "Motivo", "Confiança", "Arquivo", "Lido em"];
// Texto começando com = + - @ vira fórmula no Excel/Sheets: um apóstrofo na frente impede.
const seguro = (v) => (typeof v === "string" && /^[=+\-@]/.test(v) ? "'" + v : v ?? "");
const linhasExport = () => visiveis().map((r) =>
  [r.tipo, r.data_documento, r.colaborador, r.supervisor_coordenador, r.motivo, r.confianca, r.arquivo, dataHora(r.lido_em)].map(seguro));
const nomeArquivo = (ext) => `biblioteca-rh-${new Date().toISOString().slice(0, 10)}.${ext}`;

function baixar(conteudo, tipo, nome) {
  const url = URL.createObjectURL(new Blob([conteudo], { type: tipo }));
  const a = Object.assign(document.createElement("a"), { href: url, download: nome });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function exportar(formato) {
  if (formato.startsWith("atestados")) return exportarAtestados(formato);
  const dados = linhasExport();
  if (formato === "csv") {
    // ";" e BOM: o Excel em português abre com as colunas e os acentos certos.
    const cel = (v) => `"${String(v).replace(/"/g, '""')}"`;
    const csv = "﻿" + [CABECALHO, ...dados].map((l) => l.map(cel).join(";")).join("\r\n");
    baixar(csv, "text/csv;charset=utf-8", nomeArquivo("csv"));
  } else if (formato === "xlsx") {
    const XLSX = await import(CDN.xlsx);
    const planilha = XLSX.utils.aoa_to_sheet([CABECALHO, ...dados]);
    planilha["!cols"] = [14, 16, 30, 30, 26, 10, 34, 16].map((wch) => ({ wch }));
    const livro = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(livro, planilha, "Biblioteca");
    XLSX.writeFile(livro, nomeArquivo("xlsx"));
  } else if (formato === "sheets") {
    const tsv = [CABECALHO, ...dados].map((l) => l.map((v) => String(v).replace(/[\t\r\n]+/g, " ")).join("\t")).join("\n");
    await navigator.clipboard.writeText(tsv);
    window.open("https://sheets.new", "_blank", "noopener");
    aviso("Lista copiada", ` ${dados.length} linha(s) copiada(s). Na planilha nova que abriu, clique na célula A1 e aperte Ctrl+V.`);
    return;
  }
  aviso("Exportado", ` ${dados.length} linha(s) baixada(s) em ${formato === "csv" ? "CSV" : "Excel"}.`);
}

// ------------------------------------------------------------- login

function prepararLogin() {
  const criando = !banco.existe();
  $("#titulo-login").textContent = criando ? "Criar senha" : "Entrar";
  $("#ajuda-login").textContent = criando
    ? `Primeiro acesso neste computador. Crie a senha que vai proteger a biblioteca (mínimo ${MIN_SENHA} caracteres). ` +
      "Guarde bem: se esquecer, os dados deste computador não podem ser recuperados."
    : "Acesso restrito ao RH. Digite a senha.";
  $("#bloco-confirmar").hidden = !criando;
  $("#confirmar").required = criando;
  $("#senha").autocomplete = criando ? "new-password" : "current-password";
  $("#entrar").textContent = criando ? "Criar e entrar" : "Entrar";
  $("#esqueci").hidden = criando;
  $("#erro-login").hidden = true;
}

async function mostrar(logado) {
  $("#tela-login").hidden = logado;
  $("#sistema").hidden = !logado;
  $("#passos").hidden = !logado;
  $("#sair").hidden = !logado;
  if (logado) {
    desenharFila();
    prepararIa();
    await carregarBiblioteca();
  } else {
    $("#codigo-ia").value = "";
    biblioteca = [];
    fila = [];
    novos = new Set();
    desenharBiblioteca();                 // tira os dados da página, não só esconde
    desenharFila();
    $("#aviso").style.display = "none";
    $("#busca").value = "";
    prepararLogin();
    $("#senha").focus();
  }
}

// ------------------------------------------------------------- IA: liga/desliga e código de acesso

function prepararIa() {
  const cfg = banco.lerConfig();
  $("#usar-ia").checked = cfg.usarIa !== false; // ligada por padrão
  $("#ia-codigo").hidden = !$("#usar-ia").checked;
  $("#codigo-ia").placeholder = cfg.codigoIa ? "código salvo (digite outro para trocar)" : "o mesmo CODIGO_ACESSO da Vercel";
  $("#ia-ajuda").textContent = !$("#usar-ia").checked
    ? "IA desligada: a leitura é feita só neste computador (OCR), que não lê letra de mão."
    : cfg.codigoIa
      ? "IA ligada. A imagem de cada página vai para a IA (Claude, da Anthropic). Se a IA falhar, o documento é lido pelo OCR deste computador."
      : "Para usar a IA, digite o código de acesso combinado na Vercel (CODIGO_ACESSO). Sem ele, a leitura é pelo OCR deste computador.";
}

async function salvarCodigoIa() {
  const codigo = $("#codigo-ia").value.trim();
  if (!codigo) { $("#codigo-ia").focus(); return; }
  try {
    await banco.gravarConfig({ codigoIa: codigo, usarIa: true });
    $("#codigo-ia").value = "";
    prepararIa();
    aviso("IA ligada", " Código guardado neste computador, criptografado com a senha.");
  } catch (e) {
    aviso("Não foi possível guardar o código", " " + mensagemDeErro(e), true);
  }
}

async function entrar(ev) {
  ev.preventDefault();
  const btn = $("#entrar"), erro = $("#erro-login");
  btn.disabled = true;
  erro.hidden = true;
  try {
    if (banco.existe()) {
      await banco.entrar($("#senha").value);
    } else {
      if ($("#senha").value !== $("#confirmar").value) throw new Error("As duas senhas não são iguais.");
      await banco.criar($("#senha").value);
    }
    $("#senha").value = $("#confirmar").value = "";
    await mostrar(true);
  } catch (e) {
    erro.textContent = mensagemDeErro(e);
    erro.hidden = false;
  } finally {
    btn.disabled = false;
  }
}

function esqueci() {
  const ok = confirm("Sem a senha não há como abrir a biblioteca deste computador.\n\n" +
    "Apagar TODOS os documentos salvos neste computador e criar uma senha nova? Isso não pode ser desfeito.");
  if (!ok) return;
  banco.apagarTudo();
  prepararLogin();
  $("#senha").focus();
}

// ------------------------------------------------------------- eventos

function ligarEventos() {
  const zona = $("#zona"), input = $("#arquivos");
  const temArquivo = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
  let profundidade = 0;
  const importar = (formato) => { input.accept = FORMATOS[formato].accept; input.click(); };
  $("#importar-pdf").onclick = () => importar("pdf");
  $("#salvar-ia").onclick = salvarCodigoIa;
  $("#codigo-ia").onkeydown = (e) => { if (e.key === "Enter") salvarCodigoIa(); };
  $("#usar-ia").onchange = async () => {
    try { await banco.gravarConfig({ usarIa: $("#usar-ia").checked }); } catch { /* fica só na tela */ }
    prepararIa();
  };
  $("#importar-docx").onclick = () => importar("docx");
  input.onchange = () => { adicionar(input.files); input.value = ""; };
  addEventListener("dragenter", (e) => { if (!temArquivo(e) || $("#sistema").hidden) return; e.preventDefault(); profundidade++; zona.classList.add("ativa"); });
  addEventListener("dragleave", (e) => { if (!temArquivo(e)) return; if (--profundidade <= 0) { profundidade = 0; zona.classList.remove("ativa"); } });
  addEventListener("dragover", (e) => { if (temArquivo(e)) e.preventDefault(); });
  addEventListener("drop", (e) => {
    if (!temArquivo(e)) return;
    e.preventDefault(); profundidade = 0; zona.classList.remove("ativa");
    if (!$("#sistema").hidden && !lendo) adicionar(e.dataTransfer.files);
  });
  addEventListener("beforeunload", (e) => { if (lendo) e.preventDefault(); });

  $("#fila").onclick = (e) => {
    const id = Number(e.target.dataset.tirar);
    if (id && !lendo) { fila = fila.filter((f) => f.id !== id); desenharFila(); }
  };
  $("#ler").onclick = ler;
  $("#busca").oninput = desenharTabela;
  $("#filtros").onclick = (e) => {
    const t = e.target.closest("[data-filtro]");
    if (t) { filtro = t.dataset.filtro; desenharBiblioteca(); }
  };
  $("#linhas").onclick = async (e) => {
    const id = Number(e.target.dataset.apagar);
    const doc = biblioteca.find((d) => d.id === id);
    if (!doc || !confirm(`Apagar "${doc.arquivo}" da biblioteca? Isso não pode ser desfeito.`)) return;
    try {
      await banco.apagar(id);
      biblioteca = biblioteca.filter((d) => d.id !== id);
      desenharBiblioteca();
    } catch (err) {
      aviso("Não foi possível apagar", " " + mensagemDeErro(err), true);
    }
  };

  const menu = $("#menu-exportar"), botaoMenu = $("#exportar");
  const abrirMenu = (aberto) => { menu.hidden = !aberto; botaoMenu.setAttribute("aria-expanded", String(aberto)); };
  botaoMenu.onclick = (e) => { e.stopPropagation(); abrirMenu(menu.hidden); };
  document.addEventListener("click", () => abrirMenu(false));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") abrirMenu(false); });
  menu.onclick = async (e) => {
    const b = e.target.closest("[data-formato]");
    if (!b) return;
    abrirMenu(false);
    try { await exportar(b.dataset.formato); } catch (err) { aviso("Não foi possível exportar", " " + mensagemDeErro(err), true); }
  };

  $("#form-login").onsubmit = entrar;
  $("#esqueci").onclick = esqueci;
  $("#sair").onclick = async () => { banco.sair(); await mostrar(false); };
  $("#abrir-versoes").onclick = () => $("#versoes").showModal();
  $("#fechar-versoes").onclick = () => $("#versoes").close();
}

async function iniciar() {
  $("#abrir-versoes").textContent = "v" + VERSAO;
  document.title = `FY · Leitor de Documentos RH · v${VERSAO}`;
  $("#lista-versoes").innerHTML = VERSOES.map(([v, data, texto], i) =>
    `<div class="v"><b>${esc(v)}</b><small>${esc(data)}</small>${i === 0 ? `<span class="atual">atual</span>` : ""}<p>${esc(texto)}</p></div>`).join("");
  ligarEventos();
  if (!crypto?.subtle) {   // criptografia do navegador só funciona em https ou localhost
    $("#tela-login").hidden = false;
    $("#erro-login").textContent = "Abra o sistema pelo endereço https:// para que a senha funcione.";
    $("#erro-login").hidden = false;
    $("#entrar").disabled = true;
    return;
  }
  localStorage.removeItem("leitor-rh-documentos"); // dados sem criptografia da versão de teste
  await mostrar(banco.logado());
}

iniciar();
