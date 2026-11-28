(()=>{"use strict";
/** Validação dos formulários — a mesma regra no navegador e no servidor. */
const TIPOS_PROJETO = {
  residencial: "Residencial", comercial: "Comercial", industrial: "Industrial",
  rural: "Rural", usina: "Usina ou grande porte", outro: "Outro / ainda não sei",
};
const soDigitos = (v) => String(v ?? "").replace(/\D/g, "");

function validarLead(d) {
  const erros = {};
  const nome = String(d.nome ?? "").trim();
  if (nome.length < 3 || nome.length > 120 || !/\p{L}{2,}/u.test(nome)) erros.nome = "Escreva seu nome.";
  let tel = soDigitos(d.telefone);
  if (tel.startsWith("55") && tel.length > 11) tel = tel.slice(2);
  if (!/^[1-9]\d(9\d{8}|[2-8]\d{7})$/.test(tel)) erros.telefone = "Informe DDD e número, como (11) 91234-5678.";
  const email = String(d.email ?? "").trim();
  if (email.length > 160 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}$/.test(email)) erros.email = "Informe um e-mail válido, como nome@provedor.com.";
  if (!Object.hasOwn(TIPOS_PROJETO, d.tipoProjeto)) erros.tipoProjeto = "Escolha o tipo de projeto.";
  if (String(d.mensagem ?? "").length > 2000) erros.mensagem = "Use até 2.000 caracteres.";
  if (!(d.consentimento === true || d.consentimento === "sim" || d.consentimento === "on"))
    erros.consentimento = "Marque a autorização para podermos entrar em contato.";
  return erros;
}

const cfg = JSON.parse(document.getElementById("cfg").textContent);
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const semMovimento = matchMedia("(prefers-reduced-motion: reduce)").matches;
const offline = document.documentElement.dataset.offline;
const rota = (p) => (offline ? offline + p.slice(1) + "index.html" : p);
const guarda = {
  ler(k, s = localStorage) { try { return s.getItem(k); } catch { return null; } },
  gravar(k, v, s = localStorage) { try { s.setItem(k, v); } catch { /* armazenamento indisponível */ } },
  apagar(k, s = localStorage) { try { s.removeItem(k); } catch { /* idem */ } },
};
const sessao = () => { try { return window.sessionStorage; } catch { return null; } };

/* ---------- Medição: nada é carregado ou registrado sem consentimento ---------- */
const temRastreio = Boolean(cfg.ga4 || cfg.gtm || cfg.pixel);
let consentiu = guarda.ler("consentimento") === "sim";
let carregado = false;
window.dataLayer = window.dataLayer || [];
function gtag() { window.dataLayer.push(arguments); }
const script = (src) => { const s = document.createElement("script"); s.async = true; s.src = src; document.head.append(s); };
function carregarRastreio() {
  if (carregado || !consentiu || !temRastreio) return;
  carregado = true;
  gtag("consent", "default", { ad_storage: "denied", analytics_storage: "denied", ad_user_data: "denied", ad_personalization: "denied" });
  gtag("consent", "update", { ad_storage: "granted", analytics_storage: "granted", ad_user_data: "granted", ad_personalization: "granted" });
  if (cfg.gtm) { window.dataLayer.push({ "gtm.start": Date.now(), event: "gtm.js" }); script("https://www.googletagmanager.com/gtm.js?id=" + encodeURIComponent(cfg.gtm)); }
  if (cfg.ga4) { script("https://www.googletagmanager.com/gtag/js?id=" + encodeURIComponent(cfg.ga4)); gtag("js", new Date()); gtag("config", cfg.ga4); }
  if (cfg.pixel) {
    const f = (window.fbq = function () { f.callMethod ? f.callMethod.apply(f, arguments) : f.queue.push(arguments); });
    f.push = f; f.loaded = true; f.version = "2.0"; f.queue = [];
    script("https://connect.facebook.net/en_US/fbevents.js");
    f("init", cfg.pixel); f("track", "PageView");
  }
}
/** Eventos de conversão. Nunca enviar dados pessoais. */
function evento(nome, dados = {}) {
  document.dispatchEvent(new CustomEvent("site:evento", { detail: { nome, dados } }));
  if (!consentiu) return;
  window.dataLayer.push({ event: nome, ...dados });
  if (cfg.ga4) gtag("event", nome, dados);
  if (cfg.pixel && window.fbq && nome === "generate_lead") window.fbq("track", "Lead");
}
window.SITE = { cfg, evento, rota };

const banner = $("[data-consentimento]");
if (banner) {
  const aceitar = $("[data-aceitar]", banner), recusar = $("[data-recusar]", banner);
  const abrir = () => {
    banner.hidden = false;
    $("[data-sem-rastreio]", banner).hidden = temRastreio;
    aceitar.hidden = !temRastreio;
    recusar.textContent = temRastreio ? "Recusar" : "Fechar";
  };
  const escolher = (v) => {
    const antes = consentiu;
    consentiu = v; guarda.gravar("consentimento", v ? "sim" : "nao"); banner.hidden = true;
    if (v) carregarRastreio(); else if (antes && carregado) location.reload();
  };
  aceitar.addEventListener("click", () => escolher(true));
  recusar.addEventListener("click", () => (temRastreio ? escolher(false) : (banner.hidden = true)));
  $$("[data-preferencias-cookies]").forEach((b) => b.addEventListener("click", () => { abrir(); recusar.focus(); }));
  if (temRastreio && !guarda.ler("consentimento")) abrir();
}
carregarRastreio();
document.addEventListener("click", (e) => {
  const a = e.target.closest("[data-evento]");
  if (a) evento(a.dataset.evento, { origem: location.pathname });
});

/* ---------- Navegação ---------- */
const topo = $("[data-topo]");
const sub = $("[data-submenu]");
if (sub) {
  const botao = $("button", sub);
  const definir = (aberto) => { sub.classList.toggle("aberto", aberto); sub.classList.toggle("fechado", !aberto); botao.setAttribute("aria-expanded", String(aberto)); };
  botao.addEventListener("click", () => definir(botao.getAttribute("aria-expanded") !== "true"));
  sub.addEventListener("keydown", (e) => { if (e.key === "Escape") { definir(false); botao.focus(); } });
  sub.addEventListener("mouseleave", () => { sub.classList.remove("fechado", "aberto"); botao.setAttribute("aria-expanded", "false"); });
  sub.addEventListener("focusout", (e) => { if (!sub.contains(e.relatedTarget)) { sub.classList.remove("fechado", "aberto"); botao.setAttribute("aria-expanded", "false"); } });
}
const menu = $("[data-menu]");
if (menu) {
  $("[data-abrir-menu]").addEventListener("click", () => menu.showModal());
  $("[data-fechar-menu]").addEventListener("click", () => menu.close());
  menu.addEventListener("click", (e) => { if (e.target.closest("a")) menu.close(); });
  matchMedia("(min-width: 1021px)").addEventListener("change", (m) => { if (m.matches && menu.open) menu.close(); });
}

/* ---------- Rolagem: cabeçalho, profundidade, texto progressivo, botão móvel ---------- */
const paralaxes = semMovimento ? [] : $$("[data-paralaxe]");
const flutuante = $("[data-flutuante]");
const evitar = $$(".area-sim, .proposta, .formulario, .rodape");
const abertura = $(".hero, .capa");
const frase = !semMovimento && $("[data-acender]");
let palavras = [];
if (frase) {
  const quebrar = (no) => [...no.childNodes].forEach((f) => {
    if (f.nodeType === 1) return quebrar(f);
    const frag = document.createDocumentFragment();
    f.textContent.split(/(\s+)/).forEach((p) => {
      if (!p.trim()) return frag.append(p);
      const s = document.createElement("span"); s.className = "palavra"; s.textContent = p; frag.append(s);
    });
    f.replaceWith(frag);
  });
  quebrar(frase);
  palavras = $$(".palavra", frase);
}
let pendente = false;
function aoRolar() {
  pendente = false;
  const y = scrollY, h = innerHeight;
  topo?.classList.toggle("rolou", y > 24);
  for (const el of paralaxes) {
    const r = el.parentElement.getBoundingClientRect();
    if (r.bottom < 0 || r.top > h) continue;
    const fator = Number(el.dataset.paralaxe) * (innerWidth < 700 ? 0.5 : 1);
    const desloc = el.classList.contains("encerramento__imagem") ? (r.top + r.height / 2 - h / 2) * -fator : Math.max(-r.top, 0) * fator;
    el.style.transform = `translate3d(0, ${desloc.toFixed(1)}px, 0)`;
  }
  if (palavras.length) {
    const r = frase.getBoundingClientRect();
    const avanco = Math.min(Math.max((h * 0.9 - r.top) / (r.height + h * 0.35), 0), 1) * palavras.length;
    palavras.forEach((p, i) => (p.style.opacity = i < avanco ? 1 : 0.18));
  }
  if (flutuante) {
    const ocupado = evitar.some((el) => { const r = el.getBoundingClientRect(); return r.top < h - 80 && r.bottom > h - 80; });
    flutuante.classList.toggle("expandido", y > h * 0.8 && !ocupado);
    flutuante.classList.toggle("oculto", ocupado && innerWidth <= 700);
    // Na abertura os botões principais já estão visíveis; o atalho não os cobre.
    flutuante.classList.toggle("recolhido", Boolean(abertura) && y < h * 0.4);
  }
}
const pedir = () => { if (!pendente) { pendente = true; requestAnimationFrame(aoRolar); } };
addEventListener("scroll", pedir, { passive: true });
addEventListener("resize", pedir, { passive: true });
aoRolar();

/* ---------- Soluções ---------- */
$$("[data-paineis]").forEach((grupo) => {
  const itens = $$(".painel", grupo);
  const ativar = (alvo) => itens.forEach((p) => { const sim = p === alvo; p.classList.toggle("ativo", sim); $("h3 button", p).setAttribute("aria-expanded", String(sim)); });
  itens.forEach((p) => {
    let espera;
    p.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") espera = setTimeout(() => ativar(p), 120); });
    p.addEventListener("pointerleave", () => clearTimeout(espera));
    p.addEventListener("focusin", () => ativar(p));
    $("h3 button", p).addEventListener("click", () => ativar(p));
  });
});

/* ---------- Processo e benefícios ---------- */
const noMeio = (els, fn) => {
  if (!els.length || !("IntersectionObserver" in window)) return;
  const io = new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && fn(e.target)), { rootMargin: "-45% 0px -50% 0px" });
  els.forEach((el) => io.observe(el));
};
$$("[data-processo]").forEach((sec) => {
  const etapas = $$("[data-etapa]", sec), fotos = $$(".processo__visor > div", sec), num = $("[data-numero]", sec), barra = $("[data-progresso]", sec);
  const ativar = (el) => {
    const i = Number(el.dataset.etapa);
    etapas.forEach((x) => x.classList.toggle("ativo", x === el));
    fotos.forEach((f, j) => { f.classList.toggle("ativo", j === i); f.classList.toggle("visto", j < i); });
    num.textContent = String(i + 1).padStart(2, "0");
    barra.style.setProperty("--p", (i + 1) / etapas.length);
  };
  ativar(etapas[0]);
  noMeio(etapas, ativar);
});
$$("[data-beneficios]").forEach((sec) => {
  const itens = $$("[data-beneficio]", sec), fotos = $$(".beneficios__foto > div", sec);
  const ativar = (el) => { itens.forEach((x) => x.classList.toggle("ativo", x === el)); fotos.forEach((f, i) => f.classList.toggle("ativo", i === Number(el.dataset.beneficio))); };
  itens.forEach((li) => li.addEventListener("pointerenter", () => ativar(li)));
  noMeio(itens, ativar);
});

