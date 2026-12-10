import * as THREE from "./vendor/three.module.js";
import { OrbitControls } from "./vendor/OrbitControls.js";
import { FONTES, MODELOS } from "./models.js";
import { stlTriangles, make3mf, zip } from "./export3d.js";
import { pixPayload } from "./pix.js";
import { vetorizarLogo, vetorizarEmblema, vetorizarCores } from "./logo.js";
import { gerarLitofania, gerarCilindro, gerarLitofaniaForma } from "./litofania.js";

const $ = (id) => document.getElementById(id);
const el = (tag, attrs = {}, ...kids) => { const e = document.createElement(tag); Object.assign(e, attrs); kids.forEach((k) => e.append(k)); return e; };

// ---------- visualização 3D ----------
const view = $("view");
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); view.prepend(renderer.domElement);
const scene = new THREE.Scene(); scene.background = new THREE.Color("#0f0b1a");
const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 5000);
const controls = new OrbitControls(camera, renderer.domElement); controls.enableDamping = true;
scene.add(new THREE.HemisphereLight("#ffffff", "#2a2140", 1.6));
const sun = new THREE.DirectionalLight("#ffffff", 1.8); sun.position.set(1, -1.5, 2.5); scene.add(sun);
const grid = new THREE.GridHelper(400, 40, "#3b2f5e", "#241c3d"); grid.rotation.x = Math.PI / 2; scene.add(grid);
camera.up.set(0, 0, 1);
const grupo = new THREE.Group(); scene.add(grupo);
function resize() { const w = view.clientWidth, h = view.clientHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); }
new ResizeObserver(resize).observe(view); resize();
(function loop() { controls.update(); renderer.render(scene, camera); requestAnimationFrame(loop); })();

function enquadrar() {
  const box = new THREE.Box3().setFromObject(grupo); if (box.isEmpty()) return;
  const c = box.getCenter(new THREE.Vector3()), s = box.getSize(new THREE.Vector3()); const r = Math.max(s.x, s.y, s.z);
  controls.target.copy(c); camera.position.set(c.x + r * 0.15, c.y - r * 1.25, c.z + r * 0.95); camera.near = r / 100; camera.far = r * 20; camera.updateProjectionMatrix();
  grid.position.set(c.x, c.y, 0);
}

// ---------- imagens enviadas (logo / foto) ----------
const imagens = {};   // por modo: { gray, alpha, w, h }
const EXEMPLO = { logo: "exemplos/logo-exemplo.png", foto: "exemplos/foto-exemplo.jpg" };
function carregarImagem(src, modo) {
  return new Promise((ok, erro) => {
    const im = new Image(); im.crossOrigin = "anonymous";
    im.onload = () => {
      // letreiro: mais resolução pras letras pequenas
      const max = modo === "foto" ? 520 : modelo.resImagem || 360; const k = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight));
      const w = Math.max(1, Math.round(im.naturalWidth * k)), h = Math.max(1, Math.round(im.naturalHeight * k));
      const c = el("canvas", { width: w, height: h }); const g = c.getContext("2d"); g.drawImage(im, 0, 0, w, h);
      const d = g.getImageData(0, 0, w, h).data; const gray = new Float32Array(w * h), alpha = new Float32Array(w * h);
      for (let i = 0; i < w * h; i++) { const a = d[i * 4 + 3] / 255; alpha[i] = a; gray[i] = a < 0.5 ? 1 : (0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]) / 255; }
      imagens[modo] = { gray, alpha, w, h, rgb: d, max }; ok(imagens[modo]);
    };
    im.onerror = () => erro(new Error("Não consegui abrir essa imagem."));
    im.src = src;
  });
}
// prévia: logo em preto e branco (como vai ser recortado); foto em cinza
function desenharPrevia() {
  const c = document.getElementById("previa"); const campo = modelo.campos.find((x) => x.tipo === "imagem"); if (!c || !campo) return;
  const img = imagens[campo.modo]; const g = c.getContext("2d"); g.fillStyle = "#1f1836"; g.fillRect(0, 0, c.width, c.height); if (!img) return;
  const k = Math.min(c.width / img.w, c.height / img.h), w = Math.round(img.w * k), h = Math.round(img.h * k);
  const lim = Number(document.querySelector('[data-campo="limiar"]')?.value ?? 0.5), inv = document.querySelector('[data-campo="inverter"]')?.checked;
  const out = g.createImageData(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = Math.min(img.h - 1, Math.floor(y / k)) * img.w + Math.min(img.w - 1, Math.floor(x / k)); let v;
    if (campo.modo === "foto") v = img.gray[i] * 255;
    else { const esc = img.alpha[i] < 0.5 ? 0 : (inv ? img.gray[i] : 1 - img.gray[i]); v = esc >= lim ? 20 : 245; }
    const o = (y * w + x) * 4; out.data[o] = out.data[o + 1] = out.data[o + 2] = v; out.data[o + 3] = 255;
  }
  g.putImageData(out, Math.round((c.width - w) / 2), Math.round((c.height - h) / 2));
}

