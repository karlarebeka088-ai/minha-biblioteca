/* Importação e leitura de EPUB. Usa as funções da estante definidas em script.js. */
const CORES = { branco: "#222222", bege: "#3f3020", escuro: "#e6dcdf" };
let prefs = { tamanho: 100, fonte: "", tema: "branco", ...carregar("me_leitor", {}) };
let posicoes = carregar("me_leitura", {});
let obra = null, pagina = null, idAberto = null, sessao = 0;

/* Arquivos ficam no IndexedDB, pois são grandes demais para o localStorage. */
function banco(modo, operacao) {
  return new Promise((ok, falha) => {
    const abrirBanco = indexedDB.open("me_arquivos", 1);
    abrirBanco.onupgradeneeded = () => abrirBanco.result.createObjectStore("epubs");
    abrirBanco.onerror = () => falha(abrirBanco.error);
    abrirBanco.onsuccess = () => {
      const db = abrirBanco.result, tx = db.transaction("epubs", modo);
      const req = operacao(tx.objectStore("epubs"));
      tx.oncomplete = () => { db.close(); ok(req.result); };
      tx.onabort = () => { db.close(); falha(tx.error); };
    };
  });
}
function apagarEpub(id) {
  banco("readwrite", s => s.delete(id)).catch(() => {});
  delete posicoes[id];
  salvar("me_leitura", posicoes);
}

/* Importação */
async function miniatura(book) {
  try {
    const url = await book.coverUrl();
    if (!url) return "";
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = el("canvas", { width: 240, height: Math.round(240 * img.height / img.width) });
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", .8);
  } catch { return ""; }
}
function idDoArquivo(f) {
  const h = [...f.name].reduce((s, c) => (s * 31 + c.charCodeAt(0)) >>> 0, 7);
  return `epub-${f.size}-${h}`;
}
async function importar(arquivo) {
  let book;
  try {
    const dados = await arquivo.arrayBuffer();
    book = ePub();
    // Um arquivo inválido pode nunca terminar de abrir, por isso o limite de tempo.
    await Promise.race([
      book.open(dados.slice(0), "binary").then(() => book.ready),
      new Promise((_, falha) => setTimeout(() => falha(new Error("tempo")), 15000))
    ]);
    const meta = await book.loaded.metadata;
    const id = idDoArquivo(arquivo);
    const livro = {
      id, epub: true,
      titulo: meta.title || arquivo.name.replace(/\.epub$/i, ""),
      autor: meta.creator || "Autor não informado",
      descricao: new DOMParser().parseFromString(meta.description || "", "text/html").body.textContent,
      capa: await miniatura(book),
      editora: meta.publisher || "", data: meta.pubdate || "", paginas: 0
    };
    await banco("readwrite", s => s.put(dados, id));
    navigator.storage?.persist?.();
    if (buscarSalvo(id)) avisar("Este livro já está na estante");
    else adicionar(livro, {}, "Livro importado");
  } catch (erro) {
    avisar(erro?.name === "QuotaExceededError" ? "Sem espaço no navegador para este arquivo" : "Não foi possível importar este EPUB");
  } finally { book?.destroy(); }
}
$("#importar").onclick = () => $("#arquivo-epub").click();
$("#arquivo-epub").onchange = async ev => {
  const arquivos = [...ev.target.files];
  ev.target.value = "";
  for (const a of arquivos) { avisar("Importando " + a.name); await importar(a); }
};

/* Aparência da leitura */
function estilizar(doc) {
  let estilo = doc.getElementById("me-estilo");
  if (!estilo) { estilo = doc.createElement("style"); estilo.id = "me-estilo"; (doc.head || doc.documentElement).append(estilo); }
  estilo.textContent = `body,body *{color:${CORES[prefs.tema]}!important;background-color:transparent!important;line-height:1.6!important${prefs.fonte ? `;font-family:${prefs.fonte}!important` : ""}}`;
}
function aplicar() {
  $("#l-pagina").dataset.tema = prefs.tema;
  if (!pagina) return;
  pagina.themes.fontSize(prefs.tamanho + "%");
  pagina.getContents().forEach(c => estilizar(c.document));
}
async function mudarPreferencia(campo, valor) {
  prefs[campo] = valor;
  salvar("me_leitor", prefs);
  const cfi = posicoes[idAberto]?.cfi;
  aplicar();
  if (campo !== "tema" && pagina && cfi) await pagina.display(cfi); // repagina no mesmo trecho
}
$("#l-fonte").value = prefs.fonte;
$("#l-tema").value = prefs.tema;
$("#l-fonte").onchange = e => mudarPreferencia("fonte", e.target.value);
$("#l-tema").onchange = e => mudarPreferencia("tema", e.target.value);
$("#l-menor").onclick = () => mudarPreferencia("tamanho", Math.max(70, prefs.tamanho - 10));
$("#l-maior").onclick = () => mudarPreferencia("tamanho", Math.min(180, prefs.tamanho + 10));

/* Leitor */
function mostrarProgresso() {
  const pct = posicoes[idAberto]?.pct;
  $("#l-progresso").textContent = pct == null ? "Calculando progresso…" : pct + "% lido";
}
function preencherSumario(itens, nivel = 0) {
  itens.forEach(i => {
    $("#l-sumario").add(new Option("\u00a0\u00a0".repeat(nivel) + i.label.trim(), i.href));
    preencherSumario(i.subitems || [], nivel + 1);
  });
}
async function lerLivro(id) {
  const leitor = $("#leitor"), atual = ++sessao;
  idAberto = id;
  $("#l-titulo").textContent = buscarSalvo(id)?.titulo || "";
  $("#l-sumario").replaceChildren(new Option("Sumário", ""));
  $("#l-progresso").textContent = "Abrindo…";
  leitor.showModal();
  try {
    const dados = await banco("readonly", s => s.get(id));
    if (!dados) throw new Error("sem arquivo");
    if (atual !== sessao) return;
    obra = ePub(dados);
    pagina = obra.renderTo($("#l-pagina"), { width: "100%", height: "100%", spread: "none", flow: "paginated" });
    pagina.hooks.content.register(c => estilizar(c.document));
    pagina.on("relocated", local => {
      const cfi = local.start.cfi, antes = posicoes[id] || {};
      const pct = obra.locations.length() ? Math.round(obra.locations.percentageFromCfi(cfi) * 100) : antes.pct;
      posicoes[id] = { cfi, pct };
      salvar("me_leitura", posicoes);
      mostrarProgresso();
    });
    aplicar();
    await pagina.display(posicoes[id]?.cfi);
    if (atual !== sessao) return;
    preencherSumario((await obra.loaded.navigation).toc);
    await obra.locations.generate(1600);
    if (atual === sessao) pagina.reportLocation();
  } catch {
    if (atual !== sessao) return;
    $("#l-progresso").textContent = "Não foi possível abrir. Remova o livro e importe o arquivo novamente.";
  }
}
$("#leitor").addEventListener("close", () => {
  sessao++;
  obra?.destroy();
  obra = pagina = idAberto = null;
  $("#l-pagina").replaceChildren();
});
$("#l-fechar").onclick = () => $("#leitor").close();
$("#l-voltar").onclick = () => pagina?.prev();
$("#l-avancar").onclick = () => pagina?.next();
$("#l-sumario").onchange = e => { if (e.target.value) pagina?.display(e.target.value); };
$("#leitor").addEventListener("keydown", e => {
  if (e.target.tagName === "SELECT") return;
  if (e.key === "ArrowLeft") pagina?.prev();
  if (e.key === "ArrowRight") pagina?.next();
});
