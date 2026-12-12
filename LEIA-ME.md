# Leitor de Documentos RH (web) — versão 2.0

Sistema que roda inteiro no navegador. Você arrasta os documentos (**PDF**, inclusive escaneado, ou **Word .docx**), ele identifica o **tipo** (feedback/avaliação, suspensão, advertência ou atestado), a **data**, o **colaborador** e o **supervisor/coordenador**, e guarda tudo numa biblioteca protegida por senha.
Em advertências e suspensões também identifica o **motivo**.

## Como funciona

- **PDF ou Word:** use o botão de cada tipo, ou arraste os dois juntos. Word antigo (.doc) não é aceito: abra no Word e salve como .docx.
- **Os arquivos não saem do computador.** O texto é lido ali mesmo, inclusive o dos escaneados (OCR em português). Nada é enviado para servidor nenhum.
- **A biblioteca fica no navegador deste computador,** criptografada com a senha (AES-256). Sem a senha, ninguém lê os dados, nem mexendo nos arquivos do navegador.
- **Cada computador tem a sua biblioteca.** O que você lê num PC não aparece em outro. Para levar os dados, use **Exportar**.
- **Exportar:** Excel (.xlsx), CSV ou Google Sheets. Exporta a lista como está na tela, com filtro e busca.

## Modelos da FY reconhecidos

| Modelo | Como os campos são achados |
|---|---|
| Carta de advertência / suspensão | Tipo pelo título ("CARTA DE ADVERTÊNCIA DISCIPLINAR"); colaborador em "Ao Sr(a). NOME" (pode ser só o primeiro nome); data em "Recife (PE), 27 de novembro de 2026"; motivo pela seção MOTIVO. O modelo não traz supervisor |
| Avaliação do consultor (feedback) | Supervisor e colaborador na linha de assinaturas "Nome (supervisão)" e "Nome (Consultor)"; se faltar, pela linha PARTICIPANTES (primeiro = supervisão, segundo = colaborador); data da última linha ("Recife, 09 de dezembro de 2026") |

### Motivo (advertência e suspensão)

O sistema procura palavras-chave **só dentro da seção MOTIVO** da carta:

| Motivo | Palavras-chave |
|---|---|
| Atestado fora de prazo | atestado + prazo / atraso |
| Marcação de ponto incorreta | marcação/registro/batida de ponto, folha ou cartão de ponto, ponto eletrônico |
| Uso de celular na empresa | celular, smartphone, WhatsApp, telefone pessoal |
| Mal procedimento | oferta, cliente, uso de IA, inteligência artificial, ChatGPT |
| Atraso | atraso, atrasado, horário de entrada |

Se nenhuma aparecer, o motivo fica "não encontrado". Novas categorias são acrescentadas em `js/classificador.js` (lista `MOTIVOS`).

## Conferência de atestados

Todo documento reconhecido como **Atestado** tem os dados lidos de qualquer modelo: dias (número e extenso),
início e fim do afastamento, emissão, tipo (afastamento, comparecimento em horas, acompanhante), paciente,
médico, CRM/UF, clínica, endereço, telefone, CNPJ/CNES, assinatura (física ou digital/QR) e se o CID **consta**.
O código CID e o diagnóstico nunca são guardados nem exportados.

Em **Exportar > Aba ATESTADOS (Excel)** sai a planilha com as 27 colunas, cada linha pintada pela cor do status,
os dias em negrito como número e uma aba **RESUMO** (totais, dias por colaborador no mês e pendências).

O sistema confere o que está no papel: datas impossíveis ou no futuro, atestado retroativo, número de dias diferente
do extenso, período que não bate com os dias, falta de CRM ou clínica, mesmo médico em atestados de 3 ou mais
colaboradores. Por isso o status automático é no máximo 🟡: **o CRM no CFM, a clínica no Google/CNES e a assinatura
digital no ITI precisam ser conferidos pelo RH** (os links vão na coluna Observações). O 🔴 é só um indício: a decisão
é do RH, depois de ligar para a clínica.

## Senha

- No primeiro acesso em cada computador, o sistema pede para **criar a senha** (mínimo 8 caracteres).
- Depois, a senha é pedida a cada vez que a página é aberta.
- **Se esquecer a senha, os dados daquele computador não têm como ser recuperados.** O botão "Esqueci a senha" apaga a biblioteca e deixa criar uma senha nova. Por isso, exporte de vez em quando para ter uma cópia.
- Limpar os dados do navegador (cookies e dados de sites) também apaga a biblioteca.

## Colocar no ar (Vercel, grátis)

Só precisa ser feito uma vez. Depois o sistema abre em qualquer computador pelo endereço que a Vercel der, por exemplo `https://leitor-rh.vercel.app`.

1. Crie uma conta grátis em https://vercel.com.
2. Instale o Node.js (https://nodejs.org), se ainda não tiver.
3. No PowerShell, entre na pasta `web` e publique:
   ```
   cd caminho\para\web
   npx vercel --prod
   ```
   Na primeira vez, ele abre o navegador para você entrar na conta e faz algumas perguntas. Pode aceitar as respostas padrão.
4. No fim, ele mostra o endereço do site.

Para publicar uma versão nova, rode o mesmo `npx vercel --prod` na pasta nova. A biblioteca de cada computador **não** se perde, desde que o endereço do site continue o mesmo.

## Usar neste computador, sem publicar

Dê dois cliques em `Iniciar.bat`: o navegador abre em http://localhost:5050. Deixe a janela preta aberta enquanto usa.

Ou, no PowerShell, na pasta:
```
python -m http.server 5050
```
Depois abra http://localhost:5050. O sistema precisa de `https://` ou `localhost` para a senha funcionar. Abrir o `index.html` com dois cliques **não** funciona.

## Arquivos

| Arquivo | O que é |
|---|---|
| `index.html` | A página |
| `js/app.js` | Tela, leitura dos PDFs e OCR, exportação |
| `js/docx.js` | Leitura dos documentos Word (.docx) |
| `js/atestado.js` | Leitura e conferência dos atestados |
| `js/classificador.js` | Regras que acham o tipo, a data e os nomes |
| `js/banco.js` | Biblioteca criptografada no navegador |
| `js/config.js` | Versão e histórico de versões |
| `tessdata/por.traineddata` | Idioma português do OCR, servido pelo próprio site |
| `vercel.json` | Configuração de segurança da hospedagem |
| `tests/` | Confere que as regras dão o mesmo resultado da versão Python: `node tests/paridade.mjs` |

## Bibliotecas usadas (gratuitas)

O pdf.js lê os PDFs, o Tesseract.js faz o OCR e o SheetJS gera o Excel. São baixadas pelo navegador na primeira leitura, em versões fixas.
