# Como funciona o Leitor de PDF (versão 1.0.1)

O sistema recebe PDFs de documentos de RH, identifica o tipo de cada um e extrai os dados principais.

Para instalar e usar, veja o [LEIA-ME.md](LEIA-ME.md). Este arquivo explica o que acontece por dentro.

## Visão geral

```
 dados/entrada/             você coloca os PDFs aqui
       │
       ▼
 1. RECEBER   leitor.py lista os PDFs da pasta de entrada
       │
       ▼
 2. LER       ocr.py tira o texto de cada página
       │        • a página já tem texto? usa o texto do PDF
       │        • a página é imagem (escaneada)? converte para imagem e roda o OCR (Tesseract)
       ▼
 3. ENTENDER  classificador.py
       │        • identifica o tipo do documento
       │        • extrai a data, o colaborador e o supervisor/coordenador
       ▼
 4. REGISTRAR leitor.py
                • lido com sucesso → move para dados/lidos/ e grava uma linha em dados/leituras.csv
                • PDF não abre     → move para dados/com_erro/
                • sem Tesseract    → para tudo e não move nada
```

## Etapa 1: Receber

Rodar `python leitor.py` sem nenhum argumento processa todos os `.pdf` de `dados/entrada/`, em ordem alfabética.
Arquivos que não são PDF ficam na pasta e são ignorados.

## Etapa 2: Ler o texto (`ocr.py`)

Cada página é tratada separadamente:

| Situação da página | O que o leitor faz |
|---|---|
| Tem texto selecionável (80 caracteres ou mais) | Usa o texto do PDF. É rápido e não tem erro de leitura |
| É imagem (documento escaneado) | Converte a página em imagem de 300 DPI em tons de cinza e lê com o Tesseract em português |

O texto de todas as páginas é juntado num só bloco. O resultado informa se houve OCR (`metodo = ocr`) ou não (`metodo = texto`).

## Etapa 3: Entender o documento (`classificador.py`)

O OCR costuma perder acentos e trocar letras. Por isso o leitor compara tudo numa versão "normalizada" do texto: minúsculas e sem acento.
Assim, "SUSPENSÃO", "Suspensao" e "suspensão" são a mesma palavra.

### Tipo do documento

Cada tipo tem uma lista de palavras-chave com pesos. O leitor soma os pontos de cada tipo, e o que tiver mais pontos vence.

| Tipo | Exemplos de palavras-chave (peso) |
|---|---|
| Suspensão | "suspensão disciplinar" (5), "suspensão" (3), "suspenso/a" (2) |
| Advertência | "advertência disciplinar/escrita/verbal" (5), "advertência" (3), "advertido/a" (2) |
| Feedback/Avaliação | "avaliação de desempenho" (5), "feedback" (4), "avaliação" (3), "pontos fortes / de melhoria" (3) |
| Atestado | "atestado médico" (6), "atestado" (4), "atesto" (4), "CID" (3), "CRM" (3) |

**As palavras nas primeiras 12 linhas valem 4 vezes mais**, porque é ali que fica o título.
Isso resolve casos como uma carta de suspensão que diz "já tendo recebido advertência anterior": o título "SUSPENSÃO" pesa mais.

A **confiança** indica se o resultado está claro:

| Confiança | Quando |
|---|---|
| alta | O vencedor tem pelo menos o dobro dos pontos do segundo colocado e 10 pontos ou mais |
| media | O vencedor está na frente, mas com pouca vantagem |
| baixa | Empate, ou nenhuma palavra-chave encontrada (nesse caso o tipo fica vazio) |

### Data

O leitor procura nesta ordem e para na primeira que encontrar:

1. Data por extenso, como "São Paulo, 05 de dezembro de 2026". Normalmente é a data em que a carta foi emitida.
2. Data logo depois de "Data:", "Data do documento:" ou "Data de emissão:".
3. A **última** data numérica do texto. Não usa a primeira, porque ela costuma ser a data da ocorrência ou do início da suspensão, não a do documento.

