export const MODULE_ID = "alinhadinho-ponto-com";
export const MODULE_TITLE = "Alinhadinho.com";

export const DEFAULT_BOARD = {
  v: 2, sceneId: null, tileId: null,
  look: { bg: "pergaminho", slot: 1.25, lock: true, title: "", names: false, npcLabel: "" },
  party: [], npcs: []
};

const KNOWN_BG = ["pergaminho", "queimado", "papiro", "nautico", "couro", "madeira", "pedra", "metal", "estandarte", "holografico", "nenhum"];
const TO_HOLO = ["vidro", "estrelas", "neon", "arcano"];

export function getBoard() {
  const b = game.settings.get(MODULE_ID, "board") ?? {};
  const out = foundry.utils.mergeObject(foundry.utils.deepClone(DEFAULT_BOARD), foundry.utils.deepClone(b), { inplace: false });
  if ( !KNOWN_BG.includes(out.look.bg) ) out.look.bg = TO_HOLO.includes(out.look.bg) ? "holografico" : "pergaminho";
  return out;
}

export function memberSize(m, look) {
  return clampSize(Number(m.size) || Number(look.slot) || 1.25);
}

const clampSize = v => Math.max(0.5, Math.min(4, v));

export const roundSize = v => clampSize(Math.round(v * 20) / 20);

let writing = Promise.resolve();

export function mutate(fn) {
  if ( !game.user.isGM ) return Promise.reject(new Error("Só o mestre altera o alinhadinho."));
  const job = writing.then(async () => {
    const board = getBoard();
    const before = JSON.stringify(board);
    fn(board);
    if ( JSON.stringify(board) !== before ) await game.settings.set(MODULE_ID, "board", board);
    return board;
  });
  writing = job.catch(() => null);
  return job;
}

export const everyone = board => [...board.party, ...board.npcs];

const clean = data => {
  const d = foundry.utils.deepClone(data);
  delete d._id;
  delete d.x;
  delete d.y;
  delete d._stats;
  delete d.sort;
  return d;
};

export function memberFromToken(tokenDoc) {
  const actor = tokenDoc.actor;
  return {
    id: foundry.utils.randomID(),
    name: tokenDoc.name,
    img: tokenDoc.texture?.src ?? actor?.img ?? "",
    portrait: actor?.img ?? "",
    actorUuid: actor?.uuid ?? null,
    linked: !!tokenDoc.actorLink,
    disposition: tokenDoc.disposition ?? 0,
    tokenData: clean(tokenDoc.toObject()),
    tokenId: tokenDoc.id,
    sceneId: tokenDoc.parent?.id ?? null,
    hidden: false,
    carry: true
  };
}

export async function memberFromActor(actor) {
  const td = await actor.getTokenDocument({});
  return {
    id: foundry.utils.randomID(),
    name: td.name ?? actor.name,
    img: td.texture?.src ?? actor.img ?? "",
    portrait: actor.img ?? "",
    actorUuid: actor.uuid,
    linked: !!td.actorLink,
    disposition: td.disposition ?? 0,
    tokenData: clean(td.toObject()),
    tokenId: null,
    sceneId: null,
    hidden: false,
    carry: true
  };
}

export function isPlayerActor(actor) {
  return !!actor?.hasPlayerOwner;
}

export const findMember = (board, id) => everyone(board).find(m => m.id === id) ?? null;
