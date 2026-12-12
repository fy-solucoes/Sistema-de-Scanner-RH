// Classifica o documento e extrai data, colaborador e supervisor/coordenador.
//
// Tradução fiel de sistema/classificador.py (versão Python). Os dois têm que dar o MESMO
// resultado: tests/paridade.mjs confere isso em todos os casos de teste do Python.
//
// Trabalha sobre texto de OCR, que costuma perder acentos, trocar letras (l/1/I, O/0, rn/m)
// e trocar ":" por ";". Por isso:
// - as comparações usam a versão "normalizada" do texto (minúsculas, sem acento), que tem
//   sempre o mesmo tamanho do original: uma posição achada nela vale no texto original,
//   de onde os nomes são recortados com acento;
// - as palavras-chave do tipo são comparadas numa versão "dobrada", onde l/1/| viram i,
//   0 vira o e rn vira m, nos dois lados.

// ============================================================== normalização

/** Minúsculas e sem acento, com o MESMO número de caracteres do texto original. */
export function normalizar(texto) {
  let saida = "";
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    let d = c.normalize("NFKD").replace(/[̀-ͯ]/g, "");
    d = (d || c).toLowerCase();
    saida += d ? d[0] : c;
  }
  return saida;
}

const traduzir = (texto, mapa) => texto.replace(/./gs, (c) => mapa[c] ?? c);
const DOBRA = { l: "i", 1: "i", "|": "i", "!": "i", 0: "o" };
const DOBRA_PADRAO = { l: "i", 1: "i", 0: "o" }; // "|" e "!" são sintaxe do padrão

/** Junta letras que o OCR confunde. Usado só para achar palavras-chave do tipo. */
function dobrar(norm) {
  return traduzir(norm.replaceAll("rn", "m"), DOBRA);
}

// ============================================================== tipo do documento

// Palavras-chave por tipo: [padrão, peso]. Escritas sem acento e em minúsculas.
export const PALAVRAS = {
  "Suspensão": [
    [String.raw`suspensao\s+disciplinar`, 5], [String.raw`\bsuspensao\b`, 3],
    [String.raw`\bsuspens[oa]s?\b`, 2], [String.raw`\bsuspender\b`, 2],
  ],
  "Advertência": [
    [String.raw`advertencia\s+(?:disciplinar|escrita|formal|verbal)`, 5], [String.raw`\badvertencia\b`, 3],
    [String.raw`\badvertid[oa]\b`, 2], [String.raw`\badvertimos\b`, 2],
  ],
  "Feedback/Avaliação": [
    [String.raw`avaliacao\s+de\s+desempenho`, 5], [String.raw`\bfeed\s?back\b`, 4],
    [String.raw`\bavaliacao\b`, 3], [String.raw`\bavaliad[oa]\b`, 2], [String.raw`\bavaliador\b`, 2],
    [String.raw`pontos?\s+(?:fortes?|de\s+melhoria|a\s+desenvolver)`, 3],
    [String.raw`plano\s+de\s+(?:acao|desenvolvimento)`, 2], [String.raw`\bcompetencias?\b`, 1],
  ],
  "Atestado": [
    [String.raw`atestado\s+medico`, 6], [String.raw`\batestado\b`, 4], [String.raw`\batesto\b`, 4],
    [String.raw`\bcid(?:[\s\-:]|10)`, 3], [String.raw`\bcrm\b`, 3], [String.raw`\brepouso\b`, 2],
    [String.raw`\bpaciente\b`, 2], [String.raw`atestado\s+de\s+comparecimento`, 5],
  ],
};
export const TIPOS = Object.keys(PALAVRAS);
const PALAVRAS_DOBRADAS = Object.fromEntries(TIPOS.map((t) => [t,
  PALAVRAS[t].map(([p, w]) => [new RegExp(traduzir(p.replaceAll("rn", "m"), DOBRA_PADRAO), "g"), w])]));

// Título: linhas curtas (até 8 palavras), sem ":", entre as 10 primeiras linhas com texto.
// (Nos modelos da FY o título vem depois do cabeçalho: logo, CNPJ e endereço.)
const LINHAS_TOPO = 10;
const MAX_PALAVRAS_TITULO = 8;
const PESO_TITULO = 3;

const palavrasDe = (s) => s.split(/\s+/).filter(Boolean);

function titulo(norm) {
  const linhas = norm.split(/\r\n|\r|\n/).map((l) => l.trim()).filter(Boolean).slice(0, LINHAS_TOPO);
  return linhas.filter((l) => !l.includes(":") && palavrasDe(l).length <= MAX_PALAVRAS_TITULO).join("\n");
}