// ---------- estado ----------
// atalho: ?modelo=torre_temperatura abre direto naquele modelo (ex.: links da Central de Calibração)
let modelo = MODELOS.find((m) => m.id === new URLSearchParams(location.search).get("modelo")) || MODELOS[0];
let resultado = null;          // [{ parte, nome, cor, tri, dy }]
const cores = {};              // cor escolhida por parte
const worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
let pedido = 0;

let statusTimer = 0;
function status(msg, erro = false) { clearTimeout(statusTimer); const s = $("status"); s.textContent = msg; s.className = "status" + (erro ? " erro" : ""); s.style.display = msg ? "" : "none"; }

// exemplo de imagem do modelo (ex.: escudo no porta-lata); troca se o que está carregado é o exemplo de outro modelo.
// Usado no clique e também na abertura direta (?modelo=…), que não passa pelo clique.
async function carregarExemplo() {
  const ci = modelo.campos.find((c) => c.tipo === "imagem");
  if (!ci) return;
  const exemplo = modelo.exemplo?.[ci.modo] || EXEMPLO[ci.modo];
  if (!imagens[ci.modo] || (imagens[ci.modo].exemplo && imagens[ci.modo].exemplo !== exemplo)) {
    try { await carregarImagem(exemplo, ci.modo); if (imagens[ci.modo]) imagens[ci.modo].exemplo = exemplo; } catch { /* segue sem */ }
  }
}

// ---------- lista de modelos e formulário ----------
function montarModelos() {
  $("modelos").replaceChildren(...MODELOS.map((m) => {
    const b = el("button", { type: "button", className: "modelo" }, el("span", { className: "ic", textContent: m.icone }), el("b", { textContent: m.nome }), el("small", { textContent: m.resumo }));
    b.setAttribute("aria-pressed", m === modelo); b.onclick = async () => {
      modelo = m; resultado = null; grupo.clear(); $("barra").replaceChildren(); montarModelos(); montarForm();
      await carregarExemplo(); desenharPrevia(); gerar();
    };
    return b;
  }));
}

function campoUI(c) {
  const id = "f_" + c.id; const wrap = el("div", { className: "campo" });
  if (c.tipo === "imagem") {
    const arq = el("input", { type: "file", accept: "image/png,image/jpeg,image/webp,image/svg+xml", style: "padding:6px" });
    const ex = el("button", { type: "button", className: "btn2", textContent: "Usar exemplo", style: "font-size:12px;padding:6px 12px" });
    arq.onchange = async () => { const f = arq.files?.[0]; if (!f) return; try { await carregarImagem(URL.createObjectURL(f), c.modo); desenharPrevia(); gerar(); } catch (e) { status(e.message, true); } };
    ex.onclick = async () => { const e = modelo.exemplo?.[c.modo] || EXEMPLO[c.modo]; await carregarImagem(e, c.modo); if (imagens[c.modo]) imagens[c.modo].exemplo = e; arq.value = ""; desenharPrevia(); gerar(); };
    wrap.append(el("label", { textContent: c.rotulo }),
      el("div", { className: "linha", style: "align-items:flex-start" }, el("canvas", { id: "previa", width: 96, height: 96, style: "border-radius:10px;border:1px solid var(--line);flex:none" }),
        el("div", { style: "display:flex;flex-direction:column;gap:6px;min-width:0" }, arq, ex)));
    if (c.dica) wrap.append(el("small", { textContent: c.dica }));
    return wrap;
  }
  if (c.tipo === "escolha") {
    const s = el("select", { id }); s.dataset.campo = c.id;
    c.opcoes.forEach(([v, r]) => s.append(el("option", { value: v, textContent: r, selected: v === c.padrao })));
    wrap.append(el("label", { htmlFor: id, textContent: c.rotulo }), s);
    if (c.dica) wrap.append(el("small", { textContent: c.dica }));
    return wrap;
  }
  if (c.tipo === "sim") {
    const i = el("input", { type: "checkbox", id, checked: c.padrao }); i.dataset.campo = c.id; if (c.id === "inverter") i.onchange = desenharPrevia; if (c.id === "previa_luz") i.onchange = () => resultado && desenhar();
    wrap.append(el("label", { className: "chk", htmlFor: id }, i, c.rotulo));
  } else if (c.tipo === "fonte") {
    const s = el("select", { id }); s.dataset.campo = c.id;
    FONTES.forEach((f) => s.append(el("option", { value: f.nome, textContent: `${f.nome} — ${f.tipo}`, selected: f.nome === c.padrao })));
    wrap.append(el("label", { htmlFor: id, textContent: c.rotulo }), s);
  } else if (c.tipo === "numero") {
    const r = el("input", { type: "range", min: c.min, max: Math.min(c.max, c.id === "valor" ? 0 : c.max), step: c.passo, value: c.padrao, "aria-label": c.rotulo });
    const n = el("input", { type: "number", id, min: c.min, max: c.max, step: c.passo, value: c.padrao }); n.dataset.campo = c.id;
    r.oninput = () => { n.value = r.value; if (c.id === "limiar") desenharPrevia(); }; n.oninput = () => { r.value = n.value; if (c.id === "limiar") desenharPrevia(); };
    wrap.append(el("label", { htmlFor: id, textContent: c.rotulo }), c.id === "valor" ? n : el("div", { className: "linha" }, r, n));
  } else {
    const i = el("input", { type: "text", id, value: c.padrao, maxLength: c.max, placeholder: c.opcional ? "(opcional)" : "" }); i.dataset.campo = c.id;
    i.onkeydown = (e) => { if (e.key === "Enter") gerar(); };
    wrap.append(el("label", { htmlFor: id, textContent: c.rotulo }), i);
  }
  if (c.dica) wrap.append(el("small", { textContent: c.dica }));
  return wrap;
}

