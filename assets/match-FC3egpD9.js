// Partida completa no simulador: planejador 2D do autônomo, períodos oficiais
// (AUTO 30 s · transição 8 s · TELEOP 2:00), sons, placar ao vivo e
// pontuação pelo Manual de Competição BIOBUZZ (seção 10.5, Tabela 10-2).
import { t as START_POSES } from "./alliance-BJPSvwxo.js";

// ---------------------------------------------------------------- campo
// Medidas tiradas da própria arena 3D (fitas do CAD oficial), em metros.
// Vermelho em −x, azul em +x; −z é o lado de cima da figura 9-2 do manual.
const F = 1.7929; // face interna da parede
const LIM = F - 0.24; // centro do robô: o robô inteiro fica dentro das paredes
const inF = (v) => +clamp(v, -LIM, LIM).toFixed(3);
const ZONES = {
  loading: {
    RED: { x0: -1.8, x1: -1.501, z0: -1.184, z1: -0.607 },
    BLUE: { x0: 1.501, x1: 1.8, z0: 0.607, z1: 1.184 },
  },
  garden: {
    RED: { x0: -1.8, x1: -1.204, z0: 1.73, z1: 1.8 },
    BLUE: { x0: 1.204, x1: 1.8, z0: -1.8, z1: -1.73 },
  },
  alliance: {
    RED: { x0: -3.191, x1: -1.82, z0: -1.23, z1: 1.23 },
    BLUE: { x0: 1.82, x1: 3.191, z0: -1.23, z1: 1.23 },
  },
};
const CELLS = {
  "red-high": { side: "RED", x0: -0.59, x1: -0.06, z0: 0.04, z1: 0.49 },
  "red-low": { side: "RED", x0: -0.59, x1: -0.06, z0: -0.63, z1: -0.18 },
  "blue-high": { side: "BLUE", x0: 0.06, x1: 0.59, z0: -0.49, z1: -0.04 },
  "blue-low": { side: "BLUE", x0: 0.06, x1: 0.59, z0: 0.18, z1: 0.63 },
};
const FLOWERS = [
  { x: -1.73, z: 0.59 },
  { x: 0.59, z: 1.73 },
  { x: 1.73, z: -0.59 },
  { x: -0.59, z: -1.73 },
];
const T_AUTO = 30, T_TRANS = 8, T_TELE = 120;
const POINTS = { leave: 3, park: 5, tip: 20, cell: 2, garden: 1 };
const STORE = "biobuzz.auto.";
const lower = (a) => (a === "RED" ? "red" : "blue");
const inRect = (r, x, z, pad = 0) => x >= r.x0 - pad && x <= r.x1 + pad && z >= r.z0 - pad && z <= r.z1 + pad;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const deg = (r) => (r * 180) / Math.PI;
const rad = (d) => (d * Math.PI) / 180;
// Ângulo mostrado no planejador: 0° = frente para a direita (azul), 90° = para cima.
const yawToScreen = (yaw) => deg(Math.atan2(-Math.cos(yaw), Math.sin(yaw)));
const screenToYaw = (d) => Math.atan2(Math.cos(rad(d)), -Math.sin(rad(d)));

// ---------------------------------------------------------------- sons
function createSounds() {
  let ctx = null;
  const ac = () => (ctx ??= new (window.AudioContext || window.webkitAudioContext)());
  function tone(freq, start, dur, { type = "sine", gain = 0.18, to = null } = {}) {
    const c = ac(), t0 = c.currentTime + start, o = c.createOscillator(), g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(c.destination);
    o.start(t0);
    o.stop(t0 + dur + 0.05);
  }
  function say(text) {
    try {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = "en-US";
      u.rate = 1;
      speechSynthesis.cancel();
      speechSynthesis.speak(u);
    } catch {}
  }
  // sons reais da partida (gravados do timer oficial); os sintetizados ficam de reserva
  const CLIPS = { start: "1-inicio-auto", autoEnd: "2-fim-auto-buzina", drivers: "3-drivers-3-2-1", tele: "4-inicio-teleop", warn: "5-aviso-20s", end: "6-fim-partida", min: "7-um-minuto" };
  const buf = {};
  let loading = null;
  function load() {
    if (loading) return loading;
    const c = ac();
    loading = Promise.all(Object.entries(CLIPS).map(async ([k, f]) => {
      try { const r = await fetch(new URL(`./snd2/${f}.mp3`, import.meta.url)); buf[k] = await c.decodeAudioData(await r.arrayBuffer()); } catch (e) { console.warn("[match] som", f, e); }
    }));
    return loading;
  }
  function clip(k, fallback) {
    const b = buf[k];
    if (!b) { fallback?.(); return; }
    const c = ac(), src = c.createBufferSource(), g = c.createGain();
    g.gain.value = 0.9; src.buffer = b; src.connect(g).connect(c.destination); src.start();
  }
  return {
    unlock() { try { ac().resume(); load(); } catch {} },
    load,
    clip,
    // início da partida: fanfarra curta subindo
    start() { [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.12, 0.35, { type: "sawtooth", gain: 0.12 })); tone(1047, 0.48, 0.9, { type: "sawtooth", gain: 0.12 }); },
    // fim do autônomo / fim da partida: buzina
    buzzer(long = false) { tone(150, 0, long ? 1.6 : 1.0, { type: "square", gain: 0.16 }); tone(155, 0, long ? 1.6 : 1.0, { type: "square", gain: 0.12 }); },
    beep() { tone(880, 0, 0.18, { type: "square", gain: 0.1 }); },
    // início do teleoperado: "tim tim tim"
    bell() { [0, 0.22, 0.44].forEach((t) => tone(1568, t, 0.5, { gain: 0.2 })); },
    // 1 minuto restante: apito
    whistle() { tone(1900, 0, 0.9, { type: "triangle", gain: 0.14, to: 2300 }); },
    say,
  };
}

