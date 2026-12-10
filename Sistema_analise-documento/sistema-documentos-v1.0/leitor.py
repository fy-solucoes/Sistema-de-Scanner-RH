"""Leitor de PDF: identifica o tipo e extrai data, colaborador e supervisor/coordenador.

Fluxo normal (pasta de entrada):
    1. Coloque os PDFs recebidos em dados/entrada/
    2. Rode:  python leitor.py
    3. Cada PDF lido vai para dados/lidos/ e ganha uma linha em dados/leituras.csv.
       PDF que não pôde ser lido vai para dados/com_erro/.

Ler arquivos avulsos, sem mover nada nem gravar no CSV:
    python leitor.py documento.pdf
    python leitor.py a.pdf b.pdf --json         saída em JSON
    python leitor.py a.pdf --texto              mostra também o texto lido (para conferir o OCR)
"""
import argparse
import csv
import json
import shutil
import sys
from datetime import datetime
from pathlib import Path

import classificador
import config
import ocr

COLUNAS_CSV = ["lido_em", "arquivo", "tipo", "confianca", "data", "colaborador",
               "supervisor_coordenador", "paginas", "metodo", "salvo_em"]


def ler(caminho: Path) -> dict:
    """Lê um PDF. Deixa passar OCRIndisponivel (problema de instalação, não do arquivo)."""
    resultado = {"arquivo": caminho.name}
    try:
        leitura = ocr.ler_pdf(caminho)
    except ocr.OCRIndisponivel:
        raise
    except Exception as e:  # PDF corrompido, protegido por senha etc.
        resultado["erro"] = str(e)
        return resultado
    resultado.update(classificador.analisar(leitura["texto"]))
    resultado.update(paginas=leitura["paginas"], metodo=leitura["metodo"], texto=leitura["texto"])
    return resultado


# ------------------------------------------------------------- pasta de entrada

def _mover_sem_sobrescrever(origem: Path, pasta: Path) -> Path:
    pasta.mkdir(parents=True, exist_ok=True)
    destino = pasta / origem.name
    n = 2
    while destino.exists():
        destino = pasta / f"{origem.stem}_{n}{origem.suffix}"
        n += 1
    shutil.move(str(origem), destino)
    return destino


def _anotar_csv(r: dict, salvo_em: Path) -> None:
    novo = not config.ARQUIVO_LEITURAS.exists()
    config.ARQUIVO_LEITURAS.parent.mkdir(parents=True, exist_ok=True)
    # utf-8-sig e ";" para o Excel em português abrir com acentos e colunas certas.
    with open(config.ARQUIVO_LEITURAS, "a", newline="", encoding="utf-8-sig") as f:
        w = csv.DictWriter(f, fieldnames=COLUNAS_CSV, delimiter=";", extrasaction="ignore")
        if novo:
            w.writeheader()
        w.writerow({**r, "lido_em": datetime.now().strftime("%d/%m/%Y %H:%M"),
                    "salvo_em": str(salvo_em.relative_to(config.BASE))})


def processar_entrada() -> int:
    config.PASTA_ENTRADA.mkdir(parents=True, exist_ok=True)
    pdfs = sorted(p for p in config.PASTA_ENTRADA.iterdir() if p.suffix.lower() == ".pdf")
    if not pdfs:
        print(f"Nenhum PDF em {config.PASTA_ENTRADA}")
        return 0

    lidos = erros = 0
    for pdf in pdfs:
        try:
            r = ler(pdf)
        except ocr.OCRIndisponivel as e:
            # Não move nada: os PDFs continuam na entrada para a próxima tentativa.
            print(f"\nPARADO: {e}\nOs PDFs continuam em {config.PASTA_ENTRADA}.", file=sys.stderr)
            return 2
        _imprimir(r, False)
        if "erro" in r:
            destino = _mover_sem_sobrescrever(pdf, config.PASTA_ERRO)
            print(f"  -> movido para {destino.relative_to(config.BASE)}")
            erros += 1
            continue
        destino = _mover_sem_sobrescrever(pdf, config.PASTA_LIDOS)
        _anotar_csv(r, destino)
        lidos += 1

    print(f"\n{lidos} lido(s), {erros} com erro. Resultados em {config.ARQUIVO_LEITURAS.relative_to(config.BASE)}")
    return 0


# ------------------------------------------------------------- arquivos avulsos

def _listar_pdfs(entradas: list[str]) -> list[Path]:
    pdfs = []
    for e in entradas:
        p = Path(e)
        if p.is_dir():
            pdfs += sorted(x for x in p.iterdir() if x.suffix.lower() == ".pdf")
        elif p.suffix.lower() == ".pdf" and p.exists():
            pdfs.append(p)
        else:
            print(f"Ignorado (não é PDF ou não existe): {e}", file=sys.stderr)
    return pdfs


def _imprimir(r: dict, mostrar_texto: bool) -> None:
    print(f"\n=== {r['arquivo']} ===")
    if "erro" in r:
        print(f"  ERRO: {r['erro']}")
        return
    vazio = "(não encontrado)"
    print(f"  Tipo:                   {r['tipo'] or vazio}  [confiança {r['confianca']}]")
    print(f"  Data:                   {r['data'] or vazio}")
    print(f"  Colaborador:            {r['colaborador'] or vazio}")
    print(f"  Supervisor/Coordenador: {r['supervisor_coordenador'] or vazio}")
    print(f"  Leitura:                {r['paginas']} pág., {'OCR' if r['metodo'] == 'ocr' else 'texto do PDF'}")
    if mostrar_texto:
        print("  --- texto lido ---")
        print("  " + r["texto"].replace("\n", "\n  "))


def ler_avulsos(entradas: list[str], como_json: bool, mostrar_texto: bool) -> int:
    pdfs = _listar_pdfs(entradas)
    if not pdfs:
        print("Nenhum PDF encontrado.", file=sys.stderr)
        return 1
    resultados = []
    for p in pdfs:
        try:
            resultados.append(ler(p))
        except ocr.OCRIndisponivel as e:
            resultados.append({"arquivo": p.name, "erro": str(e)})
    if como_json:
        if not mostrar_texto:
            for r in resultados:
                r.pop("texto", None)
        print(json.dumps(resultados, ensure_ascii=False, indent=2))
    else:
        for r in resultados:
            _imprimir(r, mostrar_texto)
    return 0


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("entradas", nargs="*", help="PDFs ou pastas avulsos. Sem nada: processa dados/entrada/")
    ap.add_argument("--json", action="store_true", help="saída em JSON (só para avulsos)")
    ap.add_argument("--texto", action="store_true", help="inclui o texto lido (só para avulsos)")
    ap.add_argument("--versao", action="version", version=f"Leitor de PDF v{config.VERSAO}")
    args = ap.parse_args(argv)
    if not args.entradas:
        return processar_entrada()
    return ler_avulsos(args.entradas, args.json, args.texto)


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")  # acentos no terminal do Windows
        sys.stderr.reconfigure(encoding="utf-8")
    sys.exit(main())
