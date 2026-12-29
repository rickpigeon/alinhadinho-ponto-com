import { MODULE_ID, MODULE_TITLE, everyone, getBoard, isPlayerActor, memberFromActor, memberFromToken, memberSize, mutate } from "./store.mjs";
import { BACKGROUNDS } from "./looks.mjs";
import { bringDialog, relayout, removeMembers, removeScroll, resizeMember, scrollTile, toggleMemberHidden } from "./scroll.mjs";
import { guard, guardActions } from "./errors.mjs";

const { ApplicationV2 } = foundry.applications.api;
const APP_ID = `${MODULE_ID}-manager`;
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[c]);
const dec = n => Number(n).toFixed(2).replace(/0$/, "").replace(".", ",");
const btn = (action, icon, label, cls = "") => `<button type="button" data-action="${action}" class="${cls}" data-tooltip="${label}" aria-label="${label}"><i class="${icon}"></i></button>`;
const opt = (v, l, sel) => `<option value="${v}"${sel ? " selected" : ""}>${esc(l)}</option>`;

export class ManagerApp extends ApplicationV2 {
  static DEFAULT_OPTIONS = {
    id: APP_ID,
    classes: ["alinhadinho-ponto-com", "ali-manager"],
    window: { title: "Alinhadinho.com", icon: "ali-ic ali-ic-scroll", resizable: true },
    position: { width: 600, height: 740 },
    actions: guardActions({
      bring: ManagerApp.#onBring, redraw: ManagerApp.#onRedraw, putAway: ManagerApp.#onPutAway, dissolve: ManagerApp.#onDissolve,
      addSelected: ManagerApp.#onAddSelected, addPlayers: ManagerApp.#onAddPlayers,
      remove: ManagerApp.#onRemove, up: ManagerApp.#onUp, down: ManagerApp.#onDown, hideMember: ManagerApp.#onHideMember,
      carry: ManagerApp.#onCarry, sizeUp: ManagerApp.#onSizeUp, sizeDown: ManagerApp.#onSizeDown, sizeReset: ManagerApp.#onSizeReset, swap: ManagerApp.#onSwap, clearNpcs: ManagerApp.#onClearNpcs
    })
  };

  static open() {
    if ( !game.user.isGM ) return ui.notifications.warn(`${MODULE_TITLE}: só o mestre organiza o alinhadinho.`);
    const existing = foundry.applications.instances.get(APP_ID);
    if ( existing ) {
      existing.render({ force: true });
      existing.bringToFront?.();
      return existing;
    }
    const app = new ManagerApp();
    app.render({ force: true });
    return app;
  }