function montarForm() {
  $("titulo-campos").textContent = `Personalizar · ${modelo.nome}`;
  $("form").replaceChildren(...modelo.campos.map(campoUI));
  $("dicas").replaceChildren(...(modelo.dicas || []).map((d) => el("li", { textContent: d })));
  modelo.partes.forEach((p) => (cores[modelo.id + p.id] ??= p.cor));
}

function lerValores() {
  const v = {};
  for (const c of modelo.campos) {
    if (c.tipo === "imagem") continue;
    const i = document.querySelector(`[data-campo="${c.id}"]`);
    if (c.tipo === "sim") v[c.id] = i.checked;
    else if (c.tipo === "numero") { let n = Number(String(i.value).replace(",", ".")); if (!Number.isFinite(n)) n = c.padrao; v[c.id] = Math.min(c.max, Math.max(c.min, n)); }
    else v[c.id] = String(i.value).trim();
  }
  return v;
}

// partes que existem com essas opções (ex.: pé só na placa de balcão)
const partesAtivas = (p) => modelo.partes.filter((pt) => !modelo.partesSe?.[pt.id] || modelo.partesSe[pt.id](p));
let paramsAtual = {}, aviso = "";
const corAuto = {};   // última cor detectada automaticamente em cada peça (letreiro)
const separadasAgora = () => !!(modelo.separadas || modelo.separaPartes);
// essa parte é impressa separada? (ex.: na placa Pix só o pé; no letreiro, a tampa)
const parteSolta = (pid, i) => i > 0 && (!!modelo.grupos?.[pid] || (modelo.separaPartes ? modelo.separaPartes.includes(pid) : !!modelo.separadas));
// recorte quadrado no centro da foto (litofania em formato)
function fotoQuadrada(img) {
  const lado = Math.min(img.w, img.h), x0 = Math.floor((img.w - lado) / 2), y0 = Math.floor((img.h - lado) / 2), g = new Float32Array(lado * lado);
  for (let y = 0; y < lado; y++) for (let x = 0; x < lado; x++) g[y * lado + x] = img.gray[(y + y0) * img.w + x + x0];
  return { gray: g, lado };
}
// argola do chaveiro de litofania: topo da metade esquerda no coração, topo do meio nos outros; encosta 1,5 mm na moldura
function posArgola(contorno, forma, furo) {
  const cand = forma === "coracao" ? contorno.filter(([x]) => x < 0) : contorno; let topo = cand[0];
  for (const q of cand) if (q[1] > topo[1]) topo = q;
  return [forma === "coracao" ? topo[0] : 0, topo[1] + (furo + 4.4) / 2 - 1.5];
}
const paraSTL = (L) => { const n = L.triangulos, buf = new ArrayBuffer(84 + n * 50), dv = new DataView(buf); dv.setUint32(80, n, true);
  for (let i = 0; i < n; i++) for (let k = 0; k < 9; k++) dv.setFloat32(84 + i * 50 + 12 + k * 4, L.tri[i * 9 + k], true); return buf; };

// quantos pedaços soltos tem uma malha (pra avisar quando o nome não sai inteiro)
function contarPedacos(tri) {
  const id = new Map(), pai = [];
  const ach = (a) => { while (pai[a] !== a) { pai[a] = pai[pai[a]]; a = pai[a]; } return a; };
  const v = (k) => { const ch = `${tri[k].toFixed(3)},${tri[k + 1].toFixed(3)},${tri[k + 2].toFixed(3)}`; if (!id.has(ch)) { id.set(ch, pai.length); pai.push(pai.length); } return id.get(ch); };
  for (let t = 0; t < tri.length; t += 9) {
    const ax = tri[t + 3] - tri[t], ay = tri[t + 4] - tri[t + 1], az = tri[t + 5] - tri[t + 2], bx = tri[t + 6] - tri[t], by = tri[t + 7] - tri[t + 1], bz = tri[t + 8] - tri[t + 2];
    if (Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx) < 1e-6) continue;   // ignora triângulo sem área
    const a = v(t), b = v(t + 3), c = v(t + 6); pai[ach(b)] = ach(a); pai[ach(c)] = ach(a);
  }
  const raizes = new Set(); for (const k of id.values()) raizes.add(ach(k));
  return raizes.size;
}