// ---------------------------------------------------------------- estilos
const CSS = `
.mt-overlay{position:fixed;inset:0;z-index:60;background:rgba(5,8,12,.86);display:flex;flex-direction:column;color:#eef2f5;font:15px system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
.mt-top{display:flex;gap:10px;align-items:center;flex-wrap:wrap;padding:12px 16px;border-bottom:1px solid rgba(255,255,255,.1)}
.mt-top h2{font-size:18px;margin:0 12px 0 0}
.mt-top select,.mt-btn,.mt-steps input{background:rgba(255,255,255,.07);color:inherit;border:1px solid rgba(255,255,255,.16);border-radius:10px;padding:8px 12px;font:inherit}
.mt-btn{cursor:pointer}
.mt-btn:hover{background:rgba(255,255,255,.14)}
.mt-btn.mt-primary{background:#15803d;border-color:#4ade80;font-weight:650}
.mt-btn.mt-danger{border-color:#f87171}
.mt-body{flex:1;display:flex;min-height:0}
.mt-canvas-wrap{flex:1;display:flex;align-items:center;justify-content:center;padding:12px;min-width:0}
.mt-canvas-wrap canvas{max-width:100%;max-height:100%;border-radius:12px;cursor:crosshair;touch-action:none}
.mt-side{width:340px;display:flex;flex-direction:column;gap:8px;padding:12px;border-left:1px solid rgba(255,255,255,.1);overflow:auto}
.mt-actions{display:grid;grid-template-columns:1fr 1fr;gap:6px}
.mt-steps{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:4px}
.mt-steps li{display:flex;align-items:center;gap:6px;padding:6px 8px;border-radius:8px;background:rgba(255,255,255,.04);cursor:pointer}
.mt-steps li.mt-sel{outline:2px solid #4ade80}
.mt-steps li span{flex:1}
.mt-steps input{width:64px;padding:4px 6px}
.mt-steps button{background:none;border:none;color:#f87171;font-size:18px;cursor:pointer}
.mt-hint{color:rgba(238,242,245,.65);font-size:13px;line-height:1.4}
.mt-time{font-weight:650}
.mt-time.mt-over{color:#f87171}
.mt-score{position:fixed;top:10px;left:50%;transform:translateX(-50%);z-index:55;display:flex;align-items:stretch;border-radius:12px;overflow:hidden;font:700 16px system-ui,sans-serif;color:#fff;box-shadow:0 6px 24px rgba(0,0,0,.45);pointer-events:none}
.mt-score>div{display:flex;flex-direction:column;align-items:center;justify-content:center;padding:6px 18px;min-width:96px}
.mt-red{background:#c62828}.mt-blue{background:#1565c0}
.mt-mid{background:#111418;min-width:150px!important}
.mt-num{font-size:34px;line-height:1}
.mt-team{font-size:12px;opacity:.9;font-weight:600}
.mt-phase{font-size:12px;letter-spacing:2px;opacity:.85}
.mt-clock{font-size:30px;font-variant-numeric:tabular-nums}
.mt-banner{position:fixed;top:38%;left:50%;transform:translate(-50%,-50%);z-index:56;font:800 clamp(26px,4.5vw,54px) system-ui,sans-serif;color:#fff;text-align:center;text-shadow:0 4px 18px rgba(0,0,0,.8);pointer-events:none}
.mt-banner small{display:block;font-size:.45em;font-weight:650;opacity:.85;margin-top:8px}
.mt-results{position:fixed;inset:0;z-index:61;background:rgba(5,8,12,.88);display:flex;align-items:center;justify-content:center;color:#eef2f5;font:15px system-ui,sans-serif}
.mt-card{background:#0f1419;border:1px solid rgba(255,255,255,.12);border-radius:16px;padding:20px 24px;max-width:760px;width:94%;max-height:92vh;overflow:auto}
.mt-card h2{margin:0 0 4px}
.mt-card table{width:100%;border-collapse:collapse;margin:12px 0}
.mt-card th,.mt-card td{padding:6px 8px;border-bottom:1px solid rgba(255,255,255,.08);text-align:right}
.mt-card th:first-child,.mt-card td:first-child{text-align:left}
.mt-card .mt-tot td{font-weight:800;font-size:18px}
.mt-win{font-size:22px;font-weight:800;margin:6px 0}
.mt-foot{display:flex;gap:8px;justify-content:flex-end;margin-top:8px}
`;

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

// ---------------------------------------------------------------- partida
let active = null;

export async function openMatch(ctx, opts = {}) {
  if (active) return active;
  const { viewer, arena } = ctx;
  const ui = opts.ui || (viewer.renderer.xr.isPresenting ? "xr" : "dom");
  if (!document.getElementById("mt-style")) {
    const s = el("style"); s.id = "mt-style"; s.textContent = CSS; document.head.append(s);
  }
  if (arena.mode !== "arena") await ctx.setMode("arena");
  if (!arena.sim || !arena.drive) return;
  active = new Match(ctx, ui);
  active.plan();
  return active;
}

class Match {
  constructor(ctx, ui = "dom") {
    this.ctx = ctx;
    this.kind = ui;
    this.phase = "plan";
    this.arena = ctx.arena;
    this.sound = createSounds();
    this.raf = 0;
    this.offChange = this.arena.onChange((mode) => { if (mode !== "arena") this.abort(); });
    this.lockUI(true);
  }

  // trava os controles do painel que mexeriam na partida
  lockUI(on) {
    for (const s of document.querySelectorAll('.app-modes [data-act="reset"], .app-modes [data-act="start"], .app-modes [data-mode="cad"]')) s.disabled = on;
    const b = document.querySelector('.app-modes [data-act="match"]');
    if (b) b.textContent = on ? "Encerrar partida" : "Jogar partida";
  }

