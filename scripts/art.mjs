import { MODULE_ID, memberSize } from "./store.mjs";
import { BACKGROUNDS } from "./looks.mjs";
import { paintBackground } from "./painter.mjs";

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[c]);

export const cardRatio = m => Math.max(0.3, Math.min(3, Number(m.ar) || 1));

export function computeLayout(look, party, npcs, G) {
  const slot = Math.max(0.5, Math.min(4, Number(look.slot) || 1.25));
  const U = slot * G * 0.8;
  const ends = BACKGROUNDS[look.bg]?.ends === "scroll";
  const endW = ends ? 0.5 * U : 0;
  const padX = 0.32 * U;
  const labelRow = npcs.length && String(look.npcLabel ?? "").trim() ? 0.3 * U : 0;
  const titleRow = look.title ? 0.46 * U : 0;
  const padTop = 0.22 * U + Math.max(titleRow, labelRow);
  const padBottom = 0.22 * U;
  const nameH = look.names ? 0.3 * U : 0;
  const card = m => {
    const size = memberSize(m, look);
    const ar = cardRatio(m);
    const tokW = ar < 1 ? size * ar : size;
    const tokH = ar < 1 ? size : size / ar;
    const tw = tokW * G;
    const th = tokH * G;
    const pad = 0;
    const cw = tw + (2 * pad);
    const fh = th + (2 * pad);
    return { size, tokW: Math.round(tokW * 100) / 100, tokH: Math.round(tokH * 100) / 100, tw, th, pad, cw, fh, ch: fh + nameH };
  };
  const cards = [...party.map(m => ({ m, side: "party", ...card(m) })), ...npcs.map(m => ({ m, side: "npcs", ...card(m) }))];
  const maxCh = cards.reduce((v, c) => Math.max(v, c.ch), 0) || U;
  const gap = 0.14 * U;
  const divW = npcs.length && party.length ? 0.45 * U : 0;
  const rowW = list => list.reduce((v, c, i) => v + c.cw + (i ? gap : 0), 0);
  const pc = cards.filter(c => c.side === "party");
  const nc = cards.filter(c => c.side === "npcs");
  const sheetW = Math.max(2.5 * U, (padX * 2) + rowW(pc) + divW + rowW(nc));
  const sheetH = padTop + maxCh + padBottom;
  const rollExtra = ends ? 0.16 * U : 0;
  const W = Math.round(sheetW + (endW * 2));
  const H = Math.round(sheetH + (rollExtra * 2));
  const base = rollExtra + padTop + maxCh;
  const slots = [];
  let x = endW + padX;
  const place = (c, i) => {
    if ( i ) x += gap;
    const y = base - c.ch;
    slots.push({ id: c.m.id, side: c.side, size: c.size, S: U, x, y, cw: c.cw, ch: c.ch, fh: c.fh, tx: x + c.pad, ty: y + c.pad, tokW: c.tokW, tokH: c.tokH, tp: Math.max(c.tw, c.th) });
    x += c.cw;
  };
  pc.forEach(place);
  const npcStart = x + divW;
  x = npcStart;
  nc.forEach(place);
  return {
    W, H, S: U, G, slot, endW, rollExtra, sheetW, sheetH, padTop, labelRow, titleRow,
    labelY: rollExtra + padTop - (0.1 * U),
    divX: pc.length && nc.length ? npcStart - (divW / 2) : null,
    npcX0: npcStart, npcX1: x, slots
  };
}

function holoSheet(x, y, w, h, S) {
  const c = S * 0.22;
  return `<defs><pattern id="p-scan" width="4" height="4" patternUnits="userSpaceOnUse"><rect width="4" height="1" fill="rgba(62,230,255,.12)"/></pattern></defs>
        <polygon points="${x + c},${y} ${x + w - c},${y} ${x + w},${y + c} ${x + w},${y + h} ${x},${y + h} ${x},${y + c}" fill="rgba(6,22,34,.88)" stroke="#3ee6ff" stroke-width="2"/>
        <polygon points="${x + c},${y} ${x + w - c},${y} ${x + w},${y + c} ${x + w},${y + h} ${x},${y + h} ${x},${y + c}" fill="url(#p-scan)"/>`;
}

const CARD_FILTERS = `<filter id="fr-soft" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="5"/></filter>
  <filter id="fr-glow" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="2.5"/></filter>`;

