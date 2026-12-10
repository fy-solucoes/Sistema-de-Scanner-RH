"""Pasta de entrada: recebe PDFs, lê, move para lidos/ ou com_erro/ e anota no CSV."""
import csv
import sys
from pathlib import Path

import pymupdf
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import config  # noqa: E402
import leitor  # noqa: E402

SUSPENSAO = ("COMUNICADO DE SUSPENSAO DISCIPLINAR\n\nColaborador: Maria Aparecida Souza\n"
             "Supervisor: Ana Paula Ribeiro\nSuspensa por 3 dias por atrasos.\n\nData: 07/12/2026")


def _pdf(caminho: Path, texto: str | None) -> None:
    doc = pymupdf.open()
    pagina = doc.new_page()
    if texto:
        pagina.insert_text((50, 72), texto, fontsize=11)
    doc.save(caminho)


@pytest.fixture
def pastas(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "BASE", tmp_path)
    monkeypatch.setattr(config, "PASTA_ENTRADA", tmp_path / "entrada")
    monkeypatch.setattr(config, "PASTA_LIDOS", tmp_path / "lidos")
    monkeypatch.setattr(config, "PASTA_ERRO", tmp_path / "com_erro")
    monkeypatch.setattr(config, "ARQUIVO_LEITURAS", tmp_path / "leituras.csv")
    monkeypatch.setattr(config, "TESSERACT_EXE", str(tmp_path / "nao-existe.exe"))
    (tmp_path / "entrada").mkdir()
    return tmp_path


def test_le_move_e_anota(pastas):
    _pdf(pastas / "entrada" / "susp.pdf", SUSPENSAO)
    (pastas / "entrada" / "quebrado.pdf").write_bytes(b"isto nao e um pdf")

    assert leitor.processar_entrada() == 0

    assert not list((pastas / "entrada").iterdir())
    assert (pastas / "lidos" / "susp.pdf").exists()
    assert (pastas / "com_erro" / "quebrado.pdf").exists()

    with open(pastas / "leituras.csv", encoding="utf-8-sig") as f:
        linhas = list(csv.DictReader(f, delimiter=";"))
    assert len(linhas) == 1
    assert linhas[0]["tipo"] == "Suspensão"
    assert linhas[0]["colaborador"] == "Maria Aparecida Souza"
    assert linhas[0]["supervisor_coordenador"] == "Ana Paula Ribeiro"
    assert linhas[0]["data"] == "07/12/2026"


def test_nao_sobrescreve_lido_com_mesmo_nome(pastas):
    for _ in range(2):
        _pdf(pastas / "entrada" / "susp.pdf", SUSPENSAO)
        leitor.processar_entrada()
    assert (pastas / "lidos" / "susp.pdf").exists()
    assert (pastas / "lidos" / "susp_2.pdf").exists()


def test_sem_tesseract_nao_move_escaneado(pastas):
    _pdf(pastas / "entrada" / "scan.pdf", None)  # página sem texto: exige OCR
    assert leitor.processar_entrada() == 2
    assert (pastas / "entrada" / "scan.pdf").exists()
    assert not (pastas / "leituras.csv").exists()


@pytest.mark.skipif(not Path(r"C:\Program Files\Tesseract-OCR\tesseract.exe").exists(),
                    reason="Tesseract não instalado")
def test_sem_idioma_nao_move_escaneado(pastas, monkeypatch):
    monkeypatch.setattr(config, "TESSERACT_EXE", r"C:\Program Files\Tesseract-OCR\tesseract.exe")
    monkeypatch.setattr(config, "TESSERACT_IDIOMA", "xyz")  # idioma que não existe
    monkeypatch.setattr(config, "PASTA_TESSDATA", pastas / "tessdata")
    _pdf(pastas / "entrada" / "scan.pdf", None)
    assert leitor.processar_entrada() == 2
    assert (pastas / "entrada" / "scan.pdf").exists()
    assert not (pastas / "com_erro").exists()