  // ------------------------------------------------ planejador 2D
  plan() {
    const a = this.arena;
    a.resetRobot();
    a.sim.paused = true;
    a.setController(() => ({}));
    this.startId = a.startId;
    this.steps = this.load(this.startId);
    this.sel = this.steps.length - 1;
    this.phase = "plan";
    this.starting = false;
    try { this.sound.load(); } catch {}
    this.result = null;
    this.bannerInfo = null;
    if (this.kind !== "dom") { this.refresh(); return; }

    const ov = el("div", "mt-overlay");
    ov.setAttribute("role", "dialog");
    ov.setAttribute("aria-label", "Planejar autônomo");
    const top = el("div", "mt-top");
    top.append(el("h2", null, "Desenhe o seu autônomo"));
    const sel = el("select");
    sel.setAttribute("aria-label", "Largada");
    for (const id of Object.keys(START_POSES)) sel.append(new Option(`Largada ${id}`, id, false, id === this.startId));
    sel.onchange = () => this.setStart(sel.value);
    const time = el("span", "mt-time");
    const clear = el("button", "mt-btn mt-danger", "Limpar");
    clear.onclick = () => this.clear();
    const cancel = el("button", "mt-btn", "Cancelar");
    cancel.onclick = () => this.abort();
    const go = el("button", "mt-btn mt-primary", "Começar partida ▶");
    go.onclick = () => this.begin();
    top.append(sel, time, clear, cancel, go);

    const body = el("div", "mt-body");
    const wrapC = el("div", "mt-canvas-wrap");
    const cv = el("canvas");
    cv.width = 1300; cv.height = 780;
    wrapC.append(cv);
    const side = el("div", "mt-side");
    side.append(el("p", "mt-hint", "Clique no campo para colocar o próximo ponto do caminho. Arraste um ponto para mover; arraste a bolinha branca na ponta da seta para girar o robô. As ações entram logo depois do passo selecionado."));
    const acts = el("div", "mt-actions");
    const add = (label, step) => { const b = el("button", "mt-btn", label); b.onclick = () => this.insert({ ...step }); acts.append(b); };
    add("Ligar feeder", { type: "feeder", on: true });
    add("Desligar feeder", { type: "feeder", on: false });
    add("Baixar Flower", { type: "arms", down: true });
    add("Subir Flower", { type: "arms", down: false });
    add("Disparar", { type: "shoot" });
    add("Esperar 1 s", { type: "wait", s: 1 });
    side.append(acts, el("p", "mt-hint", "Passos do autônomo (o robô começa com 4 bolas pré-carregadas):"));
    const list = el("ol", "mt-steps");
    side.append(list);
    body.append(wrapC, side);
    ov.append(top, body);
    document.body.append(ov);
    this.ui = { ov, cv, list, time, sel };
    this.bindCanvas(cv);
    this.refresh();
  }

  setStart(id) {
    this.save();
    this.startId = id;
    this.arena.setStart(id);
    this.arena.drive && this.arena.resetRobot();
    const ui = document.querySelector('.app-modes [data-act="start"]');
    if (ui) ui.value = id;
    if (this.ui) this.ui.sel.value = id;
    this.steps = this.load(id);
    this.sel = this.steps.length - 1;
    this.refresh();
  }
  cycleStart(dir) {
    const ids = Object.keys(START_POSES), i = ids.indexOf(this.startId);
    this.setStart(ids[(i + dir + ids.length) % ids.length]);
  }
  // ações usadas pelo painel do VR
  addPoint(x, z) {
    if (Math.abs(x) > F - 0.05 || Math.abs(z) > F - 0.05) return;
    const P = this.poses(), prev = P[this.sel + 1] ?? P[0];
    this.insert({ type: "move", x: inF(x), z: inF(z), h: Math.round(yawToScreen(prev.yaw)) });
  }
  // VR: botão "+ Novo ponto" cria um ponto à frente; o gatilho no mapa edita o ponto selecionado
  moveIdx() { for (let i = Math.min(this.sel, this.steps.length - 1); i >= 0; i--) if (this.steps[i].type === "move") return i; return -1; }
  addNext() {
    const P = this.poses(), prev = P[this.sel + 1] ?? P[0];
    let x = prev.x + Math.sin(prev.yaw) * 0.45, z = prev.z + Math.cos(prev.yaw) * 0.45;
    if (Math.abs(x) > LIM || Math.abs(z) > LIM) { x = prev.x * 0.7; z = prev.z * 0.7; }
    this.insert({ type: "move", x: inF(x), z: inF(z), h: Math.round(yawToScreen(prev.yaw)) });
  }
  grab(x, z) {
    const P = this.poses(), hi = this.moveIdx();
    if (hi >= 0) {
      const p = P[hi + 1];
      if (Math.hypot(x - (p.x + Math.sin(p.yaw) * 0.42), z - (p.z + Math.cos(p.yaw) * 0.42)) < 0.16) { this.sel = hi; this.drag = { kind: "rot", i: hi }; this.refresh(); return; }
    }
    for (let i = this.steps.length - 1; i >= 0; i--) {
      const st = this.steps[i];
      if (st.type === "move" && Math.hypot(x - st.x, z - st.z) < 0.18) { this.sel = i; this.drag = { kind: "move", i }; this.refresh(); return; }
    }
    if (hi < 0) { this.addPoint(x, z); this.drag = { kind: "move", i: this.sel }; return; }
    this.sel = hi; this.drag = { kind: "move", i: hi }; this.dragTo(x, z);
  }
  dragTo(x, z) {
    const d = this.drag, st = d && this.steps[d.i];
    if (!st || st.type !== "move") return;
    if (d.kind === "move") { st.x = inF(x); st.z = inF(z); }
    else { const yaw = Math.atan2(x - st.x, z - st.z); st.h = Math.round(yawToScreen(yaw) / 5) * 5; }
    this.refresh();
  }
  release() { this.drag = null; }
  undo() {
    if (this.sel < 0) return;
    this.steps.splice(this.sel, 1);
    this.sel = Math.min(this.sel - 1 < 0 && this.steps.length ? 0 : this.sel - 1, this.steps.length - 1);
    this.refresh();
  }
  clear() { this.steps = []; this.sel = -1; this.refresh(); }
  rotateSel(d) {
    for (let i = this.sel; i >= 0; i--) if (this.steps[i]?.type === "move") { this.steps[i].h = Math.round(this.steps[i].h + d); this.refresh(); return; }
  }
  load(id) {
    try { const s = JSON.parse(localStorage.getItem(STORE + id)); if (Array.isArray(s)) return s; } catch {}
    return [];
  }
  save() { try { localStorage.setItem(STORE + this.startId, JSON.stringify(this.steps)); } catch {} }

  insert(step) {
    this.steps.splice(this.sel + 1, 0, step);
    this.sel++;
    this.refresh();
  }

  // pose do robô antes do passo i (para desenhar e estimar tempo)
  poses() {
    const p0 = this.arena.drive.pose;
    let x = p0.x, z = p0.z, yaw = p0.yaw;
    const out = [{ x, z, yaw }];
    for (const s of this.steps) {
      if (s.type === "move") { x = s.x; z = s.z; yaw = screenToYaw(s.h); }
      out.push({ x, z, yaw });
    }
    return out;
  }

  estimate() {
    const P = this.poses();
    let t = 0;
    this.steps.forEach((s, i) => {
      const a = P[i], b = P[i + 1];
      if (s.type === "move") t += Math.max(Math.hypot(b.x - a.x, b.z - a.z) / 0.85, Math.abs(deg(wrap(b.yaw - a.yaw))) / 140) + 0.25;
      else if (s.type === "arms") t += 0.7;
      else if (s.type === "shoot") t += 1.6;
      else if (s.type === "wait") t += s.s;
    });
    return t;
  }

