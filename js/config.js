// Configuração do sistema web. Não há servidor nem banco online: tudo roda no navegador.

export const VERSAO = "2.1";
export const VERSOES = [
  ["2.1", "12/12/2026", "Leitura com IA (Claude): lê fotos ruins, carimbos e letra de mão. Se a IA falhar, o OCR deste computador lê. Regras do OCR corrigidas (nome com rótulo grudado, dias tirados da idade, UF do CRM, 'o3' lido como 03)."],
  ["2.0", "12/12/2026", "Conferência de atestados: lê dias, datas, médico, CRM, clínica, CID (só se consta) e assinatura de qualquer modelo; aponta alertas e exporta a aba ATESTADOS colorida por status, com resumo."],
  ["1.9", "11/12/2026", "Aceita documentos Word (.docx) além de PDF, com um botão para cada tipo. O Word também é lido no navegador."],
  ["1.8", "11/12/2026", "Lê os modelos da FY: carta de advertência/suspensão (\"Ao Sr(a). NOME\", título depois do cabeçalho) " +
    "e avaliação do consultor (\"Nome (supervisão)\", \"Nome (Consultor)\", linha PARTICIPANTES). " +
    "Nova coluna Motivo: atraso, atestado fora de prazo, uso de celular, marcação de ponto incorreta ou mal procedimento."],
  ["1.7", "11/12/2026", "Sistema 100% web: abre em qualquer computador pelo navegador. Os PDFs são lidos no próprio navegador " +
    "(não são enviados) e as informações ficam numa biblioteca local, criptografada com a senha. " +
    "Exportação em Excel, CSV ou Google Sheets."],
  ["1.6.1", "11/12/2026", "Servidor próprio (VPS) sem Docker."],
  ["1.6", "10/12/2026", "Login com senha e instalação em servidor."],
  ["1.5", "10/12/2026", "Interface no navegador, leitura mais precisa e proteções."],
  ["1.0.1", "10/12/2026", "Confere o idioma português do OCR antes de ler."],
  ["1.0", "10/12/2026", "Primeira versão: pasta de entrada, OCR, tipo, data, colaborador, supervisor e planilha."],
];

// Bibliotecas usadas no navegador (versões fixas: atualizar de propósito, nunca sozinhas).
export const CDN = {
  pdfjs: "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs",
  pdfjsWorker: "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs",
  tesseract: "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.esm.min.js",
  xlsx: "https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs",
  // Versão do SheetJS que grava cores e negrito: usada só na aba ATESTADOS.
  xlsxEstilo: "https://cdn.jsdelivr.net/npm/xlsx-js-style@1.2.0/dist/xlsx.bundle.js",
};