// Letreiro dividido: cada placa vira um objeto próprio no 3MF ("Caixa A1", "Frente A1" com as cores juntas),
// pra o "Organizar" do fatiador mandar cada placa pra uma mesa. A grade é a mesma conta do modelo (.scad).
function separarPlacas(partes) {
  const P = paramsAtual; if (!P.dividir) return partes;
  const L = Number(P.largura_total), H = (P.lh / P.lw) * L;
  const BW = P.formato === "contorno" ? L + 2 * (2 + 5) : L + 2 * Number(P.margem);
  const BH = P.formato === "contorno" ? H + 2 * (2 + 5) : H + 2 * Number(P.margem);
  const passo = Number(P.mesa) - 2 * 6 - 10, nx = Math.max(1, Math.ceil(BW / passo)), ny = Math.max(1, Math.ceil(BH / passo));
  if (nx * ny === 1) return partes;
  const GAP = 14, cw = BW / nx, ch = BH / ny;
  // divisa entre a coluna i-1 e a i: no meio do vão de 14 mm entre as placas (os encaixes avançam só 6 mm)
  const col = (x) => { for (let i = nx - 1; i > 0; i--) if (x >= -BW / 2 + i * cw + (i - 1) * GAP + GAP / 2) return i; return 0; };
  const lin = (y) => { for (let j = ny - 1; j > 0; j--) if (y >= -BH / 2 + j * ch + (j - 1) * GAP + GAP / 2) return j; return 0; };
  const nomePlaca = (i, j) => `${"ABCDEFGHIJ"[ny - 1 - j]}${i + 1}`;          // linha A = a de cima (igual à gravação)
  const out = [];
  for (const p of partes) {
    const baldes = new Map();
    for (let t = 0; t < p.tri.length; t += 9) {
      const cx = (p.tri[t] + p.tri[t + 3] + p.tri[t + 6]) / 3, cy = (p.tri[t + 1] + p.tri[t + 4] + p.tri[t + 7]) / 3;
      const k = nomePlaca(col(cx), lin(cy)); if (!baldes.has(k)) baldes.set(k, []); baldes.get(k).push(t);
    }
    for (const [k, lista] of [...baldes].sort()) {
      const tri = new Float32Array(lista.length * 9); lista.forEach((t, n) => tri.set(p.tri.subarray(t, t + 9), n * 9));
      const caixa = !p.grupo;
      out.push({ ...p, tri, nome: caixa ? `Caixa ${k}` : `${p.nome} ${k}`, grupo: caixa ? undefined : `Frente ${k}`, solta: true });
    }
  }
  return out;
}