  refresh() {
    this.rev = (this.rev | 0) + 1;
    if (!this.ui) { this.save(); return; }
    const { list, time } = this.ui;
    list.replaceChildren();
    const label = (s) => s.type === "move" ? `Ir até (${s.x.toFixed(2)}, ${s.z.toFixed(2)})`
      : s.type === "feeder" ? (s.on ? "Ligar feeder" : "Desligar feeder")
      : s.type === "arms" ? (s.down ? "Baixar braços da Flower" : "Subir braços da Flower")
      : s.type === "shoot" ? "Disparar todas as bolas" : `Esperar ${s.s} s`;
    this.steps.forEach((s, i) => {
      const li = el("li", i === this.sel ? "mt-sel" : "");
      li.append(el("b", null, `${i + 1}.`), el("span", null, label(s)));
      if (s.type === "move" || s.type === "wait") {
        const inp = el("input");
        inp.type = "number";
        inp.step = s.type === "move" ? "15" : "0.5";
        inp.value = s.type === "move" ? Math.round(s.h) : s.s;
        inp.title = s.type === "move" ? "Ângulo do robô (°)" : "Segundos";
        inp.onclick = (e) => e.stopPropagation();
        inp.onchange = () => { const v = Number(inp.value); if (Number.isFinite(v)) { s.type === "move" ? (s.h = v) : (s.s = clamp(v, 0, 30)); this.refresh(); } };
        li.append(inp);
      }
      const del = el("button", null, "×");
      del.title = "Apagar passo";
      del.onclick = (e) => { e.stopPropagation(); this.steps.splice(i, 1); this.sel = Math.min(this.sel, this.steps.length - 1); this.refresh(); };
      li.append(del);
      li.onclick = () => { this.sel = i; this.refresh(); };
      list.append(li);
    });
    if (!this.steps.length) list.append(el("li", "", "Sem passos: o robô fica parado no autônomo."));
    const t = this.estimate();
    time.textContent = `Tempo estimado: ${t.toFixed(1)} s de 30 s`;
    time.classList.toggle("mt-over", t > 30);
    this.save();
    this.draw();
  }

  // ---- desenho do campo visto de cima (vermelho à esquerda, como no manual)
  view(R) {
    R = R || { x: 0, y: 0, w: this.ui.cv.width, h: this.ui.cv.height };
    const W = R.w, H = R.h;
    const X1 = R.xr || 3.3, X0 = -X1, Z0 = -1.98, Z1 = 1.98;
    const s = Math.min(W / (X1 - X0), H / (Z1 - Z0));
    const ox = R.x + (W - s * (X1 - X0)) / 2 - X0 * s, oz = R.y + (H - s * (Z1 - Z0)) / 2 - Z0 * s;
    return { s, toC: (x, z) => [ox + x * s, oz + z * s], toW: (cx, cz) => [(cx - ox) / s, (cz - oz) / s] };
  }

