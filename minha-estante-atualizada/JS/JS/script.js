// Se o Google Books recusar por limite de uso, cole aqui sua chave de API.
const API_KEY = "AIzaSyBVPqBkRGfgfgidsTDAs_0VY7-8VkGsLS8";
const STATUS = { quero: "Quero ler", lendo: "Lendo", lido: "Já li" };
const $ = s => document.querySelector(s);

function carregar(chave, padrao) {
  try { return JSON.parse(localStorage.getItem(chave)) ?? padrao; } catch { return padrao; }
}
function salvar(chave, valor) {
  try { localStorage.setItem(chave, JSON.stringify(valor)); return true; }
  catch { return false; }
}
let livros = carregar("me_livros", []);
let perfil = carregar("me_perfil", {});

// Cria elementos sem innerHTML, para que textos da API nunca virem código.
function el(tag, props = {}, ...filhos) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...filhos.filter(Boolean));
  return e;
}
const botao = (texto, acao, classe = "btn") => el("button", { type: "button", textContent: texto, className: classe, onclick: acao });
const capa = l => l.capa
  ? el("img", { src: l.capa, alt: "Capa de " + l.titulo, className: "capa", loading: "lazy" })
  : el("div", { className: "capa sem-capa", textContent: l.titulo });
const buscarSalvo = id => livros.find(l => l.id === id);

let timer;
function avisar(msg) {
  const t = $("#toast");
  t.textContent = msg;
  if (t.showPopover) { if (t.matches(":popover-open")) t.hidePopover(); t.showPopover(); }
  clearTimeout(timer);
  timer = setTimeout(() => t.hidePopover?.(), 2200);
}

/* Navegação */
function ir(tela) {
  document.querySelectorAll(".tela").forEach(s => s.classList.toggle("ativa", s.id === tela));
  document.querySelectorAll(".menu button").forEach(b => b.classList.toggle("ativo", b.dataset.ir === tela));
  scrollTo(0, 0);
}
document.querySelectorAll("[data-ir]").forEach(b => b.onclick = () => ir(b.dataset.ir));

/* Google Books */
function converter(item) {
  const v = item.volumeInfo || {};
  const texto = new DOMParser().parseFromString(v.description || "", "text/html").body.textContent;
  return {
    id: item.id,
    titulo: v.title || "Sem título",
    autor: (v.authors || ["Autor não informado"]).join(", "),
    descricao: texto,
    capa: (v.imageLinks?.thumbnail || "").replace("http:", "https:"),
    editora: v.publisher || "",
    data: v.publishedDate || "",
    paginas: v.pageCount || 0
  };
}
let pedido = 0;
$("#form-busca").onsubmit = async ev => {
  ev.preventDefault();
  const termo = $("#termo").value.trim();
  if (!termo) return;
  const atual = ++pedido, aviso = $("#aviso"), lista = $("#resultados");
  aviso.textContent = "Procurando nas prateleiras…";
  lista.replaceChildren(...Array.from({ length: 4 }, () => el("div", { className: "esqueleto" })));
  const params = new URLSearchParams({ q: `${$("#tipo-busca").value}:${termo}`, maxResults: 24, printType: "books" });
  if (API_KEY) params.set("key", API_KEY);
  try {
    const r = await fetch("https://www.googleapis.com/books/v1/volumes?" + params);
    if (!r.ok) throw new Error(r.status === 429 ? "O Google Books atingiu o limite de pesquisas. Tente mais tarde ou configure uma chave de API." : "O Google Books não respondeu. Tente novamente.");
    const dados = await r.json();
    if (atual !== pedido) return;
    const achados = (dados.items || []).map(converter);
    aviso.textContent = achados.length ? `Resultados para “${termo}”` : "Nenhum livro encontrado. Tente outro título ou autor.";
    lista.replaceChildren(...achados.map(cartao));
  } catch (erro) {
    if (atual !== pedido) return;
    lista.replaceChildren();
    aviso.textContent = erro instanceof TypeError ? "Sem conexão. Verifique a internet e tente novamente." : erro.message;
  }
};
function cartao(livro) {
  const img = capa(livro);
  img.onclick = () => abrir(livro);
  const add = botao(buscarSalvo(livro.id) ? "Na estante" : "Adicionar", () => adicionar(livro));
  add.disabled = !!buscarSalvo(livro.id);
  add.dataset.id = livro.id;
  return el("article", { className: "card" }, img, el("h3", { textContent: livro.titulo }),
    el("p", { textContent: livro.autor }), botao("Ver detalhes", () => abrir(livro), "btn contorno"), add);
}

