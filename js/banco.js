// Biblioteca de documentos guardada NO NAVEGADOR deste computador, criptografada com a senha.
//
// - A senha nunca é guardada. Dela sai uma chave (PBKDF2, 310 mil rodadas) que cifra a lista
//   inteira com AES-256-GCM. Sem a senha, o que fica no navegador é ilegível.
// - Cada computador/navegador tem a sua biblioteca. Para levar os dados, use Exportar.
// - Esqueceu a senha: não há como recuperar. A única saída é apagar a biblioteca e começar de novo.

const CHAVE_COFRE = "leitor-rh-cofre";
const RODADAS = 310000;
const ATRASO_ERRO_MS = 1500; // espera depois de senha errada (atrapalha quem tenta adivinhar)

const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const deB64 = (texto) => Uint8Array.from(atob(texto), (c) => c.charCodeAt(0));
const aleatorio = (n) => crypto.getRandomValues(new Uint8Array(n));

async function derivarChave(senha, sal, rodadas) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(senha), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", salt: sal, iterations: rodadas, hash: "SHA-256" },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

let chave = null;   // só na memória, enquanto a página estiver aberta
let sal = null;
let lista = [];
let config = {}; // preferências deste computador (ex.: código da IA), cifradas junto com a lista

const lerCofre = () => JSON.parse(localStorage.getItem(CHAVE_COFRE) || "null");

async function gravar() {
  const iv = aleatorio(12);
  const cifrado = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, chave, new TextEncoder().encode(JSON.stringify({ docs: lista, config })));
  try {
    localStorage.setItem(CHAVE_COFRE, JSON.stringify({ versao: 1, rodadas: RODADAS, sal: b64(sal), iv: b64(iv), dados: b64(cifrado) }));
  } catch (e) {
    throw new Error("O espaço do navegador para a biblioteca acabou. Exporte e apague documentos antigos.");
  }
}

export const MIN_SENHA = 8;

export const banco = {
  /** Já existe biblioteca neste navegador? (senão a tela pede para criar a senha) */
  existe() { return Boolean(lerCofre()); },

  logado() { return Boolean(chave); },

  async criar(senha) {
    if (senha.length < MIN_SENHA) throw new Error(`A senha precisa ter pelo menos ${MIN_SENHA} caracteres.`);
    sal = aleatorio(16);
    chave = await derivarChave(senha, sal, RODADAS);
    lista = [];
    config = {};
    await gravar();
  },

  async entrar(senha) {
    const cofre = lerCofre();
    if (!cofre) throw new Error("Nenhuma biblioteca neste navegador.");
    const s = deB64(cofre.sal);
    const k = await derivarChave(senha, s, cofre.rodadas);
    try {
      const claro = await crypto.subtle.decrypt({ name: "AES-GCM", iv: deB64(cofre.iv) }, k, deB64(cofre.dados));
      const conteudo = JSON.parse(new TextDecoder().decode(claro));
      lista = Array.isArray(conteudo) ? conteudo : conteudo.docs || []; // versões antigas guardavam só a lista
      config = Array.isArray(conteudo) ? {} : conteudo.config || {};
    } catch {
      await new Promise((r) => setTimeout(r, ATRASO_ERRO_MS));
      throw new Error("Senha incorreta.");
    }
    chave = k;
    sal = s;
  },

  sair() { chave = null; lista = []; config = {}; },

  /** Apaga a biblioteca deste navegador (usado em "Esqueci a senha"). */
  apagarTudo() { localStorage.removeItem(CHAVE_COFRE); chave = null; lista = []; config = {}; },

  lerConfig() { return { ...config }; },

  async gravarConfig(novo) {
    const antes = config;
    config = { ...config, ...novo };
    try {
      await gravar();
    } catch (e) {
      config = antes;
      throw e;
    }
  },

  async listar() { return [...lista].sort((a, b) => b.id - a.id); },

  async inserir(doc) {
    const novo = { ...doc, id: Math.max(0, ...lista.map((d) => d.id)) + 1, lido_em: new Date().toISOString() };
    lista.push(novo);
    try {
      await gravar();
    } catch (e) {
      lista.pop();
      throw e;
    }
    return novo;
  },

  async apagar(id) {
    const antes = lista;
    lista = lista.filter((d) => d.id !== id);
    try {
      await gravar();
    } catch (e) {
      lista = antes;
      throw e;
    }
  },
};
