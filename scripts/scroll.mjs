import { MODULE_ID, MODULE_TITLE, everyone, findMember, getBoard, memberSize, mutate, roundSize } from "./store.mjs";
import { guard } from "./errors.mjs";
import { buildSVG, cardRatio, computeLayout, rasterize, uploadArt } from "./art.mjs";

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[c]);
const isActiveGM = () => !!game.users?.activeGM?.isSelf;

export function scrollTile(scene, board = getBoard()) {
  if ( !scene || board.sceneId !== scene.id || !board.tileId ) return null;
  return scene.tiles.get(board.tileId) ?? null;
}

export function tokenIn(m, scene) {
  if ( !scene ) return null;
  if ( m.sceneId === scene.id && m.tokenId ) {
    const t = scene.tokens.get(m.tokenId);
    if ( t ) return t;
  }
  if ( m.linked && m.actorUuid ) {
    const id = m.actorUuid.split(".").pop();
    return scene.tokens.find(t => t.actorId === id && t.actorLink) ?? null;
  }
  return null;
}

function tokenSomewhere(m) {
  const s = game.scenes.get(m.sceneId ?? "");
  return !!(s && m.tokenId && s.tokens.get(m.tokenId));
}

export function shownMembers(board, scene) {
  const party = board.party.filter(m => !m.hidden);
  const npcs = board.npcs.filter(m => !m.hidden && (tokenIn(m, scene) || !tokenSomewhere(m)));
  return { party, npcs };
}

const snapshot = t => {
  const o = t.toObject();
  delete o._id;
  delete o.x;
  delete o.y;
  delete o._stats;
  return o;
};

function restoreData(m) {
  const o = m.orig;
  if ( !o ) return {};
  const out = { width: o.width, height: o.height, locked: o.locked };
  if ( o.texture ) {
    for ( const k of ["scaleX", "scaleY", "anchorX", "anchorY", "fit"] ) if ( o.texture[k] !== undefined ) out[`texture.${k}`] = o.texture[k];
  }
  return out;
}

const texOf = t => {
  const x = t?.texture ?? {};
  return { scaleX: x.scaleX ?? 1, scaleY: x.scaleY ?? 1, anchorX: x.anchorX ?? 0.5, anchorY: x.anchorY ?? 0.5, fit: x.fit ?? "contain" };
};

function scrollTexture(m) {
  const o = m.orig?.texture ?? {};
  return {
    "texture.scaleX": (o.scaleX ?? 1) < 0 ? -1 : 1, "texture.scaleY": (o.scaleY ?? 1) < 0 ? -1 : 1,
    "texture.anchorX": 0.5, "texture.anchorY": 0.5, "texture.fit": "contain"
  };
}

const arCache = new Map();
const ratioOf = (w, h) => (w > 1 && h > 1 ? w / h : null);

async function aspectOf(src, token) {
  if ( !src ) return null;
  if ( arCache.has(src) ) return arCache.get(src);
  let ar = null;
  try {
    const tex = token?.object?.texture ?? token?.object?.mesh?.texture;
    if ( tex && token?.texture?.src === src ) ar = ratioOf(tex.width ?? tex.orig?.width, tex.height ?? tex.orig?.height);
  } catch {
  }
  if ( !ar ) {
    try {
      const load = foundry.canvas?.loadTexture ?? globalThis.loadTexture;
      if ( typeof load === "function" ) {
        const tex = await load(src);
        ar = ratioOf(tex?.width ?? tex?.baseTexture?.width, tex?.height ?? tex?.baseTexture?.height);
      }
    } catch {
    }
  }
  if ( !ar ) {
    ar = await new Promise(res => {
      const img = new Image();
      const done = v => {
        clearTimeout(timer);
        res(v);
      };
      img.onload = () => done(ratioOf(img.naturalWidth, img.naturalHeight));
      img.onerror = () => done(null);
      const timer = setTimeout(() => done(null), 8000);
      img.src = src;
    });
  }
  if ( ar ) arCache.set(src, ar);
  return ar;
}

let working = Promise.resolve();

function serial(fn) {
  const job = working.then(fn);
  working = job.catch(() => null);
  return job;
}

const waiting = new Map();

