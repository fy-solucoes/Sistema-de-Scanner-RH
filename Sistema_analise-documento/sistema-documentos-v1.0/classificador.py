"""Classifica o documento e extrai colaborador e supervisor/coordenador.

Tipos: Feedback/Avaliação, Suspensão, Advertência, Atestado.

Trabalha sobre texto de OCR, que costuma perder acentos e trocar letras.
Por isso as comparações usam a versão "normalizada" (minúsculas, sem acento),
e os nomes são recortados do texto original para manter a acentuação.
"""
import re
import unicodedata

# Palavras-chave por tipo: (padrão no texto normalizado, peso).
PALAVRAS = {
    "Suspensão": [
        (r"suspensao\s+disciplinar", 5), (r"\bsuspensao\b", 3),
        (r"\bsuspens[oa]\b", 2), (r"\bsuspender\b", 2),
    ],
    "Advertência": [
        (r"advertencia\s+(?:disciplinar|escrita|formal|verbal)", 5), (r"\badvertencia\b", 3),
        (r"\badvertid[oa]\b", 2), (r"\badvertimos\b", 2),
    ],
    "Feedback/Avaliação": [
        (r"avaliacao\s+de\s+desempenho", 5), (r"\bfeed\s?back\b", 4),
        (r"\bavaliacao\b", 3), (r"\bavaliad[oa]\b", 2), (r"\bavaliador\b", 2),
        (r"pontos?\s+(?:fortes?|de\s+melhoria|a\s+desenvolver)", 3),
        (r"plano\s+de\s+(?:acao|desenvolvimento)", 2), (r"\bcompetencias?\b", 1),
    ],
    "Atestado": [
        (r"atestado\s+medico", 6), (r"\batestado\b", 4), (r"\batesto\b", 4),
        (r"\bcid(?:[\s\-:]|10)", 3), (r"\bcrm\b", 3), (r"\brepouso\b", 2),
        (r"\bpaciente\b", 2), (r"atestado\s+de\s+comparecimento", 5),
    ],
}

LINHAS_TITULO = 12   # palavras no topo valem mais: é onde fica o título
PESO_TITULO = 3


def normalizar(texto: str) -> str:
    sem_acento = unicodedata.normalize("NFKD", texto)
    sem_acento = "".join(c for c in sem_acento if not unicodedata.combining(c))
    return sem_acento.lower()


def classificar(texto: str) -> dict:
    """Retorna {'tipo': str|None, 'pontos': {tipo: int}, 'confianca': 'alta'|'media'|'baixa'}."""
    norm = normalizar(texto)
    topo = "\n".join(norm.splitlines()[:LINHAS_TITULO])
    pontos = {}
    for tipo, regras in PALAVRAS.items():
        total = 0
        for padrao, peso in regras:
            total += peso * len(re.findall(padrao, norm))
            total += peso * PESO_TITULO * len(re.findall(padrao, topo))
        pontos[tipo] = total

    ordenado = sorted(pontos.items(), key=lambda kv: kv[1], reverse=True)
    (melhor, p1), (_, p2) = ordenado[0], ordenado[1]
    if p1 == 0:
        return {"tipo": None, "pontos": pontos, "confianca": "baixa"}
    if p1 >= 2 * max(p2, 1) and p1 >= 10:
        confianca = "alta"
    elif p1 > p2:
        confianca = "media"
    else:
        confianca = "baixa"
    return {"tipo": melhor, "pontos": pontos, "confianca": confianca}


# ------------------------------------------------------------------ nomes

_CARGO_GESTOR = r"(?:supervisor|supervisora|coordenador|coordenadora|gestor|gestora|lider|gerente|avaliador|avaliadora)"
_ROTULO_GESTOR = (
    r"(?:nome\s+do\s+(?:supervisor|coordenador|gestor|avaliador)|"
    r"supervisor\(?a?\)?|coordenador\(?a?\)?|gestor\(?a?\)?|lider(?:\s+imediato)?|"
    r"avaliador\(?a?\)?|superior\s+imediato|responsavel)"
)
_ROTULO_COLAB = (
    r"(?:nome\s+do\s+(?:colaborador|funcionario|empregado|avaliado)|"
    r"colaborador\(?a?\)?|funcionari[oa]\(?a?\)?|empregad[oa]\(?a?\)?|"
    r"avaliad[oa]\(?a?\)?|paciente|nome)"
)
# Onde o nome termina numa linha "Rótulo: Nome ..."
_FIM_NOME = re.compile(
    r"\s*(?:,|;|\||\bportador|\binscrit|\bcpf\b|\bmatricula\b|\bcargo\b|\bfuncao\b|"
    r"\bsetor\b|\bctps\b|\brg\b|\bdata\b|\bque\b|\bpor\b|\bassinatura\b|"
    + _ROTULO_GESTOR + r"\s*:|" + _ROTULO_COLAB + r"\s*:|$)"
)
_CONECTIVOS = {"da", "de", "do", "das", "dos", "e"}