function pontuar(textoDobrado) {
  const r = {};
  for (const t of TIPOS) {
    r[t] = PALAVRAS_DOBRADAS[t].reduce((soma, [p, w]) => soma + w * (textoDobrado.match(p) || []).length, 0);
  }
  return r;
}

export function classificar(texto) {
  const norm = normalizar(texto);
  const corpo = pontuar(dobrar(norm));
  const tit = pontuar(dobrar(titulo(norm)));
  const pontos = Object.fromEntries(TIPOS.map((t) => [t, corpo[t] + PESO_TITULO * tit[t]]));

  const ordem = [...TIPOS].sort((a, b) => (tit[b] - tit[a]) || (pontos[b] - pontos[a]));
  const [melhor, segundo] = ordem;
  if (pontos[melhor] === 0) return { tipo: null, pontos, confianca: "baixa" };

  let confianca;
  if (tit[melhor] > 0 && tit[segundo] === 0) {
    confianca = pontos[melhor] >= 10 ? "alta" : "media";
  } else if (tit[melhor] > tit[segundo] || pontos[melhor] > pontos[segundo]) {
    confianca = pontos[melhor] >= 2 * Math.max(pontos[segundo], 1) && pontos[melhor] >= 10 ? "alta" : "media";
  } else {
    confianca = "baixa";
  }
  return { tipo: melhor, pontos, confianca };
}

// ============================================================== nomes

const CARGO_GESTOR = String.raw`(?:supervisor|coordenador|gestor|lider|gerente|encarregad[oa]|chefe|avaliador)(?:a|\(a\))?`;
const QUALIFICADOR = String.raw`(?:\s+(?:imediat[oa]|diret[oa]|responsavel|da\s+area|do\s+setor))?`;
const ROTULO_GESTOR = String.raw`(?:nome\s+do\(?a?\)?\s+` + CARGO_GESTOR + "|" + CARGO_GESTOR + QUALIFICADOR + String.raw`|superior\s+imediat[oa])`;
const CARGO_COLAB = String.raw`(?:colaborador|funcionari[oa]|empregad[oa]|avaliad[oa])(?:a|\(a\))?`;
const ROTULO_COLAB = String.raw`(?:nome\s+do\(?a?\)?\s+` + CARGO_COLAB + "|" + CARGO_COLAB + String.raw`|paciente|nome(?:\s+completo)?)`;
const SEPARADOR = String.raw`\s*[:;\-]\s*`; // OCR costuma ler ":" como ";"

// Onde o nome termina numa linha "Rótulo: Nome ..."
const FIM_NOME = new RegExp(
  String.raw`\s*(?:,|;|:|\||\d|\bportador|\binscrit|\bcpf\b|\bmatricula\b|\bmat\b|\bcargo\b|\bfuncao\b|` +
  String.raw`\bsetor\b|\bdepartamento\b|\bdepto\b|\bunidade\b|\bfilial\b|\bturno\b|\badmissao\b|\bregistro\b|` +
  String.raw`\bchapa\b|\bctps\b|\brg\b|\bcrm\b|\bdata\b|\bque\b|\bpor\b|\bassinatura\b|` +
  ROTULO_GESTOR + String.raw`\s*[:;]|` + ROTULO_COLAB + String.raw`\s*[:;]|$)`);
const CONECTIVOS = new Set(["da", "de", "do", "das", "dos", "e"]);
// Em texto todo em MAIÚSCULAS não dá para parar na primeira minúscula: para nestas palavras.
const PARADAS = new Set([
  "esteve", "estava", "esta", "foi", "sera", "seja", "que", "por", "pelo", "pela", "no", "na", "nos", "nas",
  "em", "sem", "ao", "aos", "nao", "ja", "tem", "teve", "compareceu", "faltou", "fica", "ficou", "devera",
  "portador", "portadora", "inscrito", "inscrita", "necessita", "necessitando", "conforme", "para", "com",
  // Rótulos de formulário que o OCR gruda depois do nome ("NOME: FULANO DE TAL   Sexo: M", "Pront.: 123")
  "sexo", "pront", "prontuario", "cpf", "rg", "idade", "nascimento", "cns", "matricula", "telefone", "endereco",
]);

const ehMinuscula = (c) => c !== c.toUpperCase() && c === c.toLowerCase();