export function relayout(scene = canvas?.scene, { force = false } = {}) {
  if ( !isActiveGM() || !scene ) return Promise.resolve();
  const next = waiting.get(scene.id);
  if ( next ) {
    next.force ||= force;
    return next.job;
  }
  const entry = { force };
  waiting.set(scene.id, entry);
  entry.job = serial(() => {
    waiting.delete(scene.id);
    return layoutOnce(scene, entry.force);
  });
  return entry.job;
}

const LAYOUT_FIELDS = ["ar", "arOk", "arSrc", "orig", "tokenId", "sceneId"];

async function layoutOnce(scene, force) {
  const board = getBoard();
  const tile = scrollTile(scene, board);
  if ( !tile ) return;
  const { party, npcs } = shownMembers(board, scene);
  const members = [...party, ...npcs];
  const S = scene.grid.size;
  await Promise.all(members.map(m => readAspect(m, tokenIn(m, scene))));
  const L = computeLayout(board.look, party, npcs, S);
  await drawScroll(scene, tile, board.look, L, members, S, force);

  const create = [];
  const updates = [];
  for ( const s of L.slots ) {
    const m = members.find(x => x.id === s.id);
    const pos = { x: Math.round(tile.x + s.tx), y: Math.round(tile.y + s.ty), width: s.tokW, height: s.tokH, locked: !!board.look.lock };
    const t = tokenIn(m, scene);
    if ( t ) {
      if ( !m.orig ) m.orig = { width: t.width, height: t.height, locked: !!t.locked };
      if ( !m.orig.texture ) m.orig.texture = texOf(t);
      m.tokenId = t.id;
      m.sceneId = scene.id;
      const tex = scrollTexture(m);
      const cur = texOf(t);
      const texDiff = cur.scaleX !== tex["texture.scaleX"] || cur.scaleY !== tex["texture.scaleY"] || cur.anchorX !== 0.5 || cur.anchorY !== 0.5 || cur.fit !== "contain";
      if ( t.x !== pos.x || t.y !== pos.y || t.width !== pos.width || t.height !== pos.height || !!t.locked !== pos.locked || texDiff ) updates.push({ _id: t.id, ...pos, ...tex });
    } else {
      const data = foundry.utils.expandObject(foundry.utils.deepClone(m.tokenData ?? {}));
      if ( !m.orig ) m.orig = { width: data.width ?? 1, height: data.height ?? 1, locked: !!data.locked };
      if ( !m.orig.texture ) m.orig.texture = texOf(data);
      foundry.utils.mergeObject(data, foundry.utils.expandObject(scrollTexture(m)));
      if ( !data.actorId && m.actorUuid?.startsWith("Actor.") ) data.actorId = m.actorUuid.split(".").pop();
      data.name ??= m.name;
      create.push({ member: m, data: { ...data, ...pos } });
    }
  }
  const prevIds = tile.getFlag(MODULE_ID, "ids") ?? [];
  const nowIds = members.map(m => m.id);
  const left = everyone(board).filter(m => prevIds.includes(m.id) && !nowIds.includes(m.id));
  for ( const m of left ) {
    const t = tokenIn(m, scene);
    if ( t && m.orig ) updates.push({ _id: t.id, ...restoreData(m) });
    m.orig = null;
  }
  await mutate(b => {
    for ( const m of members ) {
      const live = findMember(b, m.id);
      if ( live && m.orig && tokenIn(m, scene) ) Object.assign(live, { orig: foundry.utils.deepClone(m.orig), tokenId: m.tokenId, sceneId: m.sceneId });
    }
  });
  if ( updates.length ) await scene.updateEmbeddedDocuments("Token", updates, { animate: true, aliInternal: true });
  if ( create.length ) {
    const made = await scene.createEmbeddedDocuments("Token", create.map(c => c.data), { aliInternal: true });
    made.forEach((t, i) => {
      create[i].member.tokenId = t.id;
      create[i].member.sceneId = scene.id;
    });
  }

  const gone = [];
  await mutate(b => {
    for ( const m of [...members, ...left] ) {
      const live = findMember(b, m.id);
      if ( !live ) gone.push(m);
      else for ( const k of LAYOUT_FIELDS ) if ( m[k] !== undefined ) live[k] = m[k];
    }
  });
  await restoreTokens(scene, gone);
  if ( scene.tiles.has(tile.id) && JSON.stringify(prevIds) !== JSON.stringify(nowIds) ) await tile.update({ [`flags.${MODULE_ID}.ids`]: nowIds }, { aliInternal: true });
}

