// Lê o texto de um documento Word (.docx) no navegador, sem bibliotecas de fora.
//
// Um .docx é um arquivo zip com XML dentro. Aqui: abre o zip (só o necessário), descompacta
// cabeçalhos, corpo e rodapés com o DecompressionStream do próprio navegador e junta o texto,
// um parágrafo por linha e com tabulações preservadas ("Nome (supervisão)<tab>Nome (Consultor)").

const LIMITE_XML = 50 * 1024 * 1024; // 50 MB descompactados por parte: barra arquivos "bomba"
const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

/** Índice do zip: nome -> { metodo, tamanho, inicio }. */
function lerZip(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let fim = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { fim = i; break; }
  }
  if (fim < 0) throw new Error("Arquivo .docx inválido ou corrompido.");
  const total = dv.getUint16(fim + 10, true);
  let p = dv.getUint32(fim + 16, true);
  const indice = new Map();
  const nomeDe = new TextDecoder();
  for (let n = 0; n < total; n++) {
    if (p + 46 > bytes.length || dv.getUint32(p, true) !== 0x02014b50) throw new Error("Arquivo .docx inválido ou corrompido.");
    const metodo = dv.getUint16(p + 10, true);
    const tamanho = dv.getUint32(p + 20, true);
    const lenNome = dv.getUint16(p + 28, true), lenExtra = dv.getUint16(p + 30, true), lenComent = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    indice.set(nomeDe.decode(bytes.subarray(p + 46, p + 46 + lenNome)), { metodo, tamanho, local });
    p += 46 + lenNome + lenExtra + lenComent;
  }
  return { bytes, dv, indice };
}

async function extrair(zip, nome) {
  const e = zip.indice.get(nome);
  const { dv, bytes } = zip;
  if (dv.getUint32(e.local, true) !== 0x04034b50) throw new Error("Arquivo .docx inválido ou corrompido.");
  const inicio = e.local + 30 + dv.getUint16(e.local + 26, true) + dv.getUint16(e.local + 28, true);
  const dados = bytes.subarray(inicio, inicio + e.tamanho);
  if (e.metodo === 0) return new TextDecoder().decode(dados);
  if (e.metodo !== 8) throw new Error("Este .docx usa uma compressão não suportada.");
  const leitor = new Blob([dados]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const pedacos = [];
  let soma = 0;
  for (;;) {
    const { done, value } = await leitor.read();
    if (done) break;
    soma += value.length;
    if (soma > LIMITE_XML) { await leitor.cancel(); throw new Error("Documento grande demais."); }
    pedacos.push(value);
  }
  const tudo = new Uint8Array(soma);
  let pos = 0;
  for (const c of pedacos) { tudo.set(c, pos); pos += c.length; }
  return new TextDecoder().decode(tudo);
}

/** Texto do XML do Word: um parágrafo por linha (parágrafos dentro de caixas de texto saem em linha própria). */
function textoDoXml(xml) {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (doc.getElementsByTagName("parsererror").length) throw new Error("Arquivo .docx inválido ou corrompido.");
  const linhas = [];
  const pilha = [];
  const andar = (no) => {
    for (let filho = no.firstChild; filho; filho = filho.nextSibling) {
      if (filho.nodeType !== 1) continue;
      const nome = filho.namespaceURI === W ? filho.localName : "";
      if (nome === "p") {
        pilha.push([]);
        andar(filho);
        linhas.push(pilha.pop().join(""));
      } else if (nome === "t") {
        pilha.at(-1)?.push(filho.textContent);
      } else if (nome === "tab") {
        pilha.at(-1)?.push("\t");
      } else if (nome === "br" || nome === "cr") {
        pilha.at(-1)?.push("\n");
      } else if (nome !== "instrText" && nome !== "delText") { // campos e texto apagado (revisão) ficam de fora
        andar(filho);
      }
    }
  };
  andar(doc);
  return linhas.join("\n");
}

/** Lê um .docx e devolve { texto, paginas, metodo: "docx" }. */
export async function lerDocx(arquivo) {
  const zip = lerZip(new Uint8Array(await arquivo.arrayBuffer()));
  if (!zip.indice.has("word/document.xml")) throw new Error("Arquivo .docx inválido ou corrompido.");
  const nomes = [...zip.indice.keys()];
  const parte = (re) => nomes.filter((n) => re.test(n)).sort();
  // Cabeçalho primeiro (nos modelos o título pode estar nele), depois o corpo e os rodapés.
  const ordem = [...parte(/^word\/header\d*\.xml$/), "word/document.xml", ...parte(/^word\/footer\d*\.xml$/)];
  const partes = [];
  for (const n of ordem) partes.push(textoDoXml(await extrair(zip, n)));

  let paginas = 1;
  if (zip.indice.has("docProps/app.xml")) {
    const m = /<Pages>(\d+)<\/Pages>/.exec(await extrair(zip, "docProps/app.xml"));
    if (m) paginas = Number(m[1]) || 1;
  }
  return { texto: partes.filter((t) => t.trim()).join("\n"), paginas, metodo: "docx" };
}
