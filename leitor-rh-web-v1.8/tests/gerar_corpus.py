"""Gera web/tests/corpus.json: textos de teste + respostas do classificador Python (a referência).

Rodar da pasta raiz:  python web/tests/gerar_corpus.py
"""
import json
import random
import sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(RAIZ / "sistema"), str(RAIZ / "sistema" / "tests")]

import classificador  # noqa: E402
import test_casos_ocr  # noqa: E402
import test_classificador  # noqa: E402
import test_modelos_fy as M  # noqa: E402

textos = [c[2] for c in test_casos_ocr.CASES]
textos += [v for k, v in vars(test_classificador).items() if k.isupper() and isinstance(v, str)]
for titulo in ["ADVERTÊNCIA DISCIPLINAR", "SUSPENSÃO DISCIPLINAR"]:
    for motivo in [M.MOTIVO_OFERTA] + [m for m, _ in M.test_motivo.pytestmark[0].args[1]]:
        textos.append(M.CARTA.format(titulo=titulo, aplicar=titulo, motivo=motivo))
textos += [M.FEEDBACK, M.FEEDBACK.replace("( supervisao)\t", "(Supervisão) "), M.FEEDBACK.rsplit("\t\n", 1)[0]]

# Variações com erros típicos de OCR, para cobrir caminhos que os casos não pegam.
rnd = random.Random(42)
TROCAS = [(":", ";"), ("i", "l"), ("o", "0"), ("m", "rn"), ("I", "|"), ("ç", "c"), ("ã", "a"), ("é", "e"), ("\n", "\n\n")]
for t in list(textos):
    for _ in range(8):
        v = t.upper() if rnd.random() < 0.3 else t
        for a, b in rnd.sample(TROCAS, 3):
            v = "".join(b if c == a and rnd.random() < 0.4 else c for c in v) if len(a) == 1 else v.replace(a, b)
        textos.append(v)

corpus = [{"texto": t, "esperado": classificador.analisar(t)} for t in textos]
destino = Path(__file__).with_name("corpus.json")
destino.write_text(json.dumps(corpus, ensure_ascii=False, indent=1), encoding="utf-8")
print(f"{len(corpus)} textos -> {destino}")