async function readAspect(m, t) {
  const src = t?.texture?.src ?? m.tokenData?.texture?.src ?? m.img;
  if ( !src || (m.arSrc === src && m.arOk) ) return;
  const ar = await aspectOf(src, t);
  const o = m.orig ?? { width: t?.width ?? m.tokenData?.width ?? 1, height: t?.height ?? m.tokenData?.height ?? 1 };
  m.ar = Math.round((ar || (o.width || 1) / (o.height || 1)) * 1000) / 1000;
  m.arOk = !!ar;
  m.arSrc = src;
}

async function drawScroll(scene, tile, look, L, members, S, force) {
  const size = { width: L.W, height: L.H, [`flags.${MODULE_ID}.W`]: L.W, [`flags.${MODULE_ID}.H`]: L.H };
  const key = JSON.stringify({ v: 5, l: look, S, m: members.map(m => [m.id, m.name, m.disposition, memberSize(m, look), m.ar ?? 1]) });
  if ( force || tile.getFlag(MODULE_ID, "key") !== key ) {
    const file = await rasterize(buildSVG(look, L, members), L.W, L.H, `pergaminho-${scene.id}-${Date.now()}`, 2, look, L);
    const src = await uploadArt(file);
    await tile.update({ "texture.src": src, ...size, [`flags.${MODULE_ID}.key`]: key }, { aliInternal: true });
  } else if ( tile.width !== L.W || tile.height !== L.H ) await tile.update(size, { aliInternal: true });
}

async function restoreTokens(scene, members) {
  if ( !scene ) return;
  const updates = [];
  for ( const m of members ) {
    const t = m.orig ? tokenIn(m, scene) : null;
    if ( t ) updates.push({ _id: t.id, ...restoreData(m) });
  }
  if ( updates.length ) await scene.updateEmbeddedDocuments("Token", updates, { aliInternal: true });
}

function viewCenter(scene) {
  if ( canvas?.scene?.id === scene.id && canvas.stage?.pivot ) return { x: canvas.stage.pivot.x, y: canvas.stage.pivot.y };
  const d = scene.dimensions;
  return { x: d.sceneX + (d.sceneWidth / 2), y: d.sceneY + (d.sceneHeight / 2) };
}

function storeToken(m, t) {
  m.tokenData = foundry.utils.mergeObject(snapshot(t), foundry.utils.expandObject(restoreData(m)));
  m.orig = null;
}

function forgetTokens(ids) {
  return mutate(b => {
    for ( const m of everyone(b) ) {
      if ( !ids.includes(m.id) ) continue;
      m.tokenId = null;
      m.sceneId = null;
    }
  });
}

async function leaveScene(old, opts) {
  const board = getBoard();
  const tile = scrollTile(old, board);
  const goes = m => board.party.includes(m) || (opts.npcs && m.carry);
  const here = everyone(board).filter(m => tokenIn(m, old));
  const going = here.filter(goes);
  const removeIds = opts.remove === false ? [] : going.map(m => tokenIn(m, old).id);
  const keep = opts.remove === false ? here : here.filter(m => !goes(m));
  await mutate(b => {
    b.tileId = null;
    b.sceneId = null;
    for ( const m of here ) {
      const live = findMember(b, m.id);
      if ( !live ) continue;
      if ( goes(m) ) storeToken(live, tokenIn(m, old));
      else live.orig = null;
    }
  });
  await restoreTokens(old, keep);
  if ( removeIds.length ) await old.deleteEmbeddedDocuments("Token", removeIds, { aliInternal: true });
  await forgetTokens(going.map(m => m.id));
  if ( tile ) await tile.delete({ aliInternal: true });
}

