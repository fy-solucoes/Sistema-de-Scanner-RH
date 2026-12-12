// Função da Vercel: recebe as imagens das páginas de UM documento e devolve os campos lidos pela IA (Claude).
//
// - A chave da API fica só aqui, na variável de ambiente ANTHROPIC_API_KEY da Vercel. Nunca vai ao navegador.
// - Para ninguém de fora gastar créditos, cada pedido precisa do código de acesso (variável CODIGO_ACESSO),
//   que o RH digita uma vez no sistema.
// - Nada é guardado aqui: a função lê, responde e esquece. O CID nunca é devolvido (só se consta ou não).

import Anthropic from "@anthropic-ai/sdk";
import { timingSafeEqual } from "node:crypto";

const MODELO = "claude-opus-5-5";
const MAX_PAGINAS = 4;
const MAX_BYTES_IMAGEM = 2_000_000; // por página, já em base64
const MAX_BYTES_TOTAL = 4_000_000;  // a Vercel recusa pedidos acima de 4,5 MB

const client = new Anthropic(); // lê ANTHROPIC_API_KEY do ambiente

const TEXTO = { type: "string" };
const ESQUEMA = {
  type: "object",
  additionalProperties: false,
  required: ["tipo", "confianca", "legibilidade", "data_documento", "colaborador", "supervisor_coordenador", "motivo", "atestado", "observacoes_leitura"],
  properties: {
    tipo: { type: "string", enum: ["Advertência", "Suspensão", "Feedback/Avaliação", "Atestado", "Não identificado"] },
    confianca: { type: "string", enum: ["alta", "media", "baixa"] },
    legibilidade: { type: "string", enum: ["boa", "parcial", "ruim"] },
    data_documento: TEXTO,
    colaborador: TEXTO,
    supervisor_coordenador: TEXTO,
    motivo: { type: "string", enum: ["", "Atraso", "Atestado fora de prazo", "Uso de celular na empresa", "Mal procedimento", "Marcação de ponto incorreta", "Outro"] },
    observacoes_leitura: TEXTO,
    atestado: {
      type: "object",
      additionalProperties: false,
      required: ["paciente", "dias", "dias_extenso", "inicio", "fim_escrito", "emissao", "tipo_atestado", "horas", "medico", "conselho",
        "registro", "uf", "especialidade_escrita", "clinica", "endereco", "telefone", "cnpj", "cnes", "cid_consta", "assinatura", "rasura"],
      properties: {
        paciente: TEXTO,
        dias: { type: "integer" },
        dias_extenso: { type: "integer" },
        inicio: TEXTO,
        fim_escrito: TEXTO,
        emissao: TEXTO,
        tipo_atestado: { type: "string", enum: ["", "Afastamento", "Comparecimento (horas)", "Acompanhante"] },
        horas: TEXTO,
        medico: TEXTO,
        conselho: { type: "string", enum: ["", "CRM", "CRO", "Outro"] },
        registro: TEXTO,
        uf: TEXTO,
        especialidade_escrita: TEXTO,
        clinica: TEXTO,
        endereco: TEXTO,
        telefone: TEXTO,
        cnpj: TEXTO,
        cnes: TEXTO,
        cid_consta: { type: "boolean" },
        assinatura: { type: "string", enum: ["Física", "Carimbo", "Física e carimbo", "Digital", "Digital / QR code", "Sem assinatura", "Ilegível"] },
        rasura: { type: "boolean" },
      },
    },
  },
};