  static refresh() {
    const app = foundry.applications.instances.get(APP_ID);
    if ( !app?.rendered ) return;
    if ( app.#pressed ) app.#stale = true;
    else app.render();
  }

  #pressed = false;
  #swapping = false;
  #stale = false;
  #release = null;

  async _onFirstRender(context, options) {
    await super._onFirstRender(context, options);
    this.element.addEventListener("pointerdown", () => {
      this.#pressed = true;
    });
    this.#release = () => {
      if ( !this.#pressed ) return;
      setTimeout(() => {
        this.#pressed = false;
        if ( this.#stale && this.rendered ) this.render();
        this.#stale = false;
      }, 0);
    };
    for ( const type of ["pointerup", "pointercancel", "dragend"] ) window.addEventListener(type, this.#release);
  }

  async _onClose(options) {
    await super._onClose(options);
    for ( const type of ["pointerup", "pointercancel", "dragend"] ) window.removeEventListener(type, this.#release);
  }

  #row(m, side, i, list, look) {
    const npc = side === "npcs";
    const scene = game.scenes.get(m.sceneId ?? "");
    const where = scene?.tokens.get(m.tokenId ?? "") ? scene.name : "Guardado, sem token no mapa";
    const disp = { "1": "Aliado", "0": "Neutro" }[m.disposition] ?? "Hostil";
    const move = (action, icon, label, off) => btn(action, icon, label).replace("<button ", off ? "<button disabled " : "<button ");
    return `<li class="ali-row${m.hidden ? " ali-ghost" : ""}" data-mid="${m.id}">
      <img src="${esc(m.img || m.portrait || "icons/svg/mystery-man.svg")}" alt="">
      <span class="ali-rname"><b>${npc ? `<span class="ali-disp ali-d${m.disposition}" role="img" aria-label="${disp}" data-tooltip="${disp}"></span>` : ""}${esc(m.name)}</b><small>${esc(where)}</small></span>
      <span class="ali-size" role="group" aria-label="Tamanho da carta, em espaços" data-tooltip="${m.size ? "Tamanho próprio, em espaços" : "Segue o tamanho do pergaminho"}">
        ${btn("sizeDown", "ali-ic ali-ic-minus", "Diminuir a carta")}<span class="ali-num${m.size ? " ali-own" : ""}">${dec(memberSize(m, look))}</span>${btn("sizeUp", "ali-ic ali-ic-plus", "Aumentar a carta")}${m.size ? btn("sizeReset", "ali-ic ali-ic-rotate-ccw", "Voltar ao tamanho do pergaminho") : '<span class="ali-gap"></span>'}
      </span>
      <span class="ali-tools">
        ${npc ? btn("carry", m.carry ? "ali-ic ali-ic-luggage" : "ali-ic ali-ic-anchor", m.carry ? "Vai junto com o grupo" : "Fica na cena", m.carry ? "active" : "") : ""}
        ${move("up", "ali-ic ali-ic-arrow-up", "Mover para a esquerda no pergaminho", i === 0)}
        ${move("down", "ali-ic ali-ic-arrow-down", "Mover para a direita no pergaminho", i === list.length - 1)}
        ${btn("swap", "ali-ic ali-ic-arrow-left-right", npc ? "Passar para o grupo" : "Passar para NPCs")}
        ${btn("hideMember", m.hidden ? "ali-ic ali-ic-eye-off" : "ali-ic ali-ic-eye", m.hidden ? "Escondido: clique para mostrar" : "Visível: clique para esconder")}
        ${btn("remove", "ali-ic ali-ic-x", "Tirar do alinhadinho (o token fica no mapa)", "ali-danger")}
      </span>
    </li>`;
  }

  async _renderHTML() {
    const b = getBoard();
    const l = b.look;
    const scene = game.scenes.get(b.sceneId ?? "");
    const tile = scrollTile(scene, b);
    const here = canvas?.scene;
    const status = tile ? `Pergaminho em <b>${esc(scene.name)}</b>` : "O pergaminho não está em nenhuma cena";
    return `<div class="ali-body">
      <section class="ali-box">
        <p>${status}${here && scene && scene.id !== here.id ? `. Você está vendo <b>${esc(here.name)}</b>` : ""}.</p>
        <div class="ali-btns">
          <button type="button" class="ali-primary" data-action="bring"><i class="ali-ic ali-ic-scroll"></i> ${tile && scene?.id !== here?.id ? "Levar o grupo para esta cena" : tile ? "Trazer o pergaminho para o centro da tela" : "Colocar o pergaminho nesta cena"}</button>
          ${tile ? `<button type="button" data-action="redraw" data-tooltip="Redesenha o pergaminho e reencaixa os tokens"><i class="ali-ic ali-ic-sync"></i> Redesenhar</button>
          <button type="button" data-action="dissolve" data-tooltip="Tira o pergaminho e deixa os tokens no mapa, com o tamanho de antes"><i class="ali-ic ali-ic-sparkles"></i> Soltar tokens</button>
          <button type="button" data-action="putAway" data-tooltip="Tira o pergaminho e os tokens do mapa. Eles voltam ao colocar o pergaminho de novo"><i class="ali-ic ali-ic-archive"></i> Guardar grupo</button>` : ""}
        </div>
        <p class="ali-hint">Na camada de Tiles, arraste o pergaminho para levar todos juntos. A alça do canto aumenta e diminui os tokens.</p>
      </section>
      <section class="ali-box ali-drop" data-drop="party">
        <h3><i class="ali-ic ali-ic-users"></i> Grupo (${b.party.length})</h3>
        <ul class="ali-list">${b.party.map((m, i, list) => this.#row(m, "party", i, list, l)).join("") || `<li class="ali-empty">Arraste atores ou tokens para cá.</li>`}</ul>
        <div class="ali-btns">
          <button type="button" data-action="addSelected" data-side="auto" data-tooltip="Jogadores vão para o grupo, o resto para NPCs"><i class="ali-ic ali-ic-plus"></i> Tokens selecionados</button>
          <button type="button" data-action="addPlayers"><i class="ali-ic ali-ic-user-plus"></i> Personagens dos jogadores</button>
        </div>
      </section>
      <section class="ali-box ali-drop" data-drop="npcs">
        <h3><i class="ali-ic ali-ic-skull"></i> NPCs e inimigos (${b.npcs.length})</h3>
        <ul class="ali-list">${b.npcs.map((m, i, list) => this.#row(m, "npcs", i, list, l)).join("") || `<li class="ali-empty">Arraste NPCs ou inimigos para cá. O botão da mala marca quem acompanha o grupo.</li>`}</ul>
        <div class="ali-btns">
          <button type="button" data-action="addSelected" data-side="npcs"><i class="ali-ic ali-ic-plus"></i> Selecionados como NPC</button>
          <button type="button" data-action="clearNpcs" ${b.npcs.length ? "" : "disabled"}><i class="ali-ic ali-ic-broom-sparkles"></i> Limpar NPCs</button>
        </div>
      </section>
      <section class="ali-box">
        <h3><i class="ali-ic ali-ic-palette"></i> Aparência</h3>
        <div class="ali-grid">
          <label>Fundo<select data-look="bg">${Object.entries(BACKGROUNDS).map(([k, v]) => opt(k, v.label, k === l.bg)).join("")}</select></label>
          <label data-tooltip="Tamanho padrão, em espaços. Cada carta pode ter o seu">Tamanho das cartas <output>${dec(l.slot)}</output><input type="range" data-look="slot" min="0.5" max="4" step="0.05" value="${l.slot}"></label>
          <label class="ali-check"><input type="checkbox" data-look="lock" ${l.lock ? "checked" : ""}> Tokens fixos no pergaminho (travados)</label>
          <label>Título<input type="text" data-look="title" value="${esc(l.title)}" placeholder="Sem título"></label>
          <label>Nome da área de NPCs<input type="text" data-look="npcLabel" value="${esc(l.npcLabel)}" placeholder="Sem rótulo"></label>
          <div class="ali-checks">
            <label class="ali-check"><input type="checkbox" data-look="names" ${l.names ? "checked" : ""}> Nome escrito embaixo de cada token</label>
          </div>
        </div>
      </section>
    </div>`;
  }

  _replaceHTML(result, content) {
    const top = content.querySelector(".ali-body")?.scrollTop ?? 0;
    const el = content.contains(document.activeElement) ? document.activeElement : null;
    const row = el?.closest("[data-mid]")?.dataset.mid;
    const action = el?.dataset.action;
    const look = el?.dataset.look;
    const typing = look && el.type === "text" ? { value: el.value, dirty: el.value !== el.defaultValue, start: el.selectionStart, end: el.selectionEnd } : null;
    this.#swapping = true;
    content.innerHTML = result;
    this.#swapping = false;
    content.querySelector(".ali-body").scrollTop = top;
    if ( !action && !look ) return;
    const scope = row ? content.querySelector(`[data-mid="${CSS.escape(row)}"]`) : content;
    const side = el.dataset.side ? `[data-side="${el.dataset.side}"]` : "";
    const next = scope?.querySelector(look ? `[data-look="${look}"]` : `[data-action="${action}"]${side}`);
    if ( !next ) return;
    if ( typing?.dirty ) next.value = typing.value;
    next.focus({ preventScroll: true });
    if ( typing ) next.setSelectionRange(typing.start, typing.end);
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const root = this.element;
    root.querySelectorAll("input[type=range][data-look]").forEach(el => el.addEventListener("input", () => {
      const out = el.closest("label")?.querySelector("output");
      if ( out ) out.textContent = dec(el.value);
    }));
    const commit = guard(async ev => {
      const el = ev.currentTarget;
      if ( this.#swapping || !el.isConnected || (el.type === "text" && el.value === el.defaultValue) ) return;
      const key = el.dataset.look;
      const v = el.type === "checkbox" ? el.checked : el.type === "range" ? Number(el.value) : el.value;
      if ( getBoard().look[key] === v ) return;
      await mutate(b => {
        b.look[key] = v;
      });
    }, "aparência");
    for ( const el of root.querySelectorAll("[data-look]") ) {
      el.addEventListener("change", commit);
      if ( el.type === "text" ) el.addEventListener("blur", commit);
    }
    root.querySelectorAll("[data-drop]").forEach(zone => {
      zone.addEventListener("dragover", ev => {
        ev.preventDefault();
        zone.classList.add("ali-over");
      });
      zone.addEventListener("dragleave", ev => {
        if ( !zone.contains(ev.relatedTarget) ) zone.classList.remove("ali-over");
      });
      zone.addEventListener("drop", guard(async ev => {
        ev.preventDefault();
        zone.classList.remove("ali-over");
        await this.#onDrop(ev, zone.dataset.drop);
      }, "soltar"));
    });
  }

  async #onDrop(ev, side) {
    const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(ev);
    const doc = data?.uuid ? await fromUuid(data.uuid) : null;
    let member = null;
    if ( doc?.documentName === "Actor" ) {
      const linked = canvas?.scene?.tokens.find(t => t.actorId === doc.id && t.actorLink);
      member = linked ? memberFromToken(linked) : await memberFromActor(doc);
    } else if ( doc?.documentName === "Token" ) member = memberFromToken(doc);
    if ( !member ) return ui.notifications.warn(`${MODULE_TITLE}: solte um ator ou um token.`);
    await addMembers({ [side]: [member] });
  }

  static async #onBring() {
    await bringDialog();
  }

  static async #onRedraw() {
    const b = getBoard();
    await relayout(game.scenes.get(b.sceneId ?? ""), { force: true });
  }

  static async #onPutAway() {
    const b = getBoard();
    const scene = game.scenes.get(b.sceneId ?? "");
    if ( !scene ) return;
    const ok = await foundry.applications.api.DialogV2.confirm({ window: { title: "Guardar grupo" }, content: `<p>Tirar o pergaminho e os tokens do grupo de <b>${esc(scene.name)}</b>? Eles ficam guardados aqui e voltam com "Colocar o pergaminho".</p>`, rejectClose: false });
    if ( ok ) await removeScroll(scene, false);
  }