  draw() { const cv = this.ui.cv; this.drawMap(cv.getContext("2d"), { x: 0, y: 0, w: cv.width, h: cv.height }); }
  drawMap(g, R) {
    const { s, toC } = this.view(R);
    g.save(); g.beginPath(); g.rect(R.x, R.y, R.w, R.h); g.clip();
    const rect = (r, fill, stroke, lw = 3) => {
      const [a, b] = toC(r.x0, r.z0), [c, d] = toC(r.x1, r.z1);
      if (fill) { g.fillStyle = fill; g.fillRect(a, b, c - a, d - b); }
      if (stroke) { g.strokeStyle = stroke; g.lineWidth = lw; g.strokeRect(a, b, c - a, d - b); }
    };
    g.clearRect(R.x, R.y, R.w, R.h);
    g.fillStyle = "#0b0f14"; g.fillRect(R.x, R.y, R.w, R.h);
    rect(ZONES.alliance.RED, "rgba(220,38,38,.22)", "#ef4444");
    rect(ZONES.alliance.BLUE, "rgba(37,99,235,.22)", "#3b82f6");
    g.fillStyle = "rgba(255,255,255,.8)"; g.font = "600 20px system-ui"; g.textAlign = "center";
    g.fillText("ALLIANCE AREA", ...toC(-2.5, -1.05)); g.fillText("ALLIANCE AREA", ...toC(2.5, -1.05));
    rect({ x0: -F, x1: F, z0: -F, z1: F }, "#5b6068", "#d7dbe0", 6);
    g.strokeStyle = "rgba(0,0,0,.35)"; g.lineWidth = 1.5;
    for (let i = 1; i < 6; i++) {
      const v = -1.8288 + i * 0.6096;
      g.beginPath(); g.moveTo(...toC(v, -F)); g.lineTo(...toC(v, F)); g.stroke();
      g.beginPath(); g.moveTo(...toC(-F, v)); g.lineTo(...toC(F, v)); g.stroke();
    }
    rect(ZONES.loading.RED, "rgba(239,68,68,.35)", "#ef4444");
    rect(ZONES.loading.BLUE, "rgba(59,130,246,.35)", "#3b82f6");
    rect(ZONES.garden.RED, "#ef4444"); rect(ZONES.garden.BLUE, "#3b82f6");
    for (const [id, c] of Object.entries(CELLS)) rect(c, c.side === "RED" ? "rgba(239,68,68,.25)" : "rgba(59,130,246,.25)", c.side === "RED" ? "#fca5a5" : "#93c5fd", id.endsWith("high") ? 4 : 2);
    g.fillStyle = "#e5e7eb"; g.font = "700 18px system-ui";
    g.fillText("HIVE", ...toC(0, 0.02));
    for (const f of FLOWERS) {
      g.beginPath(); g.arc(...toC(f.x, f.z), 0.07 * s, 0, Math.PI * 2);
      g.fillStyle = "#a855f7"; g.fill();
    }
    // bolas no campo
    for (const b of this.arena.sim.balls) {
      if (b.state !== "FREE" && b.state !== "FLOWER") continue;
      const p = b.body && b.state === "FREE" ? b.body.translation() : b.home;
      g.beginPath(); g.arc(...toC(p.x, p.z), Math.max(4, b.r * s), 0, Math.PI * 2);
      g.fillStyle = b.kind === "yellow" ? "#facc15" : b.kind === "red" ? "#f87171" : "#60a5fa"; g.fill();
    }
    g.fillStyle = "rgba(255,255,255,.55)"; g.font = "600 16px system-ui"; g.textAlign = "center";
    g.fillText("LOADING ZONE", ...toC(-1.42, -1.3)); g.fillText("LOADING ZONE", ...toC(1.42, 1.32));
    g.fillText("GARDEN", ...toC(-1.5, 1.63)); g.fillText("GARDEN", ...toC(1.5, -1.62));

    // caminho
    const P = this.poses();
    g.strokeStyle = "#4ade80"; g.lineWidth = 4; g.setLineDash([]);
    g.beginPath(); g.moveTo(...toC(P[0].x, P[0].z));
    this.steps.forEach((st, i) => { if (st.type === "move") g.lineTo(...toC(P[i + 1].x, P[i + 1].z)); });
    g.stroke();
    // robô na largada e nos pontos
    const fp = this.arena.footprint || { halfX: 0.2, halfZ: 0.22 };
    const robot = (p, alpha, color) => {
      const [cx, cz] = toC(p.x, p.z);
      g.save(); g.translate(cx, cz); g.rotate(-p.yaw);
      g.globalAlpha = alpha; g.fillStyle = color;
      g.fillRect(-fp.halfX * s, -fp.halfZ * s, fp.halfX * 2 * s, fp.halfZ * 2 * s);
      g.strokeStyle = "#fff"; g.lineWidth = 2; g.strokeRect(-fp.halfX * s, -fp.halfZ * s, fp.halfX * 2 * s, fp.halfZ * 2 * s);
      g.beginPath(); g.moveTo(0, 0); g.lineTo(0, fp.halfZ * s * 1.2); g.strokeStyle = "#111"; g.lineWidth = 4; g.stroke();
      g.restore();
    };
    const hsel = this.moveIdx();
    const ally = START_POSES[this.startId]?.alliance === "BLUE" ? "#2563eb" : "#dc2626";
    robot(P[0], 0.9, ally);
    let n = 0;
    this.steps.forEach((st, i) => {
      const p = P[i + 1];
      if (st.type === "move") {
        n++;
        robot(p, i === this.sel ? 0.55 : 0.25, "#4ade80");
        const [cx, cz] = toC(p.x, p.z);
        g.beginPath(); g.arc(cx, cz, 13, 0, Math.PI * 2); g.fillStyle = i === this.sel ? "#4ade80" : "#166534"; g.fill();
        g.fillStyle = "#fff"; g.font = "700 15px system-ui"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(String(i + 1), cx, cz + 1);
        if (i === hsel) {
          const [hx, hz] = toC(p.x + Math.sin(p.yaw) * 0.42, p.z + Math.cos(p.yaw) * 0.42);
          g.beginPath(); g.moveTo(cx, cz); g.lineTo(hx, hz); g.strokeStyle = "#fff"; g.lineWidth = 2; g.stroke();
          g.beginPath(); g.arc(hx, hz, 10, 0, Math.PI * 2); g.fillStyle = "#fff"; g.fill();
        }
      } else {
        const [cx, cz] = toC(p.x, p.z);
        const tag = st.type === "feeder" ? (st.on ? "F+" : "F−") : st.type === "arms" ? (st.down ? "↓" : "↑") : st.type === "shoot" ? "🎯" : "⏱";
        g.fillStyle = i === this.sel ? "#facc15" : "rgba(250,204,21,.8)"; g.font = "700 16px system-ui"; g.textAlign = "left"; g.textBaseline = "middle";
        g.fillText(`${i + 1}·${tag}`, cx + 16, cz - 16 + (i % 3) * 18);
      }
    });
    g.textBaseline = "alphabetic";
    g.restore();
  }

  bindCanvas(cv) {
    let drag = null;
    const pt = (e) => {
      const r = cv.getBoundingClientRect();
      return this.view().toW(((e.clientX - r.left) / r.width) * cv.width, ((e.clientY - r.top) / r.height) * cv.height);
    };
    cv.addEventListener("pointerdown", (e) => {
      const [x, z] = pt(e), P = this.poses(), sc = this.view().s, near = 16 / sc;
      const cur = this.steps[this.sel];
      if (cur?.type === "move") {
        const p = P[this.sel + 1];
        if (Math.hypot(x - (p.x + Math.sin(p.yaw) * 0.42), z - (p.z + Math.cos(p.yaw) * 0.42)) < near) { drag = { kind: "rot", i: this.sel }; cv.setPointerCapture(e.pointerId); return; }
      }
      for (let i = this.steps.length - 1; i >= 0; i--) {
        if (this.steps[i].type === "move" && Math.hypot(x - this.steps[i].x, z - this.steps[i].z) < near) {
          this.sel = i; drag = { kind: "move", i }; cv.setPointerCapture(e.pointerId); this.refresh(); return;
        }
      }
      if (Math.abs(x) > F - 0.05 || Math.abs(z) > F - 0.05) return;
      const prev = P[this.sel + 1] ?? P[0];
      this.insert({ type: "move", x: inF(x), z: inF(z), h: Math.round(yawToScreen(prev.yaw)) });
      drag = { kind: "move", i: this.sel };
      cv.setPointerCapture(e.pointerId);
    });
    cv.addEventListener("pointermove", (e) => {
      if (!drag) return;
      const [x, z] = pt(e), st = this.steps[drag.i];
      if (drag.kind === "move") { st.x = inF(x); st.z = inF(z); }
      else { const yaw = Math.atan2(x - st.x, z - st.z); st.h = Math.round(yawToScreen(yaw) / 5) * 5; }
      this.refresh();
    });
    const up = () => { drag = null; };
    cv.addEventListener("pointerup", up);
    cv.addEventListener("pointercancel", up);
  }