/* Estante */
function marcarBotoes(id, salvo) {
  document.querySelectorAll(`.card [data-id="${CSS.escape(id)}"]`).forEach(b => {
    b.disabled = salvo; b.textContent = salvo ? "Na estante" : "Adicionar";
  });
}
// Salva, redesenha e informa o resultado.
function atualizar(msg, novoId) {
  const ok = salvar("me_livros", livros);
  desenhar(novoId);
  avisar(ok ? msg : "Não foi possível salvar neste navegador");
}
function adicionar(livro, extra = {}, msg = "Livro colocado na estante") {
  if (buscarSalvo(livro.id)) return;
  livros.push({ ...livro, status: "quero", favorito: false, ...extra });
  marcarBotoes(livro.id, true);
  atualizar(msg, livro.id);
}
function remover(id) {
  $("#detalhes").close();
  const fim = () => {
    if (id.startsWith("epub-")) apagarEpub(id);
    livros = livros.filter(l => l.id !== id);
    marcarBotoes(id, false);
    atualizar("Livro removido");
  };
  const no = document.querySelector(`.livro[data-id="${CSS.escape(id)}"]`);
  if (no && no.offsetParent) { no.classList.add("sai"); setTimeout(fim, 450); }
  else fim();
}
function naEstante(l, novoId) {
  const n = [...l.id].reduce((s, c) => s + c.charCodeAt(0), 0);
  const b = el("button", { type: "button", className: "livro" + (l.id === novoId ? " entra" : ""), title: `${l.titulo}, de ${l.autor}`, onclick: () => abrir(l) },
    el("span", { className: "lombada", textContent: l.titulo }), capa(l),
    l.favorito && el("span", { className: "estrela", textContent: "★" }));
  if (l.favorito) b.title += " (favorito)";
  b.dataset.id = l.id;
  b.style.setProperty("--h", 158 + n % 30 + "px");
  b.style.setProperty("--e", Math.min(34, Math.max(22, (l.paginas || 200) / 16)) + "px");
  b.style.setProperty("--cor", ["#5b1224", "#7a1f35", "#3d0c1b", "#8a3a46"][n % 4]);
  return b;
}
function desenhar(novoId) {
  const soFav = $("#so-favoritos").checked;
  $("#movel").replaceChildren(...Object.entries(STATUS).map(([chave, nome]) => {
    const lista = livros.filter(l => l.status === chave && (!soFav || l.favorito));
    const vazio = el("div", { className: "nada" }, el("i"), el("i"), el("i"),
      el("span", { textContent: soFav ? "Nenhum favorito nesta prateleira." : "Esta prateleira espera o primeiro livro." }));
    return el("div", { className: "andar" }, el("h3", { textContent: nome }),
      el("div", { className: "prateleira" }, ...(lista.length ? lista.map(l => naEstante(l, novoId)) : [vazio])));
  }));
  const conta = s => livros.filter(l => l.status === s).length;
  $("#stats").replaceChildren(...[["Já li", conta("lido")], ["Lendo", conta("lendo")], ["Quero ler", conta("quero")], ["Favoritos", livros.filter(l => l.favorito).length]]
    .map(([nome, total]) => el("div", {}, el("strong", { textContent: total }), nome)));
  $("#progresso").textContent = perfil.meta ? `Meta do ano: ${conta("lido")} de ${perfil.meta} livros marcados como lidos.` : "";
}

/* Painel de detalhes */
function abrir(livro) {
  const d = $("#detalhes"), salvo = buscarSalvo(livro.id), l = salvo || livro;
  const mudar = (campos, msg) => {
    if (!salvo) adicionar(l, campos, msg);
    else { Object.assign(salvo, campos); atualizar(msg, l.id); }
    abrir(l);
  };
  const status = Object.entries(STATUS).map(([k, nome]) =>
    botao(nome, () => mudar({ status: k }, "Guardado em " + nome), "btn contorno" + (salvo?.status === k ? " ativo" : "")));
  const tirar = salvo && botao("Remover", () => {
    if (tirar.textContent === "Remover") tirar.textContent = "Confirmar remoção";
    else remover(l.id);
  });
  const info = [l.editora, l.data.slice(0, 4), l.paginas ? l.paginas + " páginas" : ""].filter(Boolean).join(", ");
  d.replaceChildren(
    el("div", { className: "ficha" }, capa(l), el("div", {},
      el("h2", { id: "d-titulo", textContent: l.titulo }), el("p", { textContent: l.autor }),
      el("p", { className: "info", textContent: info }),
      el("div", { className: "acoes" }, ...status))),
    el("p", { className: "desc", textContent: l.descricao || "Este livro não tem descrição." }),
    el("div", { className: "acoes" },
      botao(salvo?.favorito ? "★ Favorito" : "☆ Favoritar", () => mudar({ favorito: !salvo?.favorito }, salvo?.favorito ? "Removido dos favoritos" : "Adicionado aos favoritos"), "btn contorno"),
      l.epub && botao("Ler livro", () => { d.close(); lerLivro(l.id); }),
      tirar, botao("Fechar", () => d.close(), "btn contorno")));
  if (!d.open) d.showModal();
}

/* Perfil */
function saudar() { $("#saudacao").textContent = perfil.nome ? `Boas leituras, ${perfil.nome}` : "Boas leituras"; }
$("#nome").value = perfil.nome || "";
$("#meta").value = perfil.meta || "";
$("#form-perfil").onsubmit = ev => {
  ev.preventDefault();
  perfil = { nome: $("#nome").value.trim(), meta: Number($("#meta").value) || 0 };
  const ok = salvar("me_perfil", perfil);
  saudar(); desenhar(); avisar(ok ? "Perfil salvo" : "Não foi possível salvar neste navegador");
};
$("#so-favoritos").onchange = () => desenhar();

saudar(); desenhar(); ir("inicio");