Datas impossíveis, como dia 45 ou mês 13, são descartadas. O resultado sai sempre como `dd/mm/aaaa`.

### Colaborador

1. Procura um rótulo seguido do nome: "Colaborador:", "Funcionário:", "Empregado:", "Avaliado:", "Paciente:" ou "Nome:".
   Se o "Nome:" vier logo depois de "Supervisor" ou "Coordenador", ele é ignorado, porque o nome é do gestor.
2. Se não achar, procura "Sr.", "Sra." ou "Sr(a)." seguido do nome. Exemplos: "Ao Sr. João…", "atesto que o(a) Sr(a). Lucas…".
3. Se ainda não achar, procura um bloco de assinatura em que a linha de baixo diz "Colaborador".

### Supervisor/Coordenador

1. Procura um rótulo seguido do nome: "Supervisor:", "Coordenador:", "Gestor:", "Líder:", "Avaliador:", "Superior imediato:" ou "Responsável:".
2. Se não achar, procura o bloco de assinatura: uma linha com o nome e, logo abaixo, o cargo.

```
_____________________________
Carlos Eduardo Lima            ← nome extraído
Coordenador de Operações       ← cargo reconhecido
```

### Limpeza dos nomes

- O nome acaba numa vírgula ou em palavras como "portador", "CPF", "matrícula", "cargo" e "setor".
- Em texto corrido, o nome acaba na primeira palavra minúscula. Exemplo: em "Lucas Ferreira Gomes esteve sob…", o nome é "Lucas Ferreira Gomes".
- Números e símbolos que o OCR inventa são removidos.
- O nome precisa ter de 2 a 8 palavras. Fora disso, o leitor considera que não encontrou o nome.
- A saída fica padronizada: "JOAO DA SILVA" vira "Joao da Silva".

## Etapa 4: Registrar (`leitor.py`)

| Resultado | Para onde vai o PDF | O que é gravado |
|---|---|---|
| Lido com sucesso | `dados/lidos/` | Uma linha em `dados/leituras.csv` |
| PDF corrompido ou com senha | `dados/com_erro/` | Nada. O erro aparece na tela |
| Tesseract não instalado | Continua em `dados/entrada/` | Nada. A leitura para para você instalar e rodar de novo |

Nenhum arquivo é sobrescrito. Se já existir `susp.pdf` em `lidos/`, o novo vira `susp_2.pdf`.

O `leituras.csv` usa `;` como separador e codificação UTF-8 com BOM, para o Excel em português abrir com os acentos e as colunas certas.

| Coluna | Conteúdo |
|---|---|
| lido_em | Data e hora da leitura |
| arquivo | Nome original do PDF |
| tipo | Feedback/Avaliação, Suspensão, Advertência, Atestado ou vazio |
| confianca | alta, media ou baixa |
| data | Data do documento |
| colaborador | Nome do colaborador |
| supervisor_coordenador | Nome do supervisor ou coordenador |
| paginas | Quantidade de páginas |
| metodo | `ocr` ou `texto` |
| salvo_em | Onde o PDF foi guardado |

## Limites desta versão

- As regras foram montadas com documentos de exemplo. Rótulos diferentes dos listados acima não são reconhecidos e precisam ser adicionados.
- Escaneado tremido, torto ou manuscrito pode sair com o nome errado ou vazio. Use `python leitor.py arquivo.pdf --texto` para ver o que o OCR leu.
- Assinaturas feitas à mão não são lidas. Só funciona o nome impresso.
- Um PDF com vários documentos juntos é tratado como um documento só.

## Arquivos

| Arquivo | Função |
|---|---|
| `leitor.py` | Ponto de entrada: pasta de entrada, arquivos avulsos e gravação do CSV |
| `ocr.py` | Extração do texto (texto do PDF ou Tesseract) |
| `classificador.py` | Tipo, data, colaborador e supervisor/coordenador |
| `config.py` | Versão, caminho do Tesseract, pastas e lista de tipos |
| `tests/` | Testes automáticos (`python -m pytest`) |
