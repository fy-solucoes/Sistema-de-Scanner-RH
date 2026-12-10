"""Configurações do leitor de PDF."""
from pathlib import Path

VERSAO = "1.0.1"

BASE = Path(__file__).resolve().parent

# --- OCR (Tesseract, gratuito e local) ---------------------------------------
# Caminho padrão do instalador do Windows (UB-Mannheim).
TESSERACT_EXE = r"C:\Program Files\Tesseract-OCR\tesseract.exe"
TESSERACT_IDIOMA = "por"      # pacote de idioma português
# Pasta opcional com idiomas do Tesseract dentro do projeto (ex.: tessdata/por.traineddata).
# Se o idioma estiver aqui, é usado no lugar do da instalação. Não precisa de administrador.
PASTA_TESSDATA = BASE / "tessdata"
OCR_DPI = 300                # resolução para converter a página em imagem

# --- Pastas ------------------------------------------------------------------
PASTA_ENTRADA = BASE / "dados" / "entrada"     # coloque os PDFs recebidos aqui
PASTA_LIDOS = BASE / "dados" / "lidos"         # PDFs já lidos são movidos para cá
PASTA_ERRO = BASE / "dados" / "com_erro"       # PDFs que não puderam ser lidos
ARQUIVO_LEITURAS = BASE / "dados" / "leituras.csv"  # uma linha por PDF lido (abre no Excel)

# --- Tipos de documento reconhecidos ----------------------------------------
TIPOS = ["Feedback/Avaliação", "Suspensão", "Advertência", "Atestado"]
