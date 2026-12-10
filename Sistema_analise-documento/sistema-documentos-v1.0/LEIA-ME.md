# Leitor de PDF: documentos de RH (versão 1.0.1)

## Versões

| Versão | Data | O que mudou |
|---|---|---|
| 1.0.1 | 10/12/2026 | O leitor confere se o idioma português do OCR está instalado antes de ler. Se faltar, avisa e deixa os PDFs na entrada (antes iam para `com_erro/`). Aceita o idioma na pasta `tessdata/` do projeto. O idioma já vem incluído no zip. |
| 1.0 | 10/12/2026 | Primeira versão: pasta de entrada, leitura por OCR, identificação do tipo, extração dos campos e registro em CSV. |

Para ver a versão instalada, rode `python leitor.py --versao`.

Lê PDFs escaneados e identifica o tipo:
**Feedback/Avaliação, Suspensão, Advertência ou Atestado**.

Extrai: **data**, **colaborador** e **supervisor/coordenador**.

Usa o Tesseract, um OCR gratuito que roda no próprio computador.
Se o PDF já tiver texto selecionável, o leitor usa esse texto direto e não precisa de OCR.

## 1. Instalar o Tesseract (uma vez)

1. Baixe o instalador do Windows em https://github.com/UB-Mannheim/tesseract/wiki
2. Durante a instalação, em **Additional language data**, marque **Portuguese**.
3. Mantenha a pasta padrão `C:\Program Files\Tesseract-OCR`.
   Se usar outra pasta, altere `TESSERACT_EXE` em `config.py`.

### Idioma português

O leitor precisa do arquivo `por.traineddata`. Instalando pelo `winget`, ele **não vem**: só o inglês é instalado.

Para colocar o idioma sem precisar de administrador:

1. Baixe `por.traineddata` em https://github.com/tesseract-ocr/tessdata (cerca de 15 MB).
2. Coloque o arquivo na pasta `tessdata\` do projeto, ao lado de `leitor.py`.

O leitor usa essa pasta primeiro. Se o idioma estiver faltando, ele avisa e não mexe nos PDFs da entrada.

## 2. Instalar as bibliotecas Python (uma vez)

```powershell
pip install pymupdf pytesseract pillow
```

## 3. Usar

1. Coloque os PDFs recebidos na pasta `dados\entrada\`. Se ela não existir, crie.
2. Rode:

```powershell
python leitor.py
```

3. O leitor lê cada PDF e faz o seguinte:
   - PDF lido: vai para `dados\lidos\` e ganha uma linha em `dados\leituras.csv`, que abre no Excel.
   - PDF que não abre (corrompido ou com senha): vai para `dados\com_erro\`.
   - Se o Tesseract não estiver instalado, a leitura para e os PDFs **continuam na entrada**.

Se dois arquivos tiverem o mesmo nome, nenhum é sobrescrito. O segundo vira `nome_2.pdf`.

### Ler um arquivo avulso, só para conferir

Este modo não move o arquivo e não grava no CSV.

```powershell
python leitor.py documento.pdf --texto
```

Opções do modo avulso:
- `--texto`: mostra também o texto lido, para conferir o que o OCR leu.
- `--json`: mostra a saída em JSON.

Exemplo de saída:

```
=== suspensao.pdf ===
  Tipo:                   Suspensão  [confiança alta]
  Data:                   07/12/2026
  Colaborador:            Maria Aparecida Souza
  Supervisor/Coordenador: Ana Paula Ribeiro
  Leitura:                1 pág., texto do PDF
```

## Como cada campo é encontrado

| Campo | Onde o leitor procura |
|---|---|
| Tipo | Palavras-chave no texto. As do título (topo da página) valem mais |
| Data | 1º: data por extenso ("05 de dezembro de 2026"). 2º: depois de "Data:". 3º: a última data do texto |
| Colaborador | "Colaborador:", "Funcionário:", "Avaliado:", "Paciente:", "Nome:" ou "Sr./Sra. Fulano" |
| Supervisor/Coordenador | "Supervisor:", "Coordenador:", "Gestor:", "Líder:", "Avaliador:" ou o nome acima do cargo na assinatura |

## Arquivos

| Arquivo | Função |
|---|---|
| `leitor.py` | Comando principal |
| `ocr.py` | Extrai o texto do PDF (texto do PDF ou OCR) |
| `classificador.py` | Identifica o tipo e extrai os campos |
| `config.py` | Caminho do Tesseract e lista de tipos |
| `tests/` | Testes (`python -m pytest`) |
| `depois/` | Rascunho do app web e da gravação na planilha (parado por enquanto) |