const INSTRUCOES = `Você lê documentos de RH da FY Soluções (Recife/PE): fotos e escaneamentos, muitas vezes tortos, amassados ou escritos à mão. Leia com atenção, inclusive letra de mão, e devolva os campos pedidos.

Regras:
- Copie só o que está escrito. Não invente nem complete. Campo ausente ou ilegível: "" (texto) ou -1 (número).
- Datas sempre em dd/mm/aaaa. Ano com 2 dígitos ("12-03-26") é 20xx.
- Nomes de pessoas com iniciais maiúsculas ("ALEXSANDRO GONCALVES" -> "Alexsandro Goncalves"), sem rótulos grudados ("Sexo", "Pront", "CPF").
- tipo: Advertência, Suspensão (cartas disciplinares da FY têm o mesmo modelo, muda só o título), Feedback/Avaliação ("Avaliação do consultor"), Atestado (atestado médico, odontológico ou declaração de comparecimento).
- data_documento: a data de emissão do documento (normalmente a da linha "Cidade, dd de mês de aaaa" ou "Data:"), não datas de nascimento, atendimento anterior ou período.
- colaborador: o funcionário a quem o documento se refere (advertido, avaliado, paciente do atestado). Em atestados é o paciente. Nunca o médico, o cliente citado ou os pais/responsáveis.
- supervisor_coordenador: quem aplica/assina pela empresa (em feedback é o "(supervisão)"). Atestados não têm: "".
- motivo (só advertência/suspensão, senão ""): atraso -> "Atraso"; prazo para entregar atestado -> "Atestado fora de prazo"; celular -> "Uso de celular na empresa"; oferta, cliente ou uso de IA -> "Mal procedimento"; marcação/registro de ponto -> "Marcação de ponto incorreta"; outro motivo -> "Outro".
- atestado: preencha só se tipo = Atestado; nos outros tipos deixe todos os textos "", números -1 e booleanos false, assinatura "Sem assinatura".
  - dias: o número de dias de afastamento escrito em algarismos; dias_extenso: o mesmo número quando escrito por extenso ("dois" -> 2). Se só um dos dois existir, o outro é -1. Comparecimento: dias = 0 e horas = o horário ou a quantidade de horas.
  - inicio: "a partir de" / início do período; fim_escrito: só se o fim estiver escrito; emissao: data em que foi emitido.
  - Cuidado: "Idade: 30 Anos 4 Meses 16 Dias" é idade, não afastamento.
  - conselho/registro/uf: "CRM-PE 41385" -> CRM, 41385, PE; dentista usa CRO. Procure também no carimbo.
  - clinica: nome da unidade/clínica/consultório; endereco e telefone da unidade (não do paciente).
  - cid_consta: true se há código CID ou diagnóstico no documento. NUNCA escreva o código CID nem o diagnóstico em nenhum campo.
  - rasura: true se houver rasura, emenda ou número sobrescrito nos dias ou nas datas.
- legibilidade: como estava o documento para ler. confianca: sua confiança geral na leitura.
- observacoes_leitura: em português, curto, o que ficou duvidoso (ex.: "nome do paciente parcialmente ilegível"). Sem CID nem diagnóstico.`;

function codigoValido(recebido) {
  const certo = process.env.CODIGO_ACESSO || "";
  if (!certo || typeof recebido !== "string") return false;
  const a = Buffer.from(recebido), b = Buffer.from(certo);
  return a.length === b.length && timingSafeEqual(a, b);
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ erro: "Use POST." });
  if (!process.env.ANTHROPIC_API_KEY || !process.env.CODIGO_ACESSO)
    return res.status(503).json({ erro: "Leitura por IA não configurada na Vercel (faltam ANTHROPIC_API_KEY e CODIGO_ACESSO)." });
  if (!codigoValido(req.headers["x-codigo-acesso"])) return res.status(401).json({ erro: "Código de acesso da IA incorreto." });

  const { paginas, texto } = req.body || {};
  const imagens = Array.isArray(paginas) ? paginas.slice(0, MAX_PAGINAS) : [];
  if (!imagens.length && !(typeof texto === "string" && texto.trim()))
    return res.status(400).json({ erro: "Nenhuma página recebida." });
  if (imagens.some((p) => typeof p !== "string" || p.length > MAX_BYTES_IMAGEM || !/^[A-Za-z0-9+/=]+$/.test(p))
      || imagens.reduce((t, p) => t + p.length, 0) > MAX_BYTES_TOTAL)
    return res.status(400).json({ erro: "Imagem inválida ou grande demais." });

  const conteudo = [
    ...imagens.map((data) => ({ type: "image", source: { type: "base64", media_type: "image/jpeg", data } })),
    ...(typeof texto === "string" && texto.trim() ? [{ type: "text", text: "Texto do documento (Word):\n\n" + texto.slice(0, 60000) }] : []),
    { type: "text", text: "Leia este documento e devolva os campos." },
  ];

  try {
    const resposta = await client.beta.messages.create({
      model: MODELO,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: INSTRUCOES,
      output_config: { effort: "medium", format: { type: "json_schema", schema: ESQUEMA } },
      messages: [{ role: "user", content: conteudo }],
    });
    if (resposta.stop_reason === "refusal") return res.status(422).json({ erro: "A IA recusou ler este documento." });
    if (resposta.stop_reason === "max_tokens") return res.status(502).json({ erro: "Resposta da IA incompleta." });
    const bloco = resposta.content.find((b) => b.type === "text");
    const campos = JSON.parse(bloco?.text || "null");
    if (!campos) return res.status(502).json({ erro: "A IA não devolveu os campos." });
    return res.status(200).json({ campos, modelo: resposta.model });
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) return res.status(502).json({ erro: "Chave da API da Anthropic inválida (ANTHROPIC_API_KEY)." });
    if (e instanceof Anthropic.RateLimitError) return res.status(429).json({ erro: "Muitos pedidos à IA agora. Tente de novo em instantes." });
    if (e instanceof Anthropic.BadRequestError) return res.status(502).json({ erro: "Pedido recusado pela API: " + e.message });
    if (e instanceof Anthropic.APIError) return res.status(502).json({ erro: `Erro da API (${e.status}).` });
    if (e instanceof SyntaxError) return res.status(502).json({ erro: "Resposta da IA em formato inesperado." });
    return res.status(500).json({ erro: "Falha ao falar com a IA." });
  }
}