  // ------------------------------------------------ partida
  async begin() {
    if (this.starting || this.phase !== "plan") return;
    this.starting = true;
    this.sound.unlock();
    await Promise.race([this.sound.load(), new Promise((r) => setTimeout(r, 2500))]);
    this.starting = false;
    this.save();
    this.ui?.ov.remove();
    this.ui = null;
    const a = this.arena;
    a.resetRobot();
    this.alliance = START_POSES[a.startId]?.alliance ?? "RED";
    const ids = a.sim.balls.filter((b) => b.group === `preload-${lower(this.alliance)}`).map((b) => b.id);
    a.sim.preload(ids);
    a.sim.paused = false;
    this.ctx.recenter?.();
    this.exec = { i: 0, t: 0, btn: { rb: false, lb: false, rt: false }, from: null };
    this.score = { tips: { RED: { auto: 0, tele: 0 }, BLUE: { auto: 0, tele: 0 } }, leave: false, autoPark: false };
    this.hivePrev = { red: a.sim.state.hive.red, blue: a.sim.state.hive.blue };
    this.phase = "auto";
    this.t0 = performance.now();
    this.marks = new Set();
    a.setController((dt, pose) => this.autoStep(dt, pose));
    this.hud();
    this.sound.clip("start", () => this.sound.start());
    this.banner("AUTÔNOMO", "o robô segue o caminho que você desenhou", 2200);
    // setInterval e não requestAnimationFrame: no Quest o rAF da janela fica parado durante o VR
    clearInterval(this.raf);
    this.raf = setInterval(() => { try { this.tick(); } catch (e) { console.error(e); } }, 33);
    this.tick();
  }

  // tem bola de flower na frente dos braços abaixados e espaço no robô?
  flowerReady(pose) {
    const a = this.arena, m = a.mech;
    if (!m?.armsLowered || a.sim.inventory.space <= 0) return false;
    const s = Math.sin(pose.yaw), c = Math.cos(pose.yaw);
    return a.sim.balls.some((b) => {
      if (b.state !== "FLOWER") return false;
      const dx = b.home.x - pose.x, dz = b.home.z - pose.z, fw = dx * s + dz * c, lat = dx * c - dz * s;
      return Math.abs(lat) <= 0.2 && fw >= 0.17 && fw <= 0.46;
    });
  }
  autoStep(dt, pose) {
    const a = this.arena, ex = this.exec, st = this.steps[ex.i];
    const out = { strafe: 0, forward: 0, turn: 0 };
    const press = (lb) => { a.driveButtons({ ...ex.btn, lb }); };
    if (this.phase !== "auto" || !st) { a.driveButtons({ rb: ex.btn.rb, lb: false, rt: false }); return out; }
    ex.t += dt;
    const next = () => { ex.i++; ex.t = 0; ex.from = null; ex.best = null; ex.stall = 0; ex.eat = 0; };
    if (st.type === "move") {
      const yawT = screenToYaw(st.h), dx = st.x - pose.x, dz = st.z - pose.z, dist = Math.hypot(dx, dz), eYaw = wrap(yawT - pose.yaw);
      // sem progresso (encostou na flower/parede): não fica parado até o tempo limite
      const err = dist + 0.15 * Math.abs(eYaw);
      if (ex.best == null || err < ex.best - 0.004) { ex.best = err; ex.stall = 0; } else ex.stall = (ex.stall || 0) + dt;
      const arrived = (dist < 0.04 && Math.abs(eYaw) < rad(4)) || ex.stall > 0.5 || ex.t > 6;
      if (arrived) {
        // braços abaixados na frente de uma flower: espera comer as bolas antes de seguir
        if (this.flowerReady(pose) && (ex.eat = (ex.eat || 0) + dt) < 2.5) { press(false); return out; }
        next(); press(false); return out;
      }
      const v = dist > 1e-4 ? clamp(dist * 2.6, 0.12, 1) : 0, vx = (dx / (dist || 1)) * v, vz = (dz / (dist || 1)) * v;
      const sy = Math.sin(pose.yaw), cy = Math.cos(pose.yaw);
      out.forward = vx * sy + vz * cy;
      out.strafe = -vx * cy + vz * sy;
      out.turn = clamp(-eYaw * 1.6, -1, 1);
      if (Math.abs(out.turn) < 0.08 && Math.abs(eYaw) > rad(1)) out.turn = 0.08 * Math.sign(out.turn || -eYaw);
    } else if (st.type === "feeder") { ex.btn.rb = st.on; next(); }
    else if (st.type === "arms") {
      const m = a.mech?.state;
      if (!m) { next(); }
      else if (m.armsDown !== st.down && !ex.from) { ex.from = 1; press(true); return out; }
      else if (m.armsDown !== st.down && ex.t > 0.12) next(); // sem espaço para abaixar: segue sem travar
      else if ((m.armsDown === st.down && Math.abs(m.armFrac - (st.down ? 1 : 0)) < 0.02) || ex.t > 1.5) next();
    } else if (st.type === "shoot") {
      ex.btn.rt = a.sim.count > 0 && ex.t < 3.5;
      if (!ex.btn.rt) next();
    } else if (st.type === "wait") { if (ex.t >= st.s) next(); }
    press(false);
    return out;
  }

  elapsed() { return (performance.now() - this.t0) / 1000; }

  tick() {
    const a = this.arena, t = this.elapsed();
    // HIVE TIP: conta quando o Hive termina de virar (seção 10.5.1)
    for (const side of ["red", "blue"]) {
      const now = a.sim.state.hive[side], prev = this.hivePrev[side];
      if (prev === "TIPPING" && (now === "TIPPED" || now === "NORMAL") && this.phase !== "post") {
        this.score.tips[side === "red" ? "RED" : "BLUE"][t < T_AUTO + T_TRANS ? "auto" : "tele"]++;
      }
      this.hivePrev[side] = now;
    }
    if (this.phase === "auto" && t >= T_AUTO) {
      this.phase = "trans";
      this.score.leave = this.leftWall();
      this.score.autoPark = this.parked();
      a.setController(() => ({}));
      a.driveButtons({});
      this.sound.clip("autoEnd", () => this.sound.buzzer());
      this.banner("FIM DO AUTÔNOMO", "", 2500);
    }
    if (this.phase === "trans") {
      const k = t - T_AUTO;
      if (k >= 2.07 && this.mark("drv")) this.sound.clip("drivers", () => { this.noClip = true; });
      if (k >= 2.9 && this.mark("pick")) { this.noClip && this.sound.say("Drivers, pick up your controllers"); this.banner("DRIVERS, PICK UP YOUR CONTROLLERS", "pilotos, peguem os controles", 2600); }
      for (const [i, n] of [[5.0, 3], [6.0, 2], [7.0, 1]]) if (k >= i && this.mark("c" + n)) { if (this.noClip) { this.sound.beep(); this.sound.say(String(["", "one", "two", "three"][n])); } this.banner(String(n), "", 900); }
      if (t >= T_AUTO + T_TRANS) {
        this.phase = "tele";
        a.setController(null);
        this.sound.clip("tele", () => this.sound.bell());
        this.banner("TELEOPERADO", "agora é com você", 1800);
      }
    }
    if (this.phase === "tele") {
      const left = T_AUTO + T_TRANS + T_TELE - t;
      if (left <= 20 && this.mark("w20")) { this.sound.clip("warn", () => this.sound.whistle()); this.banner("20 SEGUNDOS", "reta final da partida", 2000); }
      if (left <= 60 && this.mark("min")) { this.sound.clip("min"); this.banner("1 MINUTO", "Flowers liberadas · Nectar restante pode entrar", 2200); }
      if (left <= 0) {
        this.phase = "post";
        a.setController(() => ({}));
        a.driveButtons({});
        this.sound.clip("end", () => this.sound.buzzer(true));
        this.banner("FIM DA PARTIDA", "esperando tudo parar…", 2200);
        this.score.telePark = this.parked();
        setTimeout(() => this.finish(), 2500);
      }
    }
    this.hud();
  }