// ---------- gerar ----------
function prepararParametros(v) {
  const f = FONTES.find((x) => x.nome === v.fonte) || FONTES[0];
  const p = { ...v }; if (v.fonte) p.fonte = f.scad;
  if (modelo.id === "placa_pix") {
    if (!v.chave) throw new Error("Digite a chave Pix.");
    const payload = pixPayload({ chave: v.chave, nome: v.recebedor, cidade: v.cidade, valor: v.valor });
    const q = window.qrcode(0, "M"); q.addData(payload); q.make();
    const n = q.getModuleCount();
    p.qr = Array.from({ length: n }, (_, y) => Array.from({ length: n }, (_, x) => (q.isDark(y, x) ? "1" : "0")).join(""));
    p.valor = v.valor > 0 ? "R$ " + Number(v.valor).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "";
    delete p.cidade;
    const lado = p.largura - 16 - (p.formato === "compacta" ? 6 : 0), mod = lado / n;
    aviso = mod < 1.5 ? ` · atenção: QR pequeno (quadradinhos de ${mod.toFixed(1).replace(".", ",")} mm) — aumente a largura` : "";
  }
  if (modelo.id === "porta_lata") {
    // tamanhos: altura do porta-lata, emblema e faixas pensados pra cada lata
    const T = { "473": { altura: 150, emblema_d: 69, faixa_alt: 12, faixas_baixo: 3 }, "350": { altura: 116, emblema_d: 69, faixa_alt: 10, faixas_baixo: 3 },
                "269": { altura: 92, emblema_d: 60, faixa_alt: 9, faixas_baixo: 2 },
                // sleek (Ø58 × ~155 mm): água com gás em lata tipo Mamba Water, Praya, Heineken sleek
                "sleek": { altura: 140, emblema_d: 56, faixa_alt: 11, faixas_baixo: 3 } }[v.tamanho] || {};
    Object.assign(p, T); p.altura = (T.altura || 150) + Number(v.ajuste_altura || 0);
    if (v.tamanho === "sleek" && Math.abs(Number(v.diametro_lata) - 66.2) < 0.05) p.diametro_lata = 58.2;   // valor padrão do campo = lata larga
    for (const k of ["cor_borda", "cor_f1", "cor_f2", "cor_f3"]) p[k] = Number(v[k] || 2);
    delete p.tamanho; delete p.ajuste_altura;
  }
  if (modelo.id === "porta_lata_logo") {
    const T = { sleek: { altura: 138, d: 58.2, logo: 44 }, "350": { altura: 104, d: 66.2, logo: 50 }, "473": { altura: 148, d: 66.2, logo: 50 } }[v.tamanho] || { altura: 104, d: 66.2, logo: 50 };
    p.altura = T.altura + Number(v.ajuste_altura || 0);
    p.diametro_lata = Number(v.diametro_lata) > 0 ? Number(v.diametro_lata) : T.d;
    p.logo_largura = Number(v.logo_largura) > 0 ? Number(v.logo_largura) : T.logo;
    delete p.tamanho; delete p.ajuste_altura;
  }
  if (modelo.id === "caneca_chopp") {
    // capacidade: diâmetro interno, faixas e emblema que cabem em cada tamanho (a altura sai da capacidade)
    const T = { "300": { diametro_interno: 70, faixa_alt: 9, faixas_baixo: 2, emblema_d: 50 }, "400": { diametro_interno: 74, faixa_alt: 10, faixas_baixo: 3, emblema_d: 56 },
                "500": { diametro_interno: 78, faixa_alt: 12, faixas_baixo: 3, emblema_d: 60 }, "600": { diametro_interno: 80, faixa_alt: 12, faixas_baixo: 3, emblema_d: 69 } }[v.capacidade] || {};
    Object.assign(p, T); p.capacidade = Number(v.capacidade || 500);
    for (const k of ["cor_borda", "cor_f1", "cor_f2", "cor_f3"]) p[k] = Number(v[k] || 2);
  }
  if (modelo.logo === "cores") {
    // letreiro: separa o logo do fundo e as cores do logo; cada cor vira uma peça da frente (com a cor detectada)
    const img = imagens.logo; if (!img) throw new Error("Envie o logo.");
    const r = vetorizarCores(window.d3.contours, img.rgb, img.alpha, img.w, img.h, { cores: Number(v.cores || 2), tolerancia: v.tolerancia ?? 0.2, unir: v.unir ?? 4, largura: 60 });
    if (!r || !r.regioes.length) throw new Error("Não achei o logo na imagem: aumente a tolerância ou use um PNG com fundo transparente.");
    ["r1", "r2", "r3"].forEach((k, i) => { p[k] = r.regioes[i]?.poligonos ?? []; });
    // cor detectada vira a cor da peça (no preview e no 3MF), a não ser que a pessoa tenha trocado à mão
    r.regioes.forEach((rg, i) => {
      const chave = modelo.id + `cor${i + 1}`;
      if (cores[chave] === undefined || cores[chave] === corAuto[chave] || cores[chave] === modelo.partes.find((x) => x.id === `cor${i + 1}`)?.cor) { cores[chave] = rg.cor; corAuto[chave] = rg.cor; }
    });
    p.silhueta = r.silhueta; p.lw = 60; p.lh = +r.altura.toFixed(2); p.ncores = r.regioes.length;
    p.mesa = Number(v.mesa || 180);
    delete p.cores; delete p.tolerancia;
  }
  if (modelo.logo === "opcional") {
    const usa = p.centro === "logo" || p.topo === "logo";
    if (usa) {
      const img = imagens.logo; if (!img) throw new Error("Envie o logo (ou escolha estrela).");
      const r = vetorizarLogo(window.d3.contours, img.gray, img.alpha, img.w, img.h, { limiar: v.limiar, inverter: v.inverter, largura: 30 });
      if (!r || !r.poligonos.length) throw new Error("Não achei o desenho no logo: mexa no limiar ou marque “inverter”.");
      p.logo = r.poligonos; p.lw = 30; p.lh = +r.altura.toFixed(2);
    }
    delete p.limiar; delete p.inverter;
  }
  if (modelo.logo && modelo.logo !== "opcional" && modelo.logo !== "cores") {
    const img = imagens.logo; if (!img) throw new Error("Envie um logo ou desenho.");
    // emblema (porta-lata): desenho + silhueta do escudo na mesma escala (o formato vem da própria imagem)
    const r = modelo.emblema
      ? vetorizarEmblema(window.d3.contours, img.gray, img.alpha, img.w, img.h, { limiar: v.limiar, inverter: v.inverter, largura: 60 })
      : vetorizarLogo(window.d3.contours, img.gray, img.alpha, img.w, img.h, { limiar: v.limiar, inverter: v.inverter, largura: v.largura ?? 60 });
    if (modelo.emblema && r) p.silhueta = r.silhueta;
    if (!r || !r.poligonos.length) throw new Error("Não achei o desenho na imagem: mexa no limiar ou marque “inverter”.");
    if (modelo.logo === "silhueta") p.silhueta = r.poligonos.map(([pts, paths]) => { const anel = paths[0].map((i) => pts[i]); return [anel, [anel.map((_, i) => i)]]; });
    else p.logo = r.poligonos;
    p.lw = r.largura; p.lh = +r.altura.toFixed(2);
    delete p.limiar; delete p.inverter; delete p.largura;
  }
  if (modelo.wifi) {
    if (!v.rede) throw new Error("Digite o nome da rede.");
    if (v.seguranca !== "nopass" && !v.senha) throw new Error("Digite a senha (ou escolha “Sem senha”).");
    const esc = (x) => x.replace(/([\\;,:"])/g, "\\$1");
    const payload = v.seguranca === "nopass" ? `WIFI:T:nopass;S:${esc(v.rede)};;` : `WIFI:T:${v.seguranca};S:${esc(v.rede)};P:${esc(v.senha)};;`;
    const q = window.qrcode(0, "M"); q.addData(payload); q.make(); const n = q.getModuleCount();
    p.qr = Array.from({ length: n }, (_, y) => Array.from({ length: n }, (_, x) => (q.isDark(y, x) ? "1" : "0")).join(""));
    if (p.altura < p.largura + 40) p.altura = p.largura + 50;
    if (v.seguranca === "nopass") p.mostrar_senha = false;
    delete p.seguranca;
  }
  const precisaTexto = { letreiro_led: "texto", chaveiro: "texto", porta_copos: "texto", topo_bolo: "texto", tag_pet: "nome", placa_porta: "texto", medalha: "texto", trofeu: "texto", cracha: "nome" }[modelo.id];
  if (precisaTexto && !p[precisaTexto]) throw new Error("Digite um texto.");
  const temFonte = modelo.campos.some((c) => c.tipo === "fonte");
  return { params: p, fontes: [...(temFonte ? [f.arquivo] : []), ...(modelo.fontesExtras || [])].filter((x, i, a) => a.indexOf(x) === i) };
}

function gerar() {
  let prep;
  aviso = "";
  try { prep = prepararParametros(lerValores()); } catch (e) { status(e.message, true); return; }
  paramsAtual = prep.params;
  const id = ++pedido; $("gerar").disabled = true; status("Gerando… (a primeira vez demora um pouco mais)");
  if (modelo.motor === "js") {                       // litofanias: a foto vira peça aqui mesmo
    const img = imagens.foto; if (!img) { $("gerar").disabled = false; status("Envie uma foto.", true); return; }
    setTimeout(() => {
      const pr = prep.params, formato = pr.formato, t = performance.now();
      const chaveiro = modelo.id === "chaveiro_litofania", emForma = chaveiro || ["coracao", "circulo", "quadrado"].includes(formato);
      const comBase = partesAtivas(pr).some((x) => x.id === "base");
      let L;
      if (emForma) { const q = fotoQuadrada(img); L = gerarLitofaniaForma(q.gray, q.lado, { forma: formato, tam: pr.largura, moldura: pr.moldura, tmin: pr.tmin, tmax: pr.tmax, gama: pr.gama, res: chaveiro ? 0.2 : 0.3 }); }
      else if (formato === "cilindro") L = gerarCilindro(img.gray, img.w, img.h, { ...pr, extra: comBase ? 6 : 0 });
      else L = gerarLitofania(img.gray, img.w, img.h, { ...pr, extra: comBase ? 6 : 0 });
      const buf = paraSTL(L);
      const foto = { parte: "litofania", stl: buf, ms: Math.round(performance.now() - t), raio: L.raio, formato: emForma ? "plana" : formato, tmin: pr.tmin };
      if (chaveiro) {                                  // argola: o motor OpenSCAD junta a argola na moldura
        const [px, py] = posArgola(L.contorno, formato, pr.furo);
        litoParcial = { id, foto, substituir: true };
        worker.postMessage({ id, modelo: "litofania_forma", partes: ["litofania"], fontes: [], arquivos: [{ nome: "lito.stl", dados: buf.slice(0) }],
          params: { furo: pr.furo, px: +px.toFixed(3), py: +py.toFixed(3), tmax: pr.tmax } });
        return;
      }
      if (!comBase) { receber({ id, ok: true, partes: [foto] }); return; }
      litoParcial = { id, foto };
      worker.postMessage({ id, modelo: "litofania_base", partes: ["base"], fontes: [],
        params: { formato, tipo: pr.base, largura: +L.largura.toFixed(3), esp: pr.tmax, raio: +L.raio.toFixed(4) } });
    }, 30);
    return;
  }
  worker.postMessage({ id, modelo: modelo.id, params: prep.params, partes: partesAtivas(prep.params).map((p) => p.id), fontes: prep.fontes });
}

let litoParcial = null;   // a foto da litofania esperando a base ficar pronta
worker.onmessage = ({ data }) => {
  if (litoParcial && data.id === litoParcial.id && data.ok) {
    const f = litoParcial.foto;
    data = litoParcial.substituir   // chaveiro: a peça com argola substitui a foto pura (mantendo os dados da prévia)
      ? { ...data, partes: data.partes.map((x) => ({ ...x, raio: f.raio, formato: f.formato, tmin: f.tmin })) }
      : { ...data, partes: [f, ...data.partes] };
    litoParcial = null;
  }
  receber(data);
};
function receber(data) {
  if (data.id !== pedido) return;                       // resposta de um pedido antigo
  if (data.progresso) { status(`Gerando… parte "${data.progresso}" pronta`); return; }
  $("gerar").disabled = false;
  if (!data.ok) { status("Não deu pra gerar: " + data.erro, true); return; }
  // partes impressas separadas (ex.: tampa do letreiro, pé da placa) ficam logo abaixo, com 10 mm de espaço;
  // as outras ficam no lugar (são a mesma peça em outra cor)
  let minYAll = Infinity; const offGrupo = {};
  resultado = data.partes.map((r, i) => {
    const def = modelo.partes.find((p) => p.id === r.parte); const tri = stlTriangles(r.stl);
    let mn = Infinity, mx = -Infinity; for (let k = 1; k < tri.length; k += 3) { mn = Math.min(mn, tri[k]); mx = Math.max(mx, tri[k]); }
    // partes do mesmo grupo (ex.: base + desenho do emblema) ficam juntas, com o mesmo deslocamento
    const grupo = modelo.grupos?.[r.parte] || null, solta = parteSolta(r.parte, i);
    const off = !solta ? 0 : grupo && offGrupo[grupo] !== undefined ? offGrupo[grupo] : minYAll - 10 - mx;
    if (grupo) offGrupo[grupo] = off;
    minYAll = Math.min(minYAll, mn + off);
    return { parte: r.parte, nome: def.nome, tri, dy: off, solta, grupo, stl: r.stl, ms: r.ms, raio: r.raio, formato: r.formato, tmin: r.tmin };
  });
  desenhar(); enquadrar(); montarBarra();
  if (rolarDepois) { rolarDepois = false; view.scrollIntoView({ behavior: "smooth", block: "start" }); }
  if (modelo.id === "letreiro_logo") {
    // mesma conta do modelo: quantas placas cabem na mesa
    const P = paramsAtual, L = Number(P.largura_total), H = (P.lh / P.lw) * L, folga = P.formato === "contorno" ? 2 * (2 + 5) : 2 * Number(P.margem);
    const passo = Number(P.mesa) - 22, nx = Math.max(1, Math.ceil((L + folga) / passo)), ny = Math.max(1, Math.ceil((H + folga) / passo));
    aviso += P.dividir ? (nx * ny > 1 ? ` · dividido em ${nx * ny} placas (${nx} × ${ny})` : " · cabe inteiro na mesa")
                       : (Math.max(L, H) + folga > Number(P.mesa) ? ` · atenção: não cabe na mesa de ${P.mesa} mm — ligue "Dividir em placas"` : "");
  }
  if (modelo.id === "porta_lata_logo") {
    // alturas da troca de filamento na placa (uma cor por camada) e no pé do copo
    const P = paramsAtual, n = Number(P.ncores || 1), f = (x) => x.toFixed(1).replace(".", ",");
    const trocas = Array.from({ length: n }, (_, i) => `cor ${i + 1} em ${f(1 + 0.6 * i)} mm`).join(", ");
    if (P.modo === "placa") aviso += ` · placa: troque o filamento — ${trocas}` + (Number(P.friso) > 0 ? ` · copo: pé até ${P.friso} mm (friso)` : "");
    else aviso += ` · AMS: copo, pé e ${n} cor${n > 1 ? "es" : ""} do logo num objeto só`;
  }
  if (modelo.checarPedacos && !(Number(paramsAtual.borda) > 0)) {
    const r = resultado.find((x) => x.parte === "letras");
    const n = r ? contarPedacos(r.tri) : 1;
    if (n > 1) aviso += ` · atenção: o nome saiu em ${n} pedaços — use contorno, aumente o aperto ou ligue a barra`;
  }
  status(`Pronto em ${(data.partes.reduce((s, p) => s + p.ms, 0) / 1000).toFixed(1).replace(".", ",")} s · arraste pra girar${aviso}`, aviso.includes("atenção"));
  if (!aviso) statusTimer = setTimeout(() => status(""), 3500);      // aviso (ex.: QR pequeno) fica na tela
}
worker.onerror = (e) => { $("gerar").disabled = false; status("Erro no motor 3D: " + (e.message || "seu navegador pode não ser compatível"), true); };

function desenhar() {
  grupo.clear();
  for (const r of resultado) {
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(r.tri, 3)); g.computeVertexNormals();
    let mat = new THREE.MeshStandardMaterial({ color: cores[modelo.id + r.parte], roughness: 0.55, metalness: 0.05 });
    if (r.parte === "litofania" && document.querySelector('[data-campo="previa_luz"]')?.checked) {
      const pos = r.tri, col = new Float32Array(pos.length);
      for (let i = 0; i < pos.length; i += 3) {
        const x = pos[i], y = pos[i + 1], z = pos[i + 2];
        const esp = r.formato === "curva" ? Math.hypot(x, y - r.raio) - r.raio : r.formato === "cilindro" ? Math.hypot(x, y) - r.raio : z;
        const luz = Math.max(0.05, Math.min(1, Math.exp(-1.3 * (esp - (r.tmin || 0.8)))));
        col[i] = luz; col[i + 1] = luz * 0.9; col[i + 2] = luz * 0.68;      // tom quente de luminária
      }
      g.setAttribute("color", new THREE.BufferAttribute(col, 3)); mat = new THREE.MeshBasicMaterial({ vertexColors: true });
    }
    const m = new THREE.Mesh(g, mat);
    m.position.y = r.dy; m.userData.parte = r.parte; grupo.add(m);
  }
}

// ---------- barra de cores e downloads ----------
const baixar = (blob, nome) => { const a = el("a", { href: URL.createObjectURL(blob), download: nome }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };
const nomeArquivo = () => { const v = lerValores(); return `${modelo.id}-${(v.texto || v.nome || v.rede || v.marca || v.titulo || "modelo").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase() || "modelo"}`; };

function montarBarra() {
  const itens = resultado.map((r) => {
    const cor = el("input", { type: "color", value: cores[modelo.id + r.parte], title: "Cor de " + r.nome });
    cor.oninput = () => { cores[modelo.id + r.parte] = cor.value; grupo.children.find((m) => m.userData.parte === r.parte)?.material.color.set(cor.value); };
    const stl = el("button", { type: "button", textContent: "STL", title: "Baixar só esta parte em STL" });
    stl.onclick = () => baixar(new Blob([r.stl], { type: "model/stl" }), `${nomeArquivo()}-${r.parte}.stl`);
    return el("span", { className: "parte" }, cor, r.nome, stl);
  });
  const b3 = el("button", { type: "button", className: "btn", textContent: "Baixar 3MF (multicor)", style: "width:auto;padding:10px 18px" });
  b3.onclick = () => {
    const partes = resultado.map((r, i) => ({ nome: r.nome, cor: cores[modelo.id + r.parte], tri: r.tri, dy: r.dy, grupo: r.grupo, solta: r.solta || (i === 0 && !!modelo.separadas && !modelo.separaPartes) }));
    baixar(make3mf(modelo.id === "letreiro_logo" ? separarPlacas(partes) : partes), `${nomeArquivo()}.3mf`);
  };
  // letreiro dividido: um 3MF por placa (cada um com a placa no centro da mesa)
  const extras = [];
  if (modelo.id === "letreiro_logo" && paramsAtual.dividir) {
    const bz = el("button", { type: "button", className: "btn2", textContent: "Baixar placas (.zip)", style: "width:auto;padding:10px 18px" });
    bz.onclick = async () => {
      const partes = separarPlacas(resultado.map((r) => ({ nome: r.nome, cor: cores[modelo.id + r.parte], tri: r.tri, dy: r.dy, grupo: r.grupo, solta: true })));
      const arquivos = new Map();                               // "Caixa A1" | "Frente A1" -> partes
      for (const p of partes) { const k = p.grupo || p.nome; if (!arquivos.has(k)) arquivos.set(k, []); arquivos.get(k).push(p); }
      const lista = [];
      for (const [k, ps] of [...arquivos].sort()) {
        // centraliza a placa na origem (o fatiador põe no meio da mesa)
        let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
        for (const p of ps) for (let i = 0; i < p.tri.length; i += 3) { const x = p.tri[i], y = p.tri[i + 1] + (p.dy || 0); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
        const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
        const centradas = ps.map((p) => { const t = new Float32Array(p.tri); for (let i = 0; i < t.length; i += 3) { t[i] -= cx; t[i + 1] += (p.dy || 0) - cy; } return { ...p, tri: t, dy: 0, solta: true, grupo: ps.length > 1 ? k : undefined }; });   // frente: 1 objeto com as cores, com o nome da placa
        lista.push({ name: `${k}.3mf`, data: new Uint8Array(await make3mf(centradas).arrayBuffer()) });
      }
      baixar(zip(lista), `${nomeArquivo()}-placas.zip`);
    };
    extras.push(bz);
  }
  $("barra").replaceChildren(...itens, el("span", { className: "esp" }), ...extras, b3);
}

let rolarDepois = false;   // no celular, depois de clicar em Gerar, mostra o modelo
$("gerar").onclick = () => { rolarDepois = innerWidth < 860; gerar(); };
montarModelos(); montarForm();
carregarExemplo().then(() => { desenharPrevia(); gerar(); });