export async function bringToScene(scene, opts = {}) {
  if ( !game.user.isGM ) throw new Error("Só o mestre leva o grupo.");
  await serial(async () => {
    const old = game.scenes.get(getBoard().sceneId ?? "");
    if ( old && old.id !== scene.id ) await leaveScene(old, opts);
    const board = getBoard();
    const { party, npcs } = shownMembers(board, scene);
    const L = computeLayout(board.look, party, npcs, scene.grid.size);
    const c = viewCenter(scene);
    let tile = scrollTile(scene, board);
    if ( tile ) await tile.update({ x: Math.round(c.x - (tile.width / 2)), y: Math.round(c.y - (tile.height / 2)) }, { aliInternal: isActiveGM() });
    else {
      [tile] = await scene.createEmbeddedDocuments("Tile", [{
        texture: { src: "icons/svg/book.svg" }, x: Math.round(c.x - (L.W / 2)), y: Math.round(c.y - (L.H / 2)),
        width: L.W, height: L.H, elevation: 0, locked: false, hidden: false,
        flags: { [MODULE_ID]: { scroll: true, W: L.W, H: L.H, ids: [] } }
      }], { aliInternal: true });
      await mutate(b => {
        b.sceneId = scene.id;
        b.tileId = tile.id;
      });
    }
    if ( isActiveGM() ) await layoutOnce(scene, false);
  });
  if ( opts.activate && !scene.active ) await scene.activate();
  ui.notifications.info(`${MODULE_TITLE}: grupo em "${scene.name}".`);
}

export function removeScroll(scene, keepTokens) {
  return serial(async () => {
    const board = getBoard();
    const tile = scrollTile(scene, board);
    const here = everyone(board).filter(m => tokenIn(m, scene));
    await mutate(b => {
      b.tileId = null;
      b.sceneId = null;
      for ( const m of here ) {
        const live = findMember(b, m.id);
        if ( live ) storeToken(live, tokenIn(m, scene));
      }
    });
    if ( keepTokens ) await restoreTokens(scene, here);
    else if ( here.length ) {
      await scene.deleteEmbeddedDocuments("Token", here.map(m => tokenIn(m, scene).id), { aliInternal: true });
      await forgetTokens(here.map(m => m.id));
    }
    if ( tile ) await tile.delete({ aliInternal: true });
  });
}

export function removeMembers(ids) {
  return serial(async () => {
    const board = getBoard();
    const out = everyone(board).filter(m => ids.includes(m.id));
    await mutate(b => {
      b.party = b.party.filter(m => !ids.includes(m.id));
      b.npcs = b.npcs.filter(m => !ids.includes(m.id));
    });
    if ( board.tileId ) await restoreTokens(game.scenes.get(board.sceneId ?? ""), out);
  });
}

export async function toggleMemberHidden(id) {
  let hidden = false;
  const board = await mutate(b => {
    const m = findMember(b, id);
    if ( !m ) return;
    hidden = m.hidden = !m.hidden;
    if ( m.tokenData ) m.tokenData.hidden = hidden;
  });
  const m = findMember(board, id);
  const t = m ? tokenIn(m, game.scenes.get(board.sceneId ?? "")) : null;
  if ( t && t.hidden !== hidden ) await t.update({ hidden }, { aliInternal: true });
}

export async function bringDialog() {
  const scene = canvas?.scene;
  if ( !scene ) return ui.notifications.warn(`${MODULE_TITLE}: abra uma cena primeiro.`);
  const board = getBoard();
  if ( !board.party.length && !board.npcs.length ) return ui.notifications.warn(`${MODULE_TITLE}: o alinhadinho está vazio. Adicione personagens primeiro.`);
  const from = game.scenes.get(board.sceneId ?? "");
  const moving = from && from.id !== scene.id;
  const here = !!scrollTile(scene, board);
  const carry = board.npcs.filter(m => m.carry).length;
  const content = `<div class="ali-dialog">
    <p>${moving ? `Levar o pergaminho e o grupo de <b>${esc(from.name)}</b> para <b>${esc(scene.name)}</b>.` : here ? `Trazer o pergaminho e os tokens dele para o centro da sua tela em <b>${esc(scene.name)}</b>.` : `Colocar o pergaminho com o grupo em <b>${esc(scene.name)}</b>, no centro da sua tela.`}</p>
    ${moving ? `<label class="ali-check"><input type="checkbox" name="remove" checked> Tirar os tokens do grupo da cena anterior</label>` : ""}
    ${moving && board.npcs.length ? `<label class="ali-check"><input type="checkbox" name="npcs" ${carry ? "checked" : ""}> Levar também os NPCs marcados "vai junto" (${carry} de ${board.npcs.length})</label>` : ""}
    ${scene.active ? "" : `<label class="ali-check"><input type="checkbox" name="activate" checked> Ativar esta cena para todos</label>`}
  </div>`;
  const opts = await foundry.applications.api.DialogV2.prompt({
    window: { title: `${MODULE_TITLE}: levar o grupo` },
    content,
    ok: {
      label: moving ? "Levar o grupo" : here ? "Trazer para cá" : "Colocar o pergaminho", icon: "ali-ic ali-ic-scroll",
      callback: (event, button) => {
        const f = button.form.elements;
        return { remove: f.remove?.checked ?? true, npcs: f.npcs?.checked ?? false, activate: f.activate?.checked ?? false };
      }
    },
    rejectClose: false
  });
  if ( opts ) await bringToScene(scene, opts);
}