  mark(k) { if (this.marks.has(k)) return false; this.marks.add(k); return true; }

  corners(pose = this.arena.drive.pose, grid = 1) {
    const fp = this.arena.footprint, c = Math.cos(pose.yaw), s = Math.sin(pose.yaw), pts = [];
    for (let i = -grid; i <= grid; i++) for (let j = -grid; j <= grid; j++) {
      const lx = (i / grid) * fp.halfX, lz = (j / grid) * fp.halfZ;
      pts.push([pose.x + lx * c + lz * s, pose.z - lx * s + lz * c]);
    }
    return pts;
  }
  // LEAVE: o robô não pode mais estar encostado na parede (seção 10.5.4)
  leftWall() { return this.corners().every(([x, z]) => Math.abs(x) < F - 0.02 && Math.abs(z) < F - 0.02); }
  // PARK: pelo menos parte do robô na LOADING ZONE da aliança
  parked() { const r = ZONES.loading[this.alliance]; return this.corners(undefined, 4).some(([x, z]) => inRect(r, x, z)); }

  // pontos ao vivo / final pela Tabela 10-2
  tally() {
    const a = this.arena, sim = a.sim, res = {};
    for (const side of ["RED", "BLUE"]) {
      const l = lower(side), up = Math.abs(sim.hiveAngle(l)) < 0.2 ? `${l}-high` : `${l}-low`;
      const cc = sim.state.crateCounts[up] || {}, cell = (cc.red || 0) + (cc.blue || 0) + (cc.yellow || 0);
      let garden = 0;
      for (const b of sim.balls) {
        if (b.state !== "FREE" || !b.body) continue;
        const p = b.body.translation();
        if (p.y < 0.2 && inRect(ZONES.garden[side], p.x, p.z, b.r)) garden++;
      }
      const ours = side === this.alliance, sc = this.score;
      const row = {
        leave: ours && sc.leave ? POINTS.leave : 0,
        autoPark: ours && sc.autoPark ? POINTS.park : 0,
        tipsAuto: sc.tips[side].auto * POINTS.tip,
        tipsTele: sc.tips[side].tele * POINTS.tip,
        cell: cell * POINTS.cell, cellN: cell,
        garden: garden * POINTS.garden, gardenN: garden,
        telePark: ours && sc.telePark ? POINTS.park : 0,
      };
      row.auto = row.leave + row.autoPark + row.tipsAuto;
      row.total = row.auto + row.tipsTele + row.cell + row.garden + row.telePark;
      row.tips = sc.tips[side].auto + sc.tips[side].tele;
      res[side] = row;
    }
    return res;
  }

