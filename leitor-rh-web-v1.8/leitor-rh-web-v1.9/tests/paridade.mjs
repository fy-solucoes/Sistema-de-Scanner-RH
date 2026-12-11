// Confere que o classificador JavaScript dá exatamente o mesmo resultado que o Python.
// Rodar da pasta raiz:  python web/tests/gerar_corpus.py && node web/tests/paridade.mjs
import { readFileSync } from "node:fs";
import { analisar } from "../js/classificador.js";

const corpus = JSON.parse(readFileSync(new URL("./corpus.json", import.meta.url), "utf8"));
let falhas = 0;
for (const [i, { texto, esperado }] of corpus.entries()) {
  const obtido = analisar(texto);
  const dif = Object.keys(esperado).filter((k) => JSON.stringify(obtido[k]) !== JSON.stringify(esperado[k]));
  if (dif.length) {
    falhas++;
    if (falhas <= 8) {
      console.log(`#${i}: ${texto.slice(0, 70).replace(/\n/g, " | ")}`);
      for (const k of dif) console.log(`   ${k}: python=${JSON.stringify(esperado[k])} js=${JSON.stringify(obtido[k])}`);
    }
  }
}
console.log(`${corpus.length - falhas}/${corpus.length} iguais ao Python`);
process.exit(falhas ? 1 : 0);