def _limpar_nome(bruto: str) -> str:
    nome = re.sub(r"[^A-Za-zÀ-ÿ' ]", " ", bruto)
    nome = re.sub(r"\s+", " ", nome).strip()
    palavras = []
    for p in nome.split():
        # Em texto corrido o nome acaba na primeira palavra minúscula ("... Gomes esteve sob").
        if p[0].islower() and normalizar(p) not in _CONECTIVOS:
            break
        palavras.append(p)
    while palavras and normalizar(palavras[-1]) in _CONECTIVOS:
        palavras.pop()
    if len(palavras) < 2 or len(palavras) > 8:
        return ""
    if normalizar(palavras[0]) in _CONECTIVOS:
        return ""
    return " ".join(p.lower() if normalizar(p) in _CONECTIVOS else p.capitalize() for p in palavras)


def _nome_apos(texto: str, inicio: int) -> str:
    """Recorta um nome a partir de `inicio` até o fim da linha ou de um marcador."""
    trecho = texto[inicio:inicio + 120].split("\n")[0]
    corte = _FIM_NOME.search(normalizar(trecho))
    return _limpar_nome(trecho[: corte.start()] if corte else trecho)


def _por_rotulo(texto: str, rotulo: str, ignorar: str | None = None) -> str:
    """Procura 'Rótulo: Nome'. `ignorar`: padrão que, se estiver colado antes, descarta a ocorrência."""
    norm = normalizar(texto)
    for m in re.finditer(r"\b" + rotulo + r"\s*[:\-]\s*", norm):
        if ignorar and re.search(ignorar + r"\s*$", norm[max(0, m.start() - 25):m.start()]):
            continue
        nome = _nome_apos(texto, m.end())
        if nome:
            return nome
    return ""


def _por_assinatura(texto: str, cargo: str) -> str:
    """Bloco de assinatura: linha com o nome e, logo abaixo, linha com o cargo.

        ______________________
        Carlos Eduardo Lima
        Coordenador de Operações
    """
    linhas = [l.strip() for l in texto.splitlines()]
    for i, linha in enumerate(linhas):
        if i and re.match(r"^\(?" + cargo + r"\b", normalizar(linha)):
            for j in range(i - 1, max(-1, i - 3), -1):
                anterior = linhas[j].strip(" _-")
                if anterior:
                    nome = _limpar_nome(anterior)
                    if nome:
                        return nome
                    break
    return ""


def extrair_supervisor(texto: str) -> str:
    return _por_rotulo(texto, _ROTULO_GESTOR) or _por_assinatura(texto, _CARGO_GESTOR)


def extrair_colaborador(texto: str) -> str:
    # "Nome:" logo depois de "supervisor"/"coordenador" é do gestor, não do colaborador.
    nome = _por_rotulo(texto, _ROTULO_COLAB, ignorar=_CARGO_GESTOR + r"\s*[\-/]?")
    if nome:
        return nome
    norm = normalizar(texto)
    # "Ao Sr. Fulano", "atesto que o(a) Sr(a). Fulano"
    for m in re.finditer(r"\b(?:sr|sra|senhor|senhora)\.?(?:\(a\)\.?)?\s+", norm):
        nome = _nome_apos(texto, m.end())
        if nome:
            return nome
    return _por_assinatura(texto, r"(?:colaborador|funcionari[oa]|empregad[oa]|avaliad[oa])")


MESES = {
    "janeiro": 1, "fevereiro": 2, "marco": 3, "abril": 4, "maio": 5, "junho": 6,
    "julho": 7, "agosto": 8, "setembro": 9, "outubro": 10, "novembro": 11, "dezembro": 12,
}


def extrair_data(texto: str) -> str:
    """Data do documento em dd/mm/aaaa.

    Ordem de preferência:
    1. data por extenso ("São Paulo, 05 de dezembro de 2026"), que costuma ser a da carta;
    2. data depois de um rótulo "Data:";
    3. a última data numérica do texto (rodapé/assinatura), não a primeira,
       que muitas vezes é a data da ocorrência ou do início do período.
    """
    norm = normalizar(texto)
    m = re.search(r"\b(\d{1,2})\s+de\s+([a-z]+)\s+de\s+(\d{4})\b", norm)
    if m and m[2] in MESES and 1 <= int(m[1]) <= 31:
        return f"{int(m[1]):02d}/{MESES[m[2]]:02d}/{m[3]}"

    padrao = r"\b(\d{1,2})\s?[/.\-]\s?(\d{1,2})\s?[/.\-]\s?(\d{4}|\d{2})\b"

    def formatar(d):
        dia, mes, ano = int(d[0]), int(d[1]), d[2]
        if not (1 <= dia <= 31 and 1 <= mes <= 12):
            return ""
        ano = ano if len(ano) == 4 else "20" + ano
        return f"{dia:02d}/{mes:02d}/{ano}"

    m = re.search(r"\bdata\s*(?:do\s+documento|da\s+emissao|de\s+emissao)?\s*[:\-]\s*" + padrao, norm)
    if m and formatar(m.groups()):
        return formatar(m.groups())
    for d in reversed(re.findall(padrao, norm)):
        if formatar(d):
            return formatar(d)
    return ""


def analisar(texto: str) -> dict:
    c = classificar(texto)
    return {
        "tipo": c["tipo"] or "",
        "confianca": c["confianca"],
        "pontos": c["pontos"],
        "data": extrair_data(texto),
        "colaborador": extrair_colaborador(texto),
        "supervisor_coordenador": extrair_supervisor(texto),
    }