export async function onUpdateTile(tile, changes, options) {
  if ( !isActiveGM() || options?.aliInternal || !tile.getFlag(MODULE_ID, "scroll") ) return;
  if ( getBoard().tileId !== tile.id ) return;
  if ( "width" in changes || "height" in changes ) {
    const oldW = Number(tile.getFlag(MODULE_ID, "W")) || tile.width;
    const oldH = Number(tile.getFlag(MODULE_ID, "H")) || tile.height;
    const rw = (changes.width ?? oldW) / oldW;
    const rh = (changes.height ?? oldH) / oldH;
    const ratio = Math.abs(rw - 1) >= Math.abs(rh - 1) ? rw : rh;
    if ( Number.isFinite(ratio) && ratio > 0 && Math.abs(ratio - 1) > 0.02 ) {
      await mutate(b => {
        b.look.slot = roundSize((Number(b.look.slot) || 1.25) * ratio);
        for ( const m of everyone(b) ) if ( m.size ) m.size = roundSize(Number(m.size) * ratio);
      });
    }
  }
  if ( ["x", "y", "width", "height"].some(k => k in changes) ) await relayout(tile.parent);
}

export async function onUpdateToken(token, changes, options) {
  if ( !isActiveGM() || options?.aliInternal || !("width" in changes || "height" in changes) ) return;
  const board = getBoard();
  if ( token.parent?.id !== board.sceneId || !board.tileId ) return;
  const m = everyone(board).find(x => x.tokenId === token.id && x.sceneId === token.parent.id && !x.hidden);
  if ( !m ) return;
  const ar = cardRatio(m);
  const size = "width" in changes ? Number(changes.width) / Math.min(1, ar) : Number(changes.height) * Math.max(1, ar);
  if ( !Number.isFinite(size) || size <= 0 ) return;
  await mutate(b => {
    const live = findMember(b, m.id);
    if ( live ) live.size = roundSize(size);
  });
  await relayout(token.parent);
}

export function resizeMember(id, delta) {
  return mutate(b => {
    const m = findMember(b, id);
    if ( !m ) return;
    if ( delta === null ) m.size = null;
    else m.size = roundSize(memberSize(m, b.look) + delta);
  });
}

export function onRenderTokenHUD(hud, html) {
  if ( !game.user.isGM ) return;
  const token = hud.document ?? hud.object?.document;
  const board = getBoard();
  if ( !token || token.parent?.id !== board.sceneId || !board.tileId ) return;
  const m = everyone(board).find(x => x.tokenId === token.id);
  if ( !m ) return;
  const root = html instanceof HTMLElement ? html : html?.[0];
  const col = root?.querySelector(".col.right") ?? root?.querySelector(".col");
  if ( !col || col.querySelector(".ali-hud") ) return;
  for ( const [d, icon, tip] of [[0.25, "ali-ic-zoom-in", "Aumentar esta carta"], [-0.25, "ali-ic-zoom-out", "Diminuir esta carta"]] ) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "control-icon ali-hud";
    b.dataset.tooltip = `${tip} (Alinhadinho)`;
    b.setAttribute("aria-label", tip);
    b.innerHTML = `<i class="ali-ic ${icon}"></i>`;
    b.addEventListener("click", guard(ev => {
      ev.preventDefault();
      ev.stopPropagation();
      return resizeMember(m.id, d);
    }, "tamanho da carta"));
    col.appendChild(b);
  }
}

export async function onDeleteTile(tile, options) {
  if ( !isActiveGM() || options?.aliInternal || !tile.getFlag(MODULE_ID, "scroll") ) return;
  const board = getBoard();
  if ( board.tileId !== tile.id ) return;
  const scene = tile.parent;
  await mutate(b => {
    if ( b.tileId !== tile.id ) return;
    b.tileId = null;
    b.sceneId = null;
  });
  await serial(async () => {
    const members = everyone(getBoard());
    await restoreTokens(scene, members);
    await mutate(b => {
      for ( const m of everyone(b) ) m.orig = null;
    });
  });
}