  static async #onDissolve() {
    const b = getBoard();
    const scene = game.scenes.get(b.sceneId ?? "");
    if ( scene ) await removeScroll(scene, true);
  }

  static async #onAddSelected(event, target) {
    const tokens = (canvas?.tokens?.controlled ?? []).map(t => t.document);
    if ( !tokens.length ) return ui.notifications.warn(`${MODULE_TITLE}: selecione tokens no mapa.`);
    const forced = target.dataset.side === "npcs" ? "npcs" : null;
    const party = [];
    const npcs = [];
    for ( const t of tokens ) {
      const m = memberFromToken(t);
      if ( forced === "npcs" || !isPlayerActor(t.actor) ) npcs.push(m);
      else party.push(m);
    }
    await addMembers({ party, npcs });
  }

  static async #onAddPlayers() {
    const actors = game.users.filter(u => !u.isGM && u.character).map(u => u.character);
    if ( !actors.length ) return ui.notifications.warn(`${MODULE_TITLE}: nenhum jogador tem personagem atribuído.`);
    const members = [];
    for ( const a of actors ) {
      const linked = canvas?.scene?.tokens.find(t => t.actorId === a.id && t.actorLink);
      members.push(linked ? memberFromToken(linked) : await memberFromActor(a));
    }
    await addMembers({ party: members });
  }

  static async #edit(target, fn) {
    const id = target.closest("[data-mid]")?.dataset.mid;
    await mutate(b => {
      for ( const side of ["party", "npcs"] ) {
        const i = b[side].findIndex(m => m.id === id);
        if ( i >= 0 ) fn(b, side, i);
      }
    });
  }

  static async #onRemove(event, target) {
    await removeMembers([target.closest("[data-mid]").dataset.mid]);
  }

  static async #onUp(event, target) {
    await ManagerApp.#edit(target, (b, side, i) => {
      if ( i > 0 ) [b[side][i - 1], b[side][i]] = [b[side][i], b[side][i - 1]];
    });
  }

  static async #onDown(event, target) {
    await ManagerApp.#edit(target, (b, side, i) => {
      if ( i < b[side].length - 1 ) [b[side][i + 1], b[side][i]] = [b[side][i], b[side][i + 1]];
    });
  }

  static async #onHideMember(event, target) {
    await toggleMemberHidden(target.closest("[data-mid]").dataset.mid);
  }

  static async #onCarry(event, target) {
    await ManagerApp.#edit(target, (b, side, i) => {
      b[side][i].carry = !b[side][i].carry;
    });
  }

  static async #onSwap(event, target) {
    await ManagerApp.#edit(target, (b, side, i) => {
      const [m] = b[side].splice(i, 1);
      b[side === "party" ? "npcs" : "party"].push(m);
    });
  }

  static async #onSizeUp(event, target) {
    await resizeMember(target.closest("[data-mid]").dataset.mid, 0.25);
  }

  static async #onSizeDown(event, target) {
    await resizeMember(target.closest("[data-mid]").dataset.mid, -0.25);
  }

  static async #onSizeReset(event, target) {
    await resizeMember(target.closest("[data-mid]").dataset.mid, null);
  }

  static async #onClearNpcs() {
    const ids = getBoard().npcs.map(m => m.id);
    if ( !ids.length ) return;
    const ok = await foundry.applications.api.DialogV2.confirm({
      window: { title: "Limpar NPCs" },
      content: `<p>Tirar ${ids.length === 1 ? "o NPC" : `os ${ids.length} NPCs`} do alinhadinho? Os tokens ficam no mapa, soltos e com o tamanho de antes.</p>`,
      rejectClose: false
    });
    if ( ok ) await removeMembers(ids);
  }
}

const sameMember = (a, b) => (a.tokenId && a.tokenId === b.tokenId && a.sceneId === b.sceneId) || (a.linked && b.linked && a.actorUuid === b.actorUuid);

export async function addMembers(lists) {
  let added = 0;
  await mutate(b => {
    for ( const [side, members] of Object.entries(lists) ) {
      for ( const m of members ) {
        if ( everyone(b).some(x => sameMember(m, x)) ) continue;
        b[side].push(m);
        added++;
      }
    }
  });
  if ( added ) ui.notifications.info(`${MODULE_TITLE}: ${added === 1 ? "1 adicionado" : `${added} adicionados`}.`);
  else ui.notifications.warn(`${MODULE_TITLE}: já estavam no alinhadinho.`);
}
