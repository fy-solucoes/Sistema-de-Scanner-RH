"""Leitura de texto do PDF.

Se o PDF já tiver camada de texto (alguns scanners geram PDF pesquisável),
usa ela direto. Caso contrário, converte cada página em imagem e roda o
Tesseract (OCR gratuito e local).
"""
import io
import os

import pymupdf

import config

MIN_CARACTERES_TEXTO = 80  # abaixo disso a página é tratada como imagem


class OCRIndisponivel(RuntimeError):
    pass


def _tesseract():
    """Prepara o Tesseract e confere se o idioma está instalado.

    Qualquer problema aqui é de instalação, não do PDF: levanta OCRIndisponivel
    para o leitor parar sem mover os arquivos da entrada.
    """
    import pytesseract

    if not os.path.exists(config.TESSERACT_EXE):
        raise OCRIndisponivel(
            "Tesseract não encontrado em "
            f"{config.TESSERACT_EXE}. Veja o LEIA-ME.md, seção 1."
        )
    pytesseract.pytesseract.tesseract_cmd = config.TESSERACT_EXE

    # Idioma na pasta tessdata/ do projeto tem prioridade: não exige administrador.
    arquivo_idioma = f"{config.TESSERACT_IDIOMA}.traineddata"
    if (config.PASTA_TESSDATA / arquivo_idioma).exists():
        os.environ["TESSDATA_PREFIX"] = str(config.PASTA_TESSDATA)

    try:
        idiomas = pytesseract.get_languages(config="")
    except Exception as e:
        raise OCRIndisponivel(f"Tesseract não respondeu: {e}") from e
    if config.TESSERACT_IDIOMA not in idiomas:
        raise OCRIndisponivel(
            f"Idioma '{config.TESSERACT_IDIOMA}' não instalado no Tesseract "
            f"(instalados: {', '.join(idiomas) or 'nenhum'}). "
            f"Coloque o arquivo {arquivo_idioma} na pasta {config.PASTA_TESSDATA}. "
            "Veja o LEIA-ME.md, seção 1."
        )
    return pytesseract


def ler_pdf(caminho) -> dict:
    """Retorna {'texto': str, 'paginas': int, 'metodo': 'texto'|'ocr'}."""
    partes = []
    usou_ocr = False
    with pymupdf.open(caminho) as doc:
        for pagina in doc:
            texto = pagina.get_text().strip()
            if len(texto) < MIN_CARACTERES_TEXTO:
                texto = _ocr_pagina(pagina)
                usou_ocr = True
            partes.append(texto)
        n = doc.page_count
    return {
        "texto": "\n\n".join(partes),
        "paginas": n,
        "metodo": "ocr" if usou_ocr else "texto",
    }


def _ocr_pagina(pagina) -> str:
    from PIL import Image

    pyt = _tesseract()
    pix = pagina.get_pixmap(dpi=config.OCR_DPI, colorspace=pymupdf.csGRAY)
    imagem = Image.open(io.BytesIO(pix.tobytes("png")))
    # psm 6 = bloco de texto uniforme; funciona bem para cartas e formulários.
    return pyt.image_to_string(imagem, lang=config.TESSERACT_IDIOMA, config="--psm 6")