  hud() {
    if (!this.hudEl && this.kind === "dom") {
      const h = el("div", "mt-score");
      h.setAttribute("aria-live", "off");
      h.innerHTML = `<div class="mt-red"><span class="mt-num" data-k="RED">0</span><span class="mt-team" data-t="RED"></span></div><div class="mt-mid"><span class="mt-phase"></span><span class="mt-clock"></span></div><div class="mt-blue"><span class="mt-num" data-k="BLUE">0</span><span class="mt-team" data-t="BLUE"></span></div>`;
      document.body.append(h);
      this.hudEl = h;
      h.querySelector(`[data-t="${this.alliance}"]`).textContent = "31879";
    }
    const t = this.elapsed(), r = this.tally();
    let phase, left;
    if (this.phase === "auto") { phase = "AUTÔNOMO"; left = T_AUTO - t; }
    else if (this.phase === "trans") { phase = "TRANSIÇÃO"; left = T_AUTO + T_TRANS - t; }
    else if (this.phase === "tele") { left = T_AUTO + T_TRANS + T_TELE - t; phase = left <= 60 ? "TELEOP · FINAL" : "TELEOPERADO"; }
    else { phase = "FIM"; left = 0; }
    left = Math.max(0, Math.ceil(left));
    this.board = { label: phase, clock: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`, red: r.RED.total, blue: r.BLUE.total };
    if (!this.hudEl) return;
    this.hudEl.querySelector(".mt-phase").textContent = phase;
    this.hudEl.querySelector(".mt-clock").textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
    for (const s of ["RED", "BLUE"]) this.hudEl.querySelector(`[data-k="${s}"]`).textContent = String(r[s].total);
  }

  banner(text, small, ms) {
    this.bannerInfo = { text, small, until: performance.now() + ms };
    if (this.kind !== "dom") return;
    this.bannerEl?.remove();
    const b = el("div", "mt-banner", text);
    if (small) b.append(el("small", null, small));
    document.body.append(b);
    this.bannerEl = b;
    clearTimeout(this.bannerT);
    this.bannerT = setTimeout(() => b.remove(), ms);
  }

  finish() {
    clearInterval(this.raf);
    const r = this.tally();
    this.hud();
    this.result = r;
    this.phase = "done";
    if (this.kind !== "dom") return;
    const ov = el("div", "mt-results");
    const card = el("div", "mt-card");
    const R = r.RED, B = r.BLUE;
    const win = R.total === B.total ? "EMPATE" : R.total > B.total ? "ALIANÇA VERMELHA VENCEU" : "ALIANÇA AZUL VENCEU";
    card.append(el("h2", null, "Resultado da partida"), el("div", "mt-win", win));
    const rows = [
      ["LEAVE (auto)", (x) => x.leave],
      ["PARK no autônomo", (x) => x.autoPark],
      ["HIVE TIP no autônomo", (x) => x.tipsAuto, (x) => `${x.tipsAuto / POINTS.tip}×`],
      ["HIVE TIP no teleoperado", (x) => x.tipsTele, (x) => `${x.tipsTele / POINTS.tip}×`],
      ["Bolas na CELL virada para cima", (x) => x.cell, (x) => `${x.cellN}`],
      ["Bolas no GARDEN", (x) => x.garden, (x) => `${x.gardenN}`],
      ["PARK no fim (Loading Zone)", (x) => x.telePark],
    ];
    const tb = el("table");
    tb.innerHTML = `<thead><tr><th>Pontuação (Tabela 10-2)</th><th style="color:#fca5a5">Vermelha</th><th style="color:#93c5fd">Azul</th></tr></thead>`;
    const body = el("tbody");
    for (const [name, f, n] of rows) {
      const tr = el("tr");
      tr.append(el("td", null, name), el("td", null, `${f(R)}${n ? ` (${n(R)})` : ""}`), el("td", null, `${f(B)}${n ? ` (${n(B)})` : ""}`));
      body.append(tr);
    }
    const tot = el("tr", "mt-tot");
    tot.append(el("td", null, "TOTAL"), el("td", null, String(R.total)), el("td", null, String(B.total)));
    body.append(tot);
    tb.append(body);
    const me = r[this.alliance], swarm = me.leave + me.autoPark + me.telePark;
    card.append(tb,
      el("p", "mt-hint", `Sua aliança: ${this.alliance === "RED" ? "vermelha" : "azul"}. RP — SWARM (LEAVE + PARK ≥ 16): ${swarm} pts ${swarm >= 16 ? "✓" : "✗"} · POLLINATOR 1 (≥ 4 TIPs): ${me.tips >= 4 ? "✓" : "✗"} · POLLINATOR 2 (≥ 7 TIPs): ${me.tips >= 7 ? "✓" : "✗"}.`),
      el("p", "mt-hint", "Simulação simplificada: a aliança adversária não tem robôs, a NECTAR da Alliance Area e as FLOWERS (dono e bônus de NECTAR) não são simuladas, e não há faltas."));
    const foot = el("div", "mt-foot");
    const again = el("button", "mt-btn mt-primary", "Jogar de novo");
    again.onclick = () => this.again();
    const close = el("button", "mt-btn", "Fechar");
    close.onclick = () => this.end();
    foot.append(close, again);
    card.append(foot);
    ov.append(card);
    document.body.append(ov);
    this.resultsEl = ov;
  }

  again() { this.resultsEl?.remove(); this.resultsEl = null; this.cleanup(false); this.plan(); }
  close() { this.end(); }

  stepLabel(i) {
    const st = this.steps[i];
    if (!st) return "Nenhum passo: toque no mapa para criar um ponto";
    const t = st.type === "move" ? `ir até o ponto · ângulo ${Math.round(st.h)}°` : st.type === "feeder" ? (st.on ? "ligar feeder" : "desligar feeder") : st.type === "arms" ? (st.down ? "abaixar braços (flower)" : "levantar braços") : st.type === "shoot" ? "disparar as bolas" : `esperar ${st.s} s`;
    return `Passo ${i + 1} de ${this.steps.length}: ${t}`;
  }
  selStep(d) { if (this.steps.length) { this.sel = clamp(this.sel + d, 0, this.steps.length - 1); this.refresh(); } }
  // retrato do estado para o painel e o placar do VR
  snapshot() {
    if (this.phase === "plan") {
      return {
        phase: "plan", startId: this.startId, ours: START_POSES[this.startId]?.alliance ?? "RED", sel: this.sel,
        est: Math.round(this.estimate() * 10) / 10,
        n: this.steps.length,
        rev: this.rev | 0, label: this.stepLabel(this.sel),
      };
    }
    const bi = this.bannerInfo && performance.now() < this.bannerInfo.until ? this.bannerInfo : null;
    const out = { phase: this.phase, ours: this.alliance, ...(this.board || { label: "", clock: "0:00", red: 0, blue: 0 }), banner: bi?.text || "", bannerSmall: bi?.small || "", balls: this.arena.sim?.count ?? 0 };
    if (this.phase === "done" && this.result) {
      const R = this.result.RED, B = this.result.BLUE, me = this.result[this.alliance];
      const c = (f, n) => [f(R) + (n ? ` (${n(R)})` : ""), f(B) + (n ? ` (${n(B)})` : "")];
      out.win = R.total === B.total ? "EMPATE" : R.total > B.total ? "ALIANÇA VERMELHA VENCEU" : "ALIANÇA AZUL VENCEU";
      out.rows = [
        ["LEAVE (auto)", ...c((x) => x.leave)],
        ["PARK no autônomo", ...c((x) => x.autoPark)],
        ["HIVE TIP no autônomo", ...c((x) => x.tipsAuto, (x) => `${x.tipsAuto / POINTS.tip}×`)],
        ["HIVE TIP no teleoperado", ...c((x) => x.tipsTele, (x) => `${x.tipsTele / POINTS.tip}×`)],
        ["Bolas na CELL para cima", ...c((x) => x.cell, (x) => x.cellN)],
        ["Bolas no GARDEN", ...c((x) => x.garden, (x) => x.gardenN)],
        ["PARK no fim", ...c((x) => x.telePark)],
        ["TOTAL", String(R.total), String(B.total)],
      ];
      const sw = me.leave + me.autoPark + me.telePark;
      out.rp = `RP: SWARM ${sw >= 16 ? "✓" : "✗"} (${sw} pts) · POLLINATOR 1 ${me.tips >= 4 ? "✓" : "✗"} · POLLINATOR 2 ${me.tips >= 7 ? "✓" : "✗"}`;
    }
    return out;
  }

  cleanup(full) {
    clearInterval(this.raf);
    this.hudEl?.remove(); this.hudEl = null;
    this.bannerEl?.remove();
    try { speechSynthesis.cancel(); } catch {}
    if (full) {
      this.ui?.ov.remove(); this.ui = null;
      this.resultsEl?.remove();
      this.offChange?.();
      this.lockUI(false);
      const a = this.arena;
      a.setController(null);
      if (a.sim) a.sim.paused = a.mode !== "arena";
      a.resetRobot();
    }
  }

  end() { this.cleanup(true); active = null; }
  abort() { this.end(); }
}

export function stopMatch() { active?.abort(); }
export function getMatch() { return active; }
export function matchActive() { return !!active; }
