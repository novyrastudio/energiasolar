(()=>{"use strict";
/**
 * Motor de cálculo — usado pelo navegador, pelo servidor e pelos testes.
 * Funções puras, sem dependências. Todos os parâmetros vêm de config/simulador.mjs.
 * Metodologia completa: docs/SIMULADOR.md
 */
const CENARIOS = ["conservador", "referencia", "favoravel"];
const DIAS_MES = 30.4167;

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const arred = (v, casas = 0) => { const k = 10 ** casas; return Math.round(v * k) / k; };

function validarEntrada(e, p) {
  const erros = {};
  const tipos = ["residencial", "comercial", "industrial", "rural"];
  const conta = num(e.conta), consumo = num(e.consumo), tarifa = num(e.tarifa);
  if (conta === null && consumo === null) erros.conta = "Informe o valor médio da conta ou o consumo em kWh.";
  if (conta !== null && (conta < p.limites.contaMin || conta > p.limites.contaMax))
    erros.conta = `Informe um valor entre R$ ${p.limites.contaMin} e R$ ${p.limites.contaMax.toLocaleString("pt-BR")}.`;
  if (consumo !== null && (consumo < p.limites.consumoMin || consumo > p.limites.consumoMax))
    erros.consumo = `Informe um consumo entre ${p.limites.consumoMin} e ${p.limites.consumoMax.toLocaleString("pt-BR")} kWh por mês.`;
  if (tarifa !== null && (tarifa < 0.2 || tarifa > 3)) erros.tarifa = "A tarifa com impostos costuma ficar entre R$ 0,20 e R$ 3,00 por kWh. Confira o valor.";
  if (!Object.hasOwn(p.irradiacao, e.uf)) erros.uf = "Selecione o estado.";
  if (!tipos.includes(e.tipo)) erros.tipo = "Selecione o tipo de imóvel.";
  if (e.ligacao && !Object.hasOwn(p.disponibilidadeKwh, e.ligacao)) erros.ligacao = "Tipo de ligação inválido.";
  if (e.grupo && !["A", "B", "nao-sei"].includes(e.grupo)) erros.grupo = "Grupo tarifário inválido.";
  return erros;
}

function percentualFioB(ano, cenario, p) {
  const c = p.fioB.cronograma;
  if (c[ano] !== undefined) return c[ano];
  const anos = Object.keys(c).map(Number).sort((a, b) => a - b);
  if (ano < anos[0]) return 0;
  return p.fioB.apos2028[cenario];
}

function anoDeOperacao(data, p) {
  const d = new Date(data);
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + p.mesesAteOperar);
  return d.getUTCFullYear();
}

function grupoEfetivo(e, p) {
  if (e.tipo === "residencial") return "B";
  if (e.grupo === "A" || e.grupo === "B") return e.grupo;
  return (e.tipo === "comercial" || e.tipo === "industrial") && (e.conta ?? 0) >= p.grupoA.acimaDeContaMensal ? "A" : "B";
}

/** Tarifa e consumo de um cenário, priorizando o que o visitante informou. */
function lerConsumo(e, p, cen, grupo) {
  const cip = p.iluminacaoPublica[e.tipo] ?? 0;
  const tabela = p.tarifasPorDistribuidora?.[e.distribuidora]?.[e.tipo];
  const tarifaPadrao = grupo === "A" ? p.grupoA.tarifaEnergia[cen] : (tabela || p.tarifa[e.tipo][cen]);
  const parcela = grupo === "A" ? p.grupoA.parcelaEnergia[cen] : 1;
  let tarifa = num(e.tarifa), consumo = num(e.consumo), origemTarifa = "informada", origemConsumo = "informado";

  if (tarifa === null) {
    origemTarifa = tabela && grupo === "B" ? "tabela" : "premissa";
    if (consumo !== null && num(e.conta) !== null && grupo === "B") {
      const implicita = (e.conta - cip) / consumo;
      if (implicita >= 0.35 && implicita <= 2.2) { tarifa = implicita; origemTarifa = "calculada"; }
    }
    if (tarifa === null) tarifa = tarifaPadrao;
  }
  if (consumo === null) {
    consumo = Math.max((e.conta - cip) * parcela / tarifa, 0);
    origemConsumo = "estimado";
  }
  const conta = num(e.conta) ?? consumo * tarifa / parcela + cip;
  return { tarifa, consumo, conta, cip, parcela, origemTarifa, origemConsumo };
}

function mensalGrupoB(consumo, geracao, tarifa, disp, sim, fb) {
  const instantaneo = Math.min(geracao * sim, consumo);
  const daRede = consumo - instantaneo;
  const injetado = geracao - instantaneo;
  const compensado = Math.min(injetado, daRede);
  const energia = Math.max(disp * tarifa, (daRede - compensado) * tarifa + compensado * tarifa * fb);
  return { instantaneo, injetado, compensado, creditos: injetado - compensado, energia };
}

function cenario(e, p, cen, anoInicio) {
  const grupo = grupoEfetivo(e, p);
  const base = lerConsumo(e, p, cen, grupo);
  const hsp = p.irradiacao[e.uf] * p.variacaoIrradiacao[cen];
  const pr = p.desempenho[cen];
  const porKwp = hsp * DIAS_MES * pr;
  const ligacao = e.ligacao || p.ligacaoPadrao[e.tipo];
  const disp = grupo === "B" ? p.disponibilidadeKwh[ligacao] : 0;
  const alvo = grupo === "B" ? Math.max(base.consumo - disp, 0) : base.consumo * p.grupoA.cobertura[cen];
  const kwp = alvo / porKwp;
  const sim = p.simultaneidade[e.tipo][cen];
  const peso = p.fioB.pesoNaTarifa[cen];
  const reajuste = num(e.reajuste) ?? 0;

  const preco = faixaPreco(kwp, p);
  const investimento = preco ? kwp * preco[cen === "conservador" ? "max" : cen === "favoravel" ? "min" : "med"] : null;

  const anos = [];
  let acumulado = 0;
  for (let i = 0; i < p.horizonteAnos; i++) {
    const ano = anoInicio + i;
    const perda = p.degradacao.primeiroAno[cen] + p.degradacao.anual[cen] * i;
    const geracao = alvo * (1 - perda);
    const fator = (1 + reajuste) ** i;
    const t = base.tarifa * fator;
    const fb = peso * percentualFioB(ano, cen, p);
    let sem, com, mes = null;
    if (grupo === "B") {
      mes = mensalGrupoB(base.consumo, geracao, t, disp, sim, fb);
      sem = Math.max(base.consumo, disp) * t + base.cip * fator;
      com = mes.energia + base.cip * fator;
    } else {
      // Grupo A: demanda e demais parcelas não mudam; energia autoconsumida zera, injetada paga Fio B.
      const instantaneo = Math.min(geracao * sim, base.consumo);
      const compensado = Math.min(geracao - instantaneo, base.consumo - instantaneo);
      const economiaEnergia = instantaneo * t + compensado * t * (1 - fb);
      sem = base.conta * fator;
      com = Math.max(sem - economiaEnergia, sem * (1 - base.parcela));
      mes = { instantaneo, injetado: geracao - instantaneo, compensado, creditos: 0 };
    }
    const manutencao = investimento ? investimento * p.manutencaoAnual : 0;
    const economiaAno = (sem - com) * 12 - manutencao;
    acumulado += economiaAno;
    anos.push({ ano, geracaoMensal: geracao, semSolar: sem, comSolar: com, economiaAno, acumulado,
      instantaneo: mes.instantaneo, injetado: mes.injetado });
  }
  const um = anos[0];
  return { grupo, ligacao, ...base, kwp, hsp, pr, geracaoMensal: um.geracaoMensal,
    contaSem: um.semSolar, contaCom: um.comSolar, economiaMensal: um.semSolar - um.comSolar,
    economiaAnual: um.economiaAno, acumulado, investimento, anos,
    instantaneo: um.instantaneo, injetado: um.injetado };
}

function faixaPreco(kwp, p) {
  if (!p.precoPorKwp?.length) return null;
  const f = p.precoPorKwp.find((x) => kwp <= x.ateKwp);
  if (!f || !(f.min > 0) || !(f.max >= f.min)) return null;
  return { min: f.min, max: f.max, med: (f.min + f.max) / 2 };
}

const faixa = (cs, k, casas = 0) => {
  const v = CENARIOS.map((c) => cs[c][k]);
  return { min: arred(Math.min(...v), casas), ref: arred(cs.referencia[k], casas), max: arred(Math.max(...v), casas) };
};

function simular(entrada, p, agora = new Date()) {
  const erros = validarEntrada(entrada, p);
  if (Object.keys(erros).length) return { ok: false, erros };
  const anoInicio = anoDeOperacao(agora, p);
  const cs = Object.fromEntries(CENARIOS.map((c) => [c, cenario(entrada, p, c, anoInicio)]));
  const r = cs.referencia;

  if (r.kwp <= 0.15) {
    return { ok: false, erros: { conta: "Com esses dados, o consumo fica perto do mínimo cobrado pela distribuidora e a economia seria muito pequena. Confira o valor ou fale com a equipe." } };
  }

  const avisos = [];
  if (r.grupo === "A") avisos.push("Unidade tratada como grupo A (média ou alta tensão). A demanda contratada não é reduzida pela geração solar e esta é apenas uma indicação muito preliminar.");
  if (cs.conservador.kwp > p.limites.microKw) avisos.push(`Parte da faixa de potência supera ${p.limites.microKw} kW, limite da microgeração. O projeto pode exigir enquadramento como minigeração e estudo específico.`);
  if (r.origemTarifa === "premissa") avisos.push("A tarifa usada é uma premissa genérica. Informe o consumo em kWh ou a tarifa da sua fatura para estreitar a estimativa.");
  if (r.origemTarifa === "calculada") avisos.push("A tarifa foi calculada a partir do valor da conta e do consumo informados.");
  if (anoInicio + p.horizonteAnos > 2029) avisos.push("A partir de 2029 a regra do Fio B ainda depende de definição regulatória; a projeção usa uma premissa que pode mudar.");

  const acumulados = r.anos.map((a, i) => {
    const v = CENARIOS.map((c) => cs[c].anos[i].acumulado);
    return { ano: a.ano, min: arred(Math.min(...v)), ref: arred(a.acumulado), max: arred(Math.max(...v)),
      geracaoAnual: arred(a.geracaoMensal * 12), economiaAno: arred(a.economiaAno) };
  });

  const investimento = CENARIOS.every((c) => cs[c].investimento !== null) ? faixa(cs, "investimento") : null;

  return {
    ok: true,
    entrada: { ...entrada },
    anoInicio,
    grupo: r.grupo,
    ligacao: r.ligacao,
    premissas: {
      revisadoEm: p.revisadoEm, irradiacao: p.irradiacao[entrada.uf], desempenho: r.pr, tarifa: arred(r.tarifa, 3),
      origemTarifa: r.origemTarifa, origemConsumo: r.origemConsumo, disponibilidadeKwh: r.grupo === "B" ? p.disponibilidadeKwh[r.ligacao] : null,
      fioBAno1: percentualFioB(anoInicio, "referencia", p), simultaneidade: p.simultaneidade[entrada.tipo].referencia,
      reajuste: num(entrada.reajuste) ?? 0, horizonte: p.horizonteAnos,
    },
    consumo: faixa(cs, "consumo"),
    potencia: faixa(cs, "kwp", 1),
    geracaoMensal: faixa(cs, "geracaoMensal"),
    contaSem: faixa(cs, "contaSem"),
    contaCom: faixa(cs, "contaCom"),
    economiaMensal: faixa(cs, "economiaMensal"),
    economiaAnual: faixa(cs, "economiaAnual"),
    acumulado: faixa(cs, "acumulado"),
    destino: { instantaneo: arred(r.instantaneo), injetado: arred(r.injetado) },
    investimento,
    anos: acumulados,
    avisos,
  };
}

/** Resumo curto, usado no lead e na mensagem de WhatsApp. */
function resumoTexto(s) {
  if (!s?.ok) return "";
  const n = (v, c = 0) => v.toLocaleString("pt-BR", { minimumFractionDigits: c, maximumFractionDigits: c });
  const e = s.entrada;
  return [
    `Imóvel ${e.tipo} em ${e.cidade ? e.cidade + "/" : ""}${e.uf}`,
    e.conta ? `conta média de R$ ${n(e.conta)}` : `consumo de ${n(e.consumo)} kWh/mês`,
    `potência estimada de ${n(s.potencia.min, 1)} a ${n(s.potencia.max, 1)} kWp`,
    `economia mensal estimada de R$ ${n(s.economiaMensal.min)} a R$ ${n(s.economiaMensal.max)} no primeiro ano`,
  ].join("; ") + ".";
}

const P = window.SITE.cfg.simulador;
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const n = (v, c = 0) => v.toLocaleString("pt-BR", { minimumFractionDigits: c, maximumFractionDigits: c });
const rs = (v) => "R$ " + n(v);
const compacto = (v) => (Math.abs(v) >= 1e6 ? "R$ " + n(v / 1e6, 1) + " mi" : Math.abs(v) >= 1e3 ? "R$ " + n(v / 1e3) + " mil" : rs(v));
const intervalo = (f, fmt = n) => (fmt(f.min) === fmt(f.max) ? fmt(f.min) : `${fmt(f.min)} a ${fmt(f.max)}`);
const dinheiro = (f) => (f.min === f.max ? rs(f.min) : `${rs(f.min)} a ${n(f.max)}`);
const e = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const lerNumero = (v) => {
  let s = String(v ?? "").replace(/R\$|\s|kwh/gi, "");
  if (!s) return null;
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");
  const x = Number(s);
  return Number.isFinite(x) ? x : NaN;
};

/* ---------- Estimativa rápida do topo ---------- */
$$("[data-previa-sim]").forEach((form) => {
  const faixaEl = $("[data-previa-faixa]", form), oculto = $("[data-previa-conta]", form), uf = form.elements.uf;
  const atualizar = () => {
    const pos = Number(faixaEl.value) / 1000;
    const conta = Math.round((100 * 50 ** pos) / 10) * 10;
    oculto.value = conta;
    faixaEl.style.setProperty("--pos", pos * 100 + "%");
    faixaEl.setAttribute("aria-valuetext", rs(conta));
    $("[data-previa-valor]", form).textContent = rs(conta);
    const s = simular({ conta, uf: uf.value, tipo: "residencial" }, P);
    $("[data-previa-economia]", form).textContent = s.ok ? dinheiro(s.economiaMensal) : "Muito baixa";
    $("[data-previa-potencia]", form).textContent = s.ok ? intervalo(s.potencia, (v) => n(v, 1)) + " kWp" : "Fale conosco";
  };
  faixaEl.addEventListener("input", atualizar);
  uf.addEventListener("change", atualizar);
  atualizar();
});

/* ---------- Gráfico de economia acumulada ---------- */
function grafico(el, anos) {
  const W = Math.max(el.clientWidth, 280), H = Math.round(Math.min(Math.max(W * 0.46, 210), 300));
  const m = { t: 12, r: 8, b: 28, l: 66 };
  const topo = Math.max(...anos.map((a) => a.max), 1), fundo = Math.min(0, ...anos.map((a) => a.min));
  const bruto = (topo - fundo) / 4, base = 10 ** Math.floor(Math.log10(bruto)), passo = [1, 2, 2.5, 5, 10].map((k) => k * base).find((v) => v >= bruto);
  const y0 = Math.floor(fundo / passo) * passo, y1 = Math.ceil(topo / passo) * passo;
  const x = (i) => m.l + (i / (anos.length - 1)) * (W - m.l - m.r);
  const y = (v) => m.t + (1 - (v - y0) / (y1 - y0)) * (H - m.t - m.b);
  const linha = (k) => anos.map((a, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(a[k]).toFixed(1)}`).join("");
  const volta = [...anos].map((a, i) => `L${x(i).toFixed(1)} ${y(a.min).toFixed(1)}`).reverse().join("");
  let grade = "";
  for (let v = y0; v <= y1 + 1; v += passo) grade += `<line class="g-grade" x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}"/><text x="${m.l - 8}" y="${y(v) + 4}" text-anchor="end">${compacto(v)}</text>`;
  const marcas = (W < 520 ? [0, Math.floor((anos.length - 1) / 2), anos.length - 1] : [0, 4, 9, 14, 19, anos.length - 1]).filter((i, j, a) => i < anos.length && a.indexOf(i) === j);
  el.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" tabindex="0" role="img" aria-label="Economia acumulada de ${anos[0].ano} a ${anos.at(-1).ano}: de ${compacto(anos.at(-1).min)} a ${compacto(anos.at(-1).max)}. Use as setas para percorrer os anos.">
    ${grade}${marcas.map((i) => `<text x="${x(i)}" y="${H - 6}" text-anchor="${i === 0 ? "start" : i === anos.length - 1 ? "end" : "middle"}">${anos[i].ano}</text>`).join("")}
    <path class="g-faixa" d="${linha("max")}${volta}Z"/><path class="g-linha" pathLength="1" d="${linha("ref")}"/>
    <g data-cursor visibility="hidden"><line class="g-cursor" y1="${m.t}" y2="${H - m.b}"/><circle class="g-ponto" r="5"/></g></svg><div class="grafico__dica" hidden></div>`;
  const svg = $("svg", el), cursor = $("[data-cursor]", el), dica = $(".grafico__dica", el);
  let atual = anos.length - 1;
  const mostrar = (i) => {
    atual = Math.min(Math.max(i, 0), anos.length - 1);
    const a = anos[atual], px = x(atual);
    cursor.setAttribute("visibility", "visible");
    $("line", cursor).setAttribute("x1", px); $("line", cursor).setAttribute("x2", px);
    $("circle", cursor).setAttribute("cx", px); $("circle", cursor).setAttribute("cy", y(a.ref));
    dica.hidden = false;
    dica.innerHTML = `Até o fim de ${a.ano}<strong>${rs(a.ref)}</strong>faixa: ${compacto(a.min)} a ${compacto(a.max)}`;
    dica.style.left = Math.min(Math.max(px - dica.offsetWidth / 2, 0), W - dica.offsetWidth) + "px";
  };
  const esconder = () => { cursor.setAttribute("visibility", "hidden"); dica.hidden = true; };
  const doPonteiro = (ev) => mostrar(Math.round(((ev.clientX - svg.getBoundingClientRect().left - m.l) / (W - m.l - m.r)) * (anos.length - 1)));
  svg.addEventListener("pointermove", doPonteiro);
  svg.addEventListener("pointerdown", doPonteiro);
  svg.addEventListener("pointerleave", esconder);
  svg.addEventListener("blur", esconder);
  svg.addEventListener("focus", () => mostrar(atual));
  svg.addEventListener("keydown", (ev) => { if (ev.key === "ArrowLeft" || ev.key === "ArrowRight") { ev.preventDefault(); mostrar(atual + (ev.key === "ArrowLeft" ? -1 : 1)); } });
}

const tabela = (anos) => `<div class="tabela" tabindex="0" role="region" aria-label="Projeção ano a ano"><table><thead><tr><th scope="col">Ano</th><th scope="col">Geração (kWh)</th><th scope="col">Economia no ano</th><th scope="col">Acumulada</th></tr></thead><tbody>${anos.map((a) => `<tr><td>${a.ano}</td><td>${n(a.geracaoAnual)}</td><td>${rs(a.economiaAno)}</td><td>${rs(a.acumulado ?? a.ref)}</td></tr>`).join("")}</tbody></table></div>`;

function modelo(s) {
  const maior = Math.max(s.contaSem.ref, s.contaCom.ref);
  const barra = (rotulo, v, classe, texto) => `<div class="comparacao__linha ${classe}"><span>${rotulo}</span><div class="comparacao__trilho"><div class="comparacao__barra" style="--w:calc((100% - 11ch) * ${(v / maior).toFixed(4)})"></div><strong>${texto}</strong></div></div>`;
  const total = s.destino.instantaneo + s.destino.injetado || 1;
  const p = s.premissas;
  const origem = { informada: "informada por você", calculada: "calculada pela sua conta e consumo", premissa: "premissa genérica", tabela: "tabela da distribuidora" }[p.origemTarifa];
  const wa = window.SITE.cfg.whatsapp;
  return `<div class="res">
    <div class="res__principal"><p>Economia mensal estimada em ${s.anoInicio}</p><strong>${dinheiro(s.economiaMensal)}</strong><small>Referência: ${rs(s.economiaMensal.ref)} por mês. É uma estimativa, não uma proposta.</small></div>
    <dl class="res__dados">
      <div><dt>Potência estimada do sistema</dt><dd>${intervalo(s.potencia, (v) => n(v, 1))} kWp</dd></div>
      <div><dt>Geração mensal estimada</dt><dd>${intervalo(s.geracaoMensal)} kWh</dd></div>
      <div><dt>Economia no primeiro ano</dt><dd>${dinheiro(s.economiaAnual)}</dd></div>
      <div><dt>Economia acumulada em ${p.horizonte} anos</dt><dd data-acumulado>${intervalo(s.acumulado, compacto)}</dd></div>
      ${s.investimento ? `<div><dt>Investimento estimado</dt><dd>${dinheiro(s.investimento)}</dd></div>` : ""}
      <div><dt>Consumo ${p.origemConsumo === "estimado" ? "estimado" : "informado"}</dt><dd>${intervalo(s.consumo)} kWh</dd></div>
    </dl>
    <section><h3>Sua conta, hoje e com energia solar</h3><p class="res__sub">Comparação ilustrativa, cenário de referência, valores mensais.</p>
      <div class="comparacao">${barra("Hoje", s.contaSem.ref, "", rs(s.contaSem.ref))}${barra("Com solar", s.contaCom.ref, "comparacao__linha--solar", rs(s.contaCom.ref))}</div></section>
    <section class="destino"><h3>Para onde vai a energia gerada</h3><p class="res__sub">Cenário de referência, por mês.</p>
      <div class="destino__barra" aria-hidden="true"><span style="width:${(s.destino.instantaneo / total) * 100}%"></span><span style="width:${(s.destino.injetado / total) * 100}%"></span></div>
      <ul><li>Usada na hora: ${n(s.destino.instantaneo)} kWh</li><li>Enviada à rede: ${n(s.destino.injetado)} kWh</li></ul></section>
    <section><h3>Economia acumulada em ${p.horizonte} anos</h3><p class="res__sub">Linha: referência. Área: entre os cenários.</p>
      <div class="grafico" data-grafico></div>
      <div class="reajuste"><label for="sim-reajuste">Hipótese de reajuste anual da tarifa</label><output data-reajuste-valor>0%</output><input type="range" id="sim-reajuste" min="0" max="8" step="0.5" value="0" style="--pos:0%"></div>
      <details><summary>Ver a projeção em tabela</summary><div data-tabela></div></details>
      ${s.investimento ? "" : '<p class="res__sub">O investimento não é exibido; portanto a projeção não desconta custo de aquisição nem manutenção.</p>'}</section>
    <section><h3>Premissas usadas</h3><dl class="res__premissas">
      <dt>Irradiação média do estado</dt><dd>${n(p.irradiacao, 2)} kWh/m²/dia</dd><dt>Razão de desempenho</dt><dd>${n(p.desempenho * 100)}%</dd>
      <dt>Tarifa com impostos (${origem})</dt><dd>R$ ${n(p.tarifa, 2)}/kWh</dd>${p.disponibilidadeKwh ? `<dt>Custo de disponibilidade</dt><dd>${p.disponibilidadeKwh} kWh</dd>` : ""}
      <dt>Fio B cobrado em ${s.anoInicio}</dt><dd>${n(p.fioBAno1 * 100)}%</dd><dt>Consumo na hora da geração</dt><dd>${n(p.simultaneidade * 100)}%</dd></dl></section>
    ${s.avisos.length ? `<ul class="res__avisos">${s.avisos.map((a) => `<li>${e(a)}</li>`).join("")}<li>A simulação não substitui a análise técnica e a proposta comercial.</li></ul>` : ""}
    <div class="res__acoes"><button type="button" class="botao botao--sol botao--grande" data-pedir>Quero receber uma análise personalizada</button>
    ${wa ? `<div class="res__whats"><label><input type="checkbox" data-incluir><span>Incluir os dados da simulação na mensagem do WhatsApp</span></label><a class="botao botao--vidro" data-whats rel="noopener" target="_blank">Conversar no WhatsApp</a></div>` : ""}</div>
  </div>`;
}

$$("[data-simulador]").forEach((raiz) => {
  const form = $(".sim__entrada", raiz), saida = $("[data-resultado]", raiz), vazio = $("[data-vazio]", raiz), proposta = $("[data-proposta]", raiz);
  const lead = $("form[data-lead]", proposta);
  let atual = null, anosAtuais = [];
  const empresa = () => { const t = form.elements.tipo.value; $("[data-so-empresa]", form).hidden = !(t === "comercial" || t === "industrial"); };
  form.addEventListener("change", empresa);

  const erros = (lista) => {
    let primeiro;
    ["conta", "uf", "consumo", "tarifa", "ligacao", "grupo"].forEach((k) => {
      const el = form.elements[k], p = $(`#sim-${k}-erro`, form), m = lista[k];
      p.hidden = !m; p.textContent = m || "";
      if (m) { el.setAttribute("aria-invalid", "true"); primeiro ||= el; } else el.removeAttribute("aria-invalid");
    });
    if (primeiro) { primeiro.closest("details")?.setAttribute("open", ""); primeiro.focus(); }
  };
  const ler = () => {
    const f = form.elements, tipo = f.tipo.value;
    const x = { tipo, uf: f.uf.value, cidade: f.cidade.value.trim().slice(0, 80), distribuidora: f.distribuidora.value.trim().slice(0, 80), conta: lerNumero(f.conta.value), consumo: lerNumero(f.consumo.value), tarifa: lerNumero(f.tarifa.value), ligacao: f.ligacao.value || null, grupo: tipo === "comercial" || tipo === "industrial" ? f.grupo.value : null };
    return x;
  };
  const projecao = () => {
    grafico($("[data-grafico]", saida), anosAtuais);
    $("[data-tabela]", saida).innerHTML = tabela(anosAtuais);
  };
  const calcular = (rolar) => {
    const x = ler(), invalidos = {};
    for (const k of ["conta", "consumo", "tarifa"]) if (Number.isNaN(x[k])) invalidos[k] = "Use apenas números.";
    const s = Object.keys(invalidos).length ? { ok: false, erros: invalidos } : simular(x, P);
    erros(s.ok ? {} : s.erros);
    if (!s.ok) return;
    atual = s; anosAtuais = s.anos;
    window.SITE.simulacao = x;
    vazio.hidden = true; saida.hidden = false; saida.innerHTML = modelo(s); proposta.hidden = true;
    projecao();
    $("#sim-reajuste", saida).addEventListener("input", (ev) => {
      const v = Number(ev.target.value);
      ev.target.style.setProperty("--pos", (v / 8) * 100 + "%");
      $("[data-reajuste-valor]", saida).textContent = n(v, v % 1 ? 1 : 0) + "%";
      const novo = simular({ ...x, reajuste: v / 100 }, P);
      anosAtuais = novo.anos; window.SITE.simulacao = { ...x, reajuste: v / 100 };
      $("[data-acumulado]", saida).textContent = intervalo(novo.acumulado, compacto);
      projecao();
    });
    $("[data-pedir]", saida).addEventListener("click", () => {
      proposta.hidden = false;
      lead.elements.tipoProjeto.value = x.tipo;
      proposta.scrollIntoView({ block: "start" });
      lead.elements.nome.focus({ preventScroll: true });
      window.SITE.evento("abrir_proposta_simulador", { tipo_projeto: x.tipo });
    });
    const link = $("[data-whats]", saida);
    if (link) {
      const incluir = $("[data-incluir]", saida);
      const montar = () => (link.href = `https://wa.me/${window.SITE.cfg.whatsapp}?text=${encodeURIComponent("Olá! Fiz uma simulação no site e quero uma análise." + (incluir.checked ? " " + resumoTexto(atual) : ""))}`);
      incluir.addEventListener("change", montar);
      link.addEventListener("click", () => window.SITE.evento("whatsapp_click", { origem: "simulador" }));
      montar();
    }
    window.SITE.evento("simulacao_concluida", { tipo_projeto: x.tipo, uf: x.uf });
    if (rolar) { saida.focus({ preventScroll: true }); if (matchMedia("(max-width: 960px)").matches) saida.scrollIntoView({ block: "start" }); }
  };
  form.addEventListener("submit", (ev) => { ev.preventDefault(); calcular(true); });

  let largura = innerWidth;
  addEventListener("resize", () => { if (atual && innerWidth !== largura) { largura = innerWidth; projecao(); } });

  const q = new URLSearchParams(location.search);
  for (const k of ["tipo", "conta", "uf", "cidade"]) {
    const v = q.get(k); if (!v) continue;
    const el = form.elements[k];
    if (k === "tipo") { const r = $$('input[name="tipo"]', form).find((i) => i.value === v); if (r) r.checked = true; } else el.value = v.slice(0, 80);
  }
  empresa();
  if (form.closest(".area-sim--pagina") && q.get("conta") && q.get("uf")) calcular(false);
});

})();