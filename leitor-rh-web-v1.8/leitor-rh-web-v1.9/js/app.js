// Tela do sistema: login, fila de PDFs, leitura no navegador (texto do PDF ou OCR), biblioteca e exportação.
import { banco, MIN_SENHA } from "./banco.js";
import { analisar, TIPOS } from "./classificador.js";
import { CDN, VERSAO, VERSOES } from "./config.js";
import { lerDocx } from "./docx.js";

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
  desenharFila();
  for (const [i, item] of itens.entries()) {
    item.estado = "lendo";
    item.detalhe = "abrindo…";
    barra.firstElementChild.style.width = `${(i / itens.length) * 100}%`;
    desenharFila();
    try {
      const leitura = item.formato === "docx" ? await lerDocx(item.arquivo)
        : await lerPdf(item.arquivo, (d) => { item.detalhe = d; desenharFila(); });
      const r = analisar(leitura.texto);
      const salvo = await banco.inserir({
        arquivo: item.arquivo.name, tipo: r.tipo, confianca: r.confianca, data_documento: r.data,
        colaborador: r.colaborador, supervisor_coordenador: r.supervisor_coordenador, motivo: r.motivo,
        paginas: leitura.paginas, metodo: leitura.metodo,
      });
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
  if (erros.length) txt += ` Não foi possível ler: ${erros.join("; ")}.`;
  aviso(erros.length ? "Leitura concluída com avisos" : "Leitura concluída", txt, erros.length > 0);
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
      <td>${temMotivo(r.tipo) ? falta(r.motivo) : ""}</td>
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
    await carregarBiblioteca();
  } else {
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