/* ---------- Contadores (apenas indicadores reais configurados) ---------- */
if (!semMovimento && "IntersectionObserver" in window) {
  const io = new IntersectionObserver((es) => es.forEach((e) => {
    if (!e.isIntersecting) return;
    io.unobserve(e.target);
    const el = e.target, alvo = Number(el.dataset.contar), final = el.textContent, sufixo = final.replace(/^[\d.,\s]+/, ""), t0 = performance.now();
    const passo = (t) => { const k = Math.min((t - t0) / 1400, 1); el.textContent = k === 1 ? final : Math.round(alvo * (1 - (1 - k) ** 3)).toLocaleString("pt-BR") + sufixo; if (k < 1) requestAnimationFrame(passo); };
    requestAnimationFrame(passo);
  }));
  $$("[data-contar]").forEach((el) => io.observe(el));
}

/* ---------- Formulários ---------- */
const mascaraTel = (v) => {
  const d = soDigitos(v).slice(0, 11);
  if (d.length < 3) return d;
  const corte = d.length > 10 ? 7 : 6;
  return `(${d.slice(0, 2)}) ${d.slice(2, corte)}${d.length > corte ? "-" + d.slice(corte) : ""}`;
};
function mostrarErros(form, erros) {
  let primeiro;
  $$("input[name], select[name], textarea[name]", form).forEach((el) => {
    const p = el.id && $(`#${CSS.escape(el.id)}-erro`, form);
    if (!p) return;
    const msg = erros[el.name];
    p.hidden = !msg; p.textContent = msg || "";
    if (msg) { el.setAttribute("aria-invalid", "true"); el.setAttribute("aria-describedby", p.id); primeiro ||= el; }
    else { el.removeAttribute("aria-invalid"); if (el.getAttribute("aria-describedby") === p.id) el.removeAttribute("aria-describedby"); }
  });
  primeiro?.focus();
}
$$("form[data-lead]").forEach((form) => {
  const aberto = Date.now();
  const estado = $(".formulario__estado", form), botao = $('[type="submit"]', form);
  const tel = form.elements.telefone;
  tel.addEventListener("blur", () => { const d = soDigitos(tel.value); if (d.length === 10 || d.length === 11) tel.value = mascaraTel(d); });
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    if (botao.getAttribute("aria-busy") === "true") return;
    estado.textContent = ""; estado.classList.remove("formulario__estado--erro");
    const d = Object.fromEntries(new FormData(form));
    d.consentimento = form.elements.consentimento.checked;
    const erros = validarLead(d);
    mostrarErros(form, erros);
    if (Object.keys(erros).length) return evento("form_erro_validacao", { formulario: form.id });
    const extra = $("[data-rotulo]", form);
    const corpo = { ...d, detalhe: extra?.value ? `${extra.dataset.rotulo}: ${extra.value}` : "", pagina: location.pathname, politica: cfg.politica, tempoMs: Date.now() - aberto };
    if (form.hasAttribute("data-com-simulacao") && window.SITE.simulacao) corpo.simulacao = window.SITE.simulacao;
    botao.setAttribute("aria-busy", "true");
    const rotulo = botao.textContent; botao.textContent = "Enviando…";
    try {
      if (!cfg.endpoint || offline !== undefined) throw Object.assign(new Error(), { motivo: offline !== undefined ? "previa" : "config" });
      const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 15000);
      const r = await fetch(cfg.endpoint, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(corpo), signal: ctl.signal }).finally(() => clearTimeout(t));
      const j = await r.json().catch(() => null);
      if (r.status === 422 && j?.erros) { mostrarErros(form, j.erros); throw Object.assign(new Error(), { motivo: "campos" }); }
      if (!r.ok || j?.ok !== true) throw Object.assign(new Error(), { motivo: r.status === 429 ? "limite" : "servidor" });
      const s = sessao();
      if (s) guarda.gravar("lead", JSON.stringify({ protocolo: j.protocolo, tipo: d.tipoProjeto, origem: form.id }), s);
      else evento("generate_lead", { tipo_projeto: d.tipoProjeto, formulario: form.id });
      location.assign(rota("/obrigado/"));
    } catch (erro) {
      const textos = {
        previa: "Nesta prévia aberta sem servidor, o envio está desligado. Nada foi enviado.",
        config: "O envio por este formulário ainda não está configurado. Nada foi enviado.",
        campos: "Confira os campos destacados.",
        limite: "Muitas tentativas em pouco tempo. Aguarde alguns minutos. Este pedido não foi enviado.",
      };
      estado.classList.add("formulario__estado--erro");
      estado.textContent = textos[erro.motivo] || "Não foi possível enviar agora. Seus dados continuam no formulário; tente novamente.";
      if (erro.motivo !== "campos") {
        const msg = `Olá! Sou ${d.nome} e quero uma proposta (${TIPOS_PROJETO[d.tipoProjeto]}).`;
        const alt = cfg.whatsapp ? [`https://wa.me/${cfg.whatsapp}?text=${encodeURIComponent(msg)}`, "Enviar pelo WhatsApp"] : cfg.email ? [`mailto:${cfg.email}?subject=${encodeURIComponent("Pedido de proposta")}&body=${encodeURIComponent(msg)}`, "Enviar por e-mail"] : null;
        if (alt) { const a = document.createElement("a"); a.href = alt[0]; a.textContent = alt[1]; a.rel = "noopener"; estado.append(" ", a); }
      }
      evento("form_erro_envio", { formulario: form.id, motivo: erro.motivo || "rede" });
    } finally { botao.removeAttribute("aria-busy"); botao.textContent = rotulo; }
  });
});
const tipoUrl = new URLSearchParams(location.search).get("tipo");
if (tipoUrl && Object.hasOwn(TIPOS_PROJETO, tipoUrl)) $$("#lead-contato-tipoProjeto").forEach((s) => (s.value = tipoUrl));
if ($("[data-obrigado]")) {
  const s = sessao(), bruto = s && guarda.ler("lead", s);
  if (bruto) {
    try {
      const l = JSON.parse(bruto);
      evento("generate_lead", { tipo_projeto: l.tipo, formulario: l.origem });
      if (l.protocolo) { const p = $("[data-protocolo]"); p.textContent = "Protocolo: " + l.protocolo; p.hidden = false; }
    } catch { /* ignora registro inválido */ }
    guarda.apagar("lead", s);
  } else {
    const h = $("[data-obrigado] h1"); h.textContent = "Página de confirmação";
    $("[data-obrigado] p").textContent = "Não há um envio recente neste navegador. Se quiser uma proposta, use o formulário de contato.";
  }
}

})();