function maiuscula(p) {
  if (CONECTIVOS.has(normalizar(p))) return p.toLowerCase();
  if (/^d'/i.test(p)) return "d'" + p.slice(2, 3).toUpperCase() + p.slice(3).toLowerCase(); // d'Ávila
  return p.split("'").map((s) => s.slice(0, 1).toUpperCase() + s.slice(1).toLowerCase()).join("'"); // Sant'Anna
}

function limparNome(bruto, minimo = 2) {
  let nome = bruto.replace(/[^A-Za-zÀ-ÿ' ]/g, " ");
  nome = nome.replace(/(?<![A-Za-zÀ-ÿ])'|'(?![A-Za-zÀ-ÿ])/g, " "); // apóstrofo solto é lixo de OCR
  const palavras = [];
  for (const p of palavrasDe(nome)) {
    const n = normalizar(p);
    if (PARADAS.has(n)) break;
    // Em texto corrido o nome acaba na primeira palavra minúscula ("... Gomes esteve sob").
    if (ehMinuscula(p[0]) && !CONECTIVOS.has(n) && !n.startsWith("d'")) break;
    palavras.push(p);
  }
  while (palavras.length && CONECTIVOS.has(normalizar(palavras.at(-1)))) palavras.pop();
  if (palavras.length < minimo || palavras.length > 8 || CONECTIVOS.has(normalizar(palavras[0]))) return "";
  return palavras.map(maiuscula).join(" ");
}

/** Recorta um nome a partir de `inicio` até o fim da linha ou de um marcador. */
function nomeApos(texto, inicio, minimo = 2) {
  const trecho = texto.slice(inicio, inicio + 120).split("\n")[0];
  const corte = FIM_NOME.exec(normalizar(trecho));
  return limparNome(corte ? trecho.slice(0, corte.index) : trecho, minimo);
}

/** Primeiro nome válido logo depois de alguma ocorrência de `padrao` (no texto normalizado). */
function primeiroNome(texto, padrao, ignorar = null, minimo = 2) {
  const norm = normalizar(texto);
  const fim = ignorar ? new RegExp(ignorar + String.raw`\s*$`) : null;
  for (const m of norm.matchAll(new RegExp(padrao, "g"))) {
    if (fim && fim.test(norm.slice(Math.max(0, m.index - 30), m.index))) continue;
    const nome = nomeApos(texto, m.index + m[0].length, minimo);
    if (nome) return nome;
  }
  return "";
}

const LIXO_BORDA = new Set(" \t|:'\"“”‘’—–-_.=*•");
function aparar(s) {
  let a = 0, b = s.length;
  while (a < b && LIXO_BORDA.has(s[a])) a++;
  while (b > a && LIXO_BORDA.has(s[b - 1])) b--;
  return s.slice(a, b);
}
const LINHA_DADOS = /\b(?:cpf|rg|matricula|mat|re|crm|ctps|registro)\b|\d/;

/** Bloco de assinatura: nome numa linha e, abaixo, o cargo (linhas de dados no meio são puladas). */
function porAssinatura(texto, cargo) {
  const linhas = texto.split(/\r\n|\r|\n/).map(aparar);
  const cargoNoInicio = new RegExp(String.raw`^\(?(?:ass(?:inatura|\.)?\s+d[oa]\s+)?` + cargo + String.raw`\b`);
  const rotuloNoInicio = new RegExp(String.raw`^\(?(?:` + ROTULO_COLAB + "|" + ROTULO_GESTOR + String.raw`)\b`);
  for (let i = 0; i < linhas.length; i++) {
    const linha = linhas[i];
    if (!i || linha.includes(":") || palavrasDe(linha).length > 6) continue;
    if (!cargoNoInicio.test(normalizar(linha))) continue;
    for (let j = i - 1; j > Math.max(-1, i - 5); j--) {
      const anterior = linhas[j];
      if (!anterior || LINHA_DADOS.test(normalizar(anterior))) continue;
      if (anterior.includes(":") || rotuloNoInicio.test(normalizar(anterior))) break;
      const nome = limparNome(anterior);
      if (nome) return nome;
      break;
    }
  }
  return "";
}

// Cargo entre parênteses depois do nome: "Daniele Jandira (supervisão)   Adriano Alexandre (Consultor)"
const CARGO_GESTOR_PARENTESES = new RegExp(String.raw`^(?:supervis(?:or|ora|ao)|coordena(?:dor|dora|cao)|gestor|gestora|lider|lideranca|gerente|` +
  String.raw`gerencia|encarregad[oa]|chefe|avaliador|avaliadora)`);
const NAO_E_COLABORADOR = /^(?:testemunhas?|rh|recursos\s+humanos|empresa|empregador|diretor|diretora|diretoria|pe|[a-z]{2})$/;
const NOME_E_CARGO = /([^()\t\n]*?)\(\s*([^()\n]{2,40}?)\s*\)/g;

/** [[nome, cargo normalizado]] para cada "Nome (cargo)". O nome começa depois de tab, 2+ espaços ou ")". */
function nomesComCargo(texto) {
  const achados = [];
  for (const m of texto.matchAll(NOME_E_CARGO)) {
    const antes = m[1].split(/\t| {2,}|\)/).at(-1);
    const nome = limparNome(antes);
    if (nome) achados.push([nome, stripChars(normalizar(m[2]), " .:")]);
  }
  return achados;
}

function stripChars(s, chars) {
  let a = 0, b = s.length;
  while (a < b && chars.includes(s[a])) a++;
  while (b > a && chars.includes(s[b - 1])) b--;
  return s.slice(a, b);
}

/** Nomes da linha PARTICIPANTES: no modelo da FY o primeiro conduz (supervisão), o segundo é o colaborador. */
function participantes(texto) {
  const m = /\bparticipantes\b\s*[:;\-]?\s*/.exec(normalizar(texto));
  if (!m) return [];
  const resto = texto.slice(m.index + m[0].length).replace(/^[ \t\n]+/, "");
  const linha = resto.split("\n")[0];
  return linha.split(/\s*(?:&|\/|,|;|\be\b)\s*/).map((p) => limparNome(p)).filter(Boolean);
}

export function extrairSupervisor(texto) {
  // 1) "Supervisor: Nome", "Gestor Imediato: Nome"
  let nome = primeiroNome(texto, String.raw`\b` + ROTULO_GESTOR + String.raw`(?:\s*[\-/]?\s*nome)?` + SEPARADOR);
  if (nome) return nome;
  // 2) Título de seção com o cargo e, na linha de baixo, "Nome: ..."
  nome = primeiroNome(texto, String.raw`\b` + CARGO_GESTOR + String.raw`[^\n:]{0,30}\n\s*nome(?:\s+completo)?` + SEPARADOR);
  if (nome) return nome;
  // 3) "Nome (supervisão)" na linha de assinaturas
  for (const [n, cargo] of nomesComCargo(texto)) {
    if (CARGO_GESTOR_PARENTESES.test(cargo)) return n;
  }
  // 4) Bloco de assinatura
  nome = porAssinatura(texto, CARGO_GESTOR);
  if (nome) return nome;
  // 5) Linha PARTICIPANTES: o primeiro nome
  const p = participantes(texto);
  return p.length >= 2 ? p[0] : "";
}

export function extrairColaborador(texto) {
  // 1) "Colaborador: Nome". Um "Nome:" logo depois de um cargo de gestão é do gestor.
  let nome = primeiroNome(texto, String.raw`\b` + ROTULO_COLAB + SEPARADOR, CARGO_GESTOR + String.raw`[^\n:]{0,30}[\-/\n]?\s*`);
  if (nome) return nome;
  // 2) "Ao Sr. Fulano", "atesto que o(a) Sr(a). Fulano"
  //    Nos modelos da FY vem só o primeiro nome ("Ao Sr(a). EDUARDO"): aqui um nome só já vale.
  nome = primeiroNome(texto, String.raw`\b(?:sr|sra|senhor|senhora)\.?(?:\(a\)\.?)?\s+`, null, 1);
  if (nome) return nome;
  // 2b) "Nome (Consultor)": o cargo entre parênteses que não é de gestão
  for (const [n, cargo] of nomesComCargo(texto)) {
    if (!CARGO_GESTOR_PARENTESES.test(cargo) && !NAO_E_COLABORADOR.test(cargo)) return n;
  }
  // 3) Texto corrido: "advertimos o colaborador Fulano", "atesto ... que Fulano esteve"
  nome = primeiroNome(texto, String.raw`\b(?:o|a|ao|a)\s+` + CARGO_COLAB + String.raw`\s+`);
  if (nome) return nome;
  nome = primeiroNome(texto, String.raw`\batest[oa]\b[^\n]{0,40}?\bque\s+(?:o\(a\)\s+|o\s+|a\s+)?`);
  if (nome) return nome;
  // 4) Bloco de assinatura
  nome = porAssinatura(texto, CARGO_COLAB);
  if (nome) return nome;
  // 5) Linha PARTICIPANTES: o segundo nome
  const p = participantes(texto);
  return p.length >= 2 ? p[1] : "";
}

// ============================================================== data

const MESES = {
  janeiro: 1, fevereiro: 2, marco: 3, abril: 4, maio: 5, junho: 6,
  julho: 7, agosto: 8, setembro: 9, outubro: 10, novembro: 11, dezembro: 12,
};
const NUMERICA = String.raw`(\d{1,2})\s?[/.\-]\s?(\d{1,2})\s?[/.\-]\s?(\d{4}|\d{2})\b`;
const EXTENSO = String.raw`(\d{1,2})[o°]?\s+de\s+([a-z]+)\s+de\s+(\d{4})\b`;
// Palavras que, logo antes de uma data, indicam período ou ocorrência, não a emissão.
const ANTES_DE_PERIODO = /\b(?:de|a|ate|entre|dias?|periodo|admissao|ocorrencia|ocorrido|em)\s*$/;

/** 'o5/12/2o26' -> '05/12/2026' (OCR troca 0 por O e 1 por l/I). */
function corrigirDigitos(norm) {
  return norm.replace(/\b[\doil]{1,2}\s?[/.\-]\s?[\doil]{1,2}\s?[/.\-]\s?[\doil]{2,4}\b/g,
    (s) => (/\d/.test(s) ? traduzir(s, { o: "0", i: "1", l: "1" }) : s));
}

// Semelhança entre palavras igual à do difflib do Python (SequenceMatcher.ratio).
function blocosIguais(a, b) {
  let melhor = [0, 0, 0];
  for (let i = 0; i < a.length; i++) {
    for (let j = 0; j < b.length; j++) {
      let k = 0;
      while (i + k < a.length && j + k < b.length && a[i + k] === b[j + k]) k++;
      if (k > melhor[2]) melhor = [i, j, k];
    }
  }
  const [i, j, k] = melhor;
  if (!k) return 0;
  return k + blocosIguais(a.slice(0, i), b.slice(0, j)) + blocosIguais(a.slice(i + k), b.slice(j + k));
}
const semelhanca = (a, b) => (a.length + b.length ? (2 * blocosIguais(a, b)) / (a.length + b.length) : 1);

function mes(palavra) {
  if (palavra in MESES) return MESES[palavra];
  let melhor = null, nota = 0.75;
  for (const m of Object.keys(MESES)) {
    const r = semelhanca(palavra, m);
    if (r >= nota && (melhor === null || r > nota)) { melhor = m; nota = r; }
  }
  return melhor ? MESES[melhor] : null;
}

function formatar(dia, mesNum, ano) {
  if (mesNum === null || mesNum === undefined) return "";
  const d = parseInt(dia, 10), m = parseInt(mesNum, 10);
  if (!(d >= 1 && d <= 31 && m >= 1 && m <= 12)) return "";
  const a = ano.length === 4 ? ano : "20" + ano;
  return `${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}/${a}`;
}

/** Todas as datas [posição, dd/mm/aaaa], por extenso ou numéricas, precedidas de `prefixo`. */
function datas(norm, prefixo = "") {
  const achadas = [];
  for (const m of norm.matchAll(new RegExp(prefixo + EXTENSO, "gd"))) {
    const d = formatar(m[1], mes(m[2]), m[3]);
    if (d) achadas.push([m.indices[1][0], d]);
  }
  for (const m of norm.matchAll(new RegExp(prefixo + String.raw`\b` + NUMERICA, "gd"))) {
    const d = formatar(m[1], m[2], m[3]);
    if (d) achadas.push([m.indices[1][0], d]);
  }
  return achadas.sort((x, y) => x[0] - y[0] || (x[1] < y[1] ? -1 : x[1] > y[1] ? 1 : 0));
}

/** Data do documento (emissão) em dd/mm/aaaa. Mesma ordem de preferência do Python. */
export function extrairData(texto) {
  const norm = corrigirDigitos(normalizar(texto).replaceAll("rn", "m"));

  const cidade = datas(norm, String.raw`[a-z]{3,}(?:\s*\([a-z]{2}\))?\s*,\s*(?:em\s+)?`); // "Recife (PE), 27 de..."
  if (cidade.length) return cidade.at(-1)[1];

  const rotulo = datas(norm, String.raw`\bdata\s*(?:do\s+documento|da\s+emissao|de\s+emissao)?\s*[:;\-]\s*`);
  if (rotulo.length) return rotulo[0][1];

  const extenso = [...norm.matchAll(new RegExp(EXTENSO, "g"))].map((m) => formatar(m[1], mes(m[2]), m[3])).filter(Boolean);
  if (extenso.length) return extenso.at(-1);

  const numericas = [...norm.matchAll(new RegExp(String.raw`\b` + NUMERICA, "g"))]
    .map((m) => [m.index, formatar(m[1], m[2], m[3])]).filter(([, d]) => d);
  if (!numericas.length) return "";
  const foraDePeriodo = numericas.filter(([p]) => !ANTES_DE_PERIODO.test(norm.slice(Math.max(0, p - 15), p))).map(([, d]) => d);
  return (foraDePeriodo.length ? foraDePeriodo : numericas.map(([, d]) => d)).at(-1);
}

// ============================================================== motivo (advertência e suspensão)

// Categoria do motivo: [padrão no texto normalizado, peso]. Para criar uma categoria nova,
// acrescente aqui e repita em sistema/classificador.py. Em empate vale a que vem primeiro.
export const MOTIVOS = {
  "Atestado fora de prazo": [
    [String.raw`atestados?\b[^.\n]{0,80}\b(?:prazo|atras\w*|intempestiv\w*)`, 10],
    [String.raw`\b(?:prazo|atras\w*)\b[^.\n]{0,80}\batestados?\b`, 10],
  ],
  "Marcação de ponto incorreta": [
    [String.raw`\b(?:marcac\w*|registr\w*|batida|bater|marcar)\s+(?:d[oe]\s+|o\s+)?ponto\b`, 6],
    [String.raw`\b(?:folha|cartao|espelho)\s+de\s+ponto\b`, 6],
    [String.raw`\bponto\s+(?:eletronico|biometrico|digital)\b`, 6],
  ],
  "Uso de celular na empresa": [
    [String.raw`\bcelular(?:es)?\b`, 4], [String.raw`\bsmartphones?\b`, 4], [String.raw`\bwhats\s?app\b`, 3],
    [String.raw`\btelefone\s+(?:pessoal|particular)\b`, 4],
  ],
  "Mal procedimento": [
    [String.raw`\bofertas?\b`, 2], [String.raw`\bclientes?\b`, 2],
    [String.raw`\binteligencia\s+artificial\b`, 6], [String.raw`\bchat\s?gpt\b`, 6],
    [String.raw`\b(?:uso|usou|usar|utilizou|utilizacao|utilizar)\s+(?:de\s+|da\s+|a\s+)?(?:ia|i\.a\.?)(?![a-z])`, 6],
  ],
  "Atraso": [
    [String.raw`\batras(?:o|os|ou|ada|ado|adas|ados|ar|ou-se)\b`, 3],
    [String.raw`\bhorario\s+de\s+(?:entrada|chegada|inicio)\b`, 2],
  ],
};
const MOTIVOS_RE = Object.entries(MOTIVOS).map(([cat, regras]) => [cat, regras.map(([p, w]) => [new RegExp(p, "g"), w])]);

/** Só a seção MOTIVO (até ENQUADRAMENTO / ADVERTÊNCIA: / SUSPENSÃO:). Sem a seção, o texto todo. */
function trechoDoMotivo(norm) {
  const m = /\bmotivos?\s*[:;]/.exec(norm);
  if (!m) return norm;
  const depois = norm.slice(m.index + m[0].length);
  const fim = /\n\s*(?:enquadramento|advertencia|suspensao|fundamentacao|penalidade)\b[^\n]{0,20}[:;]/.exec(depois);
  return fim ? depois.slice(0, fim.index) : depois;
}

export function extrairMotivo(texto, tipo) {
  if (tipo !== "Advertência" && tipo !== "Suspensão") return "";
  const trecho = trechoDoMotivo(normalizar(texto));
  let melhor = "", nota = 0;
  for (const [cat, regras] of MOTIVOS_RE) {
    const p = regras.reduce((soma, [re, w]) => soma + w * (trecho.match(re) || []).length, 0);
    if (p > nota) { melhor = cat; nota = p; }
  }
  return melhor;
}

// ============================================================== tudo junto

export function analisar(texto) {
  const c = classificar(texto);
  return {
    tipo: c.tipo || "",
    confianca: c.confianca,
    pontos: c.pontos,
    data: extrairData(texto),
    colaborador: extrairColaborador(texto),
    supervisor_coordenador: extrairSupervisor(texto),
    motivo: extrairMotivo(texto, c.tipo || ""),
  };
}
