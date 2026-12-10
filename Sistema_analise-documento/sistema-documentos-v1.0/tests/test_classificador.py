import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from classificador import analisar, classificar  # noqa: E402

ADVERTENCIA = """EMPRESA EXEMPLO LTDA
ADVERTENCIA DISCIPLINAR

Ao Sr. JOAO DA SILVA SANTOS, portador do CPF 123.456.789-00
Matricula: 4521

Pelo presente, fica V.Sa. advertido por ausencia injustificada no dia 02/12/2026.

Sao Paulo, 05 de dezembro de 2026

_____________________________
Carlos Eduardo Lima
Coordenador de Operações
"""

SUSPENSAO = """COMUNICADO DE SUSPENSÃO DISCIPLINAR

Colaborador: Maria Aparecida Souza       Matrícula: 7788
Supervisor: Ana Paula Ribeiro
Comunicamos que V.Sa. está suspensa por 3 (três) dias, de 08/12/2026 a 10/12/2026,
por reincidência em atrasos, já tendo recebido advertência anterior.

Data: 07/12/2026
"""

FEEDBACK = """FORMULÁRIO DE FEEDBACK - AVALIAÇÃO DE DESEMPENHO
Avaliado: Pedro Henrique Alves
Avaliador: Juliana Costa Mendes
Pontos fortes: comunicação, pontualidade
Pontos de melhoria: organização
Plano de ação: curso de gestão do tempo
Data: 20/11/2026
"""

ATESTADO = """ATESTADO MÉDICO

Atesto para os devidos fins que o(a) Sr(a). Lucas Ferreira Gomes esteve sob
meus cuidados, necessitando de 2 dias de repouso.
CID 10: J11

Belo Horizonte, 03/12/2026
Dr. Roberto Nunes - CRM 12345/MG
"""

COORDENADOR_COM_NOME = """FEEDBACK
Coordenador - Nome: Fernanda Alves Rocha
Nome: Bruno Teixeira Lopes
Data: 01/12/2026
"""


def test_advertencia_com_assinatura_do_coordenador():
    r = analisar(ADVERTENCIA)
    assert r["tipo"] == "Advertência"
    assert r["colaborador"] == "Joao da Silva Santos"
    assert r["supervisor_coordenador"] == "Carlos Eduardo Lima"
    assert r["data"] == "05/12/2026"


def test_suspensao_mesmo_citando_advertencia():
    r = analisar(SUSPENSAO)
    assert r["tipo"] == "Suspensão"
    assert r["colaborador"] == "Maria Aparecida Souza"
    assert r["supervisor_coordenador"] == "Ana Paula Ribeiro"
    assert r["data"] == "07/12/2026"


def test_feedback():
    r = analisar(FEEDBACK)
    assert r["tipo"] == "Feedback/Avaliação"
    assert r["colaborador"] == "Pedro Henrique Alves"
    assert r["supervisor_coordenador"] == "Juliana Costa Mendes"
    assert r["data"] == "20/11/2026"


def test_atestado():
    r = analisar(ATESTADO)
    assert r["tipo"] == "Atestado"
    assert r["confianca"] == "alta"
    assert r["colaborador"] == "Lucas Ferreira Gomes"
    assert r["supervisor_coordenador"] == ""
    assert r["data"] == "03/12/2026"


def test_nome_do_coordenador_nao_vira_colaborador():
    r = analisar(COORDENADOR_COM_NOME)
    assert r["colaborador"] == "Bruno Teixeira Lopes"


def test_texto_sem_palavras_chave():
    assert classificar("nota fiscal 123")["tipo"] is None