function cardSVG(s, member, look) {
  const { x, y, cw } = s;
  const fh = s.fh ?? cw;
  const hostile = s.side === "npcs" && (member.disposition ?? -1) <= -1;
  let out = `<rect x="${x + (cw * 0.04)}" y="${y + (fh * 0.05)}" width="${cw * 0.92}" height="${fh * 0.95}" rx="${Math.min(cw, fh) * 0.06}" fill="#000" opacity=".38" filter="url(#fr-soft)"/>`;
  if ( hostile ) out += `<rect x="${x - 2}" y="${y - 2}" width="${cw + 4}" height="${fh + 4}" rx="${Math.min(cw, fh) * 0.06}" fill="none" stroke="#e01e1e" stroke-width="3" opacity=".75" filter="url(#fr-glow)"/>`;
  if ( look.names ) {
    const ny = y + fh + ((s.ch - fh) / 2);
    const nameColor = s.side === "npcs" ? (hostile ? "#7a1010" : member.disposition === 0 ? "#6e5a14" : "#145a32") : "#3c240e";
    const label = esc(member.name.length > 16 ? `${member.name.slice(0, 15)}…` : member.name);
    const fsz = Math.max(9, Math.min(Math.max(cw * 0.14, (s.S ?? 100) * 0.12), (s.S ?? 100) * 0.17));
    const tw = Math.min(cw * 1.15, (label.length * fsz * 0.58) + (fsz * 1.2));
    out += `<rect x="${x + (cw / 2) - (tw / 2)}" y="${ny - (fsz * 0.75)}" width="${tw}" height="${fsz * 1.5}" rx="3" fill="${nameColor}" opacity=".9"/>
      <text x="${x + (cw / 2)}" y="${ny + (fsz * 0.35)}" font-family="Georgia, 'Times New Roman', serif" font-weight="bold" font-size="${fsz}" fill="#fbe9b8" text-anchor="middle">${label}</text>`;
  }
  return out;
}

export function buildSVG(look, L, members) {
  const byId = new Map(members.map(m => [m.id, m]));
  const sheetX = L.endW;
  const sheetY = L.rollExtra;
  const TEXT = { pergaminho: "#4a2e12", queimado: "#3e240c", papiro: "#4a3510", nautico: "#2e3e4e", couro: "#fbe6c2", madeira: "#fbe6c2", pedra: "#f2f0ea", metal: "#ffffff", estandarte: "#ffe6a8", holografico: "#bff6ff", nenhum: "#ffffff" };
  const textColor = TEXT[look.bg] ?? "#4a2e12";
  const parts = [];
  if ( look.bg === "holografico" ) parts.push(holoSheet(sheetX, sheetY, L.sheetW, L.sheetH, L.S));
  if ( look.title ) parts.push(`<text x="${L.W / 2}" y="${sheetY + (L.S * 0.5)}" font-family="Georgia, serif" font-weight="bold" font-size="${L.S * 0.32}" letter-spacing="3" fill="${textColor}" text-anchor="middle">${esc(look.title.toUpperCase())}</text>`);
  if ( L.labelRow && look.npcLabel ) parts.push(`<text x="${(L.npcX0 + L.npcX1) / 2}" y="${L.labelY}" font-family="Georgia, serif" font-weight="bold" font-size="${L.S * 0.17}" letter-spacing="2" fill="${textColor}" opacity=".85" text-anchor="middle">${esc(look.npcLabel.toUpperCase())}</text>`);
  if ( L.divX ) parts.push(`<line x1="${L.divX}" y1="${sheetY + (L.S * 0.3)}" x2="${L.divX}" y2="${sheetY + L.sheetH - (L.S * 0.25)}" stroke="${textColor}" stroke-opacity=".45" stroke-width="3" stroke-linecap="round"/>`);
  for ( const s of L.slots ) parts.push(cardSVG(s, byId.get(s.id) ?? { name: "" }, look));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${L.W}" height="${L.H}" viewBox="0 0 ${L.W} ${L.H}"><defs>${CARD_FILTERS}</defs>${parts.join("")}</svg>`;
}

export async function rasterize(svg, W, H, name, scale = 2, look = null, L = null) {
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    const img = await new Promise((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => rej(new Error("Não foi possível desenhar o pergaminho."));
      i.src = url;
    });
    const cv = document.createElement("canvas");
    cv.width = Math.round(W * scale);
    cv.height = Math.round(H * scale);
    const ctx = cv.getContext("2d");
    if ( look && L ) {
      ctx.save();
      ctx.scale(scale, scale);
      paintBackground(ctx, look.bg, L, 11);
      ctx.restore();
    }
    ctx.drawImage(img, 0, 0, cv.width, cv.height);
    const blob = await new Promise(res => cv.toBlob(res, "image/webp", 0.92));
    if ( !blob ) throw new Error("O navegador não gerou a imagem do pergaminho.");
    return new File([blob], `${name}.${blob.type === "image/webp" ? "webp" : "png"}`, { type: blob.type });
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function uploadArt(file) {
  const FP = foundry.applications.apps.FilePicker.implementation;
  const dir = `worlds/${game.world.id}/${MODULE_ID}`;
  try {
    await FP.createDirectory("data", dir);
  } catch {
  }
  const up = await FP.upload("data", dir, file, {}, { notify: false });
  if ( up === false || up?.status === "error" ) throw new Error("Falha ao enviar a imagem do pergaminho (o mestre precisa de permissão de upload).");
  return up?.path ?? `${dir}/${file.name}`;
}
