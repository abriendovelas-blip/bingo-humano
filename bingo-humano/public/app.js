import { questions } from './questions.js';
const $ = id => document.getElementById(id);
const content = $('content');
const dialog = $('dialog');
const room = new URLSearchParams(location.search).get('room');
const admin = new URLSearchParams(location.hash.slice(1)).get('facilitacion');
const lines = [[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];
function mount(id) {
  content.replaceChildren($(id).content.cloneNode(true));
}
function button(label, action, secondary = false) {
  const node = document.createElement('button');
  node.type = 'button';
  node.textContent = label;
  node.onclick = action;
  if (secondary) node.className = 'secondary';
  return node;
}
function showDialog(title) {
  const heading = document.createElement('h2');
  heading.textContent = title;
  heading.id = 'dialogTitle';
  dialog.setAttribute('aria-labelledby', heading.id);
  dialog.replaceChildren(heading);
  dialog.showModal();
}
async function request(path, options = {}) {
  const url = new URL(path, location.origin);
  if (room) url.searchParams.set('room', room);
  const headers = new Headers(options.headers);
  if (admin) headers.set('Authorization', 'Bearer ' + admin);
  const response = await fetch(url, { ...options, headers });
  if (!response.ok) throw new Error(String(response.status));
  return response;
}
const hostStorage = 'bingo-gm:facilitacion';

function home() {
  mount('home');
  try {
    const saved = sessionStorage.getItem(hostStorage);
    if (saved) {
      $('resume').href = saved;
      $('resumeWrap').hidden = false;
    }
  } catch {}
  $('create').onclick = async () => {
    const create = $('create');
    const status = $('createStatus');
    create.disabled = true;
    status.hidden = false;
    status.textContent = 'Creando la partida…';
    try {
      const key = prompt('Clave de facilitación');
      if (!key) throw new Error('clave');
      const session = await (await request('/api/session', { method: 'POST', headers: { Authorization: 'Bearer ' + key.trim() } })).json();
      const next = new URL('/', location.origin);
      next.searchParams.set('room', session.room);
      next.hash = new URLSearchParams({ facilitacion: session.hostKey }).toString();
      try { sessionStorage.setItem(hostStorage, next.href); } catch {}
      location.assign(next);
    } catch {
      status.textContent = 'No se pudo crear la partida. Volvé a intentar.';
      create.disabled = false;
    }
  };
  if (location.hash === '#como-se-juega') $('como-se-juega').scrollIntoView();
}

function unavailable(message) {
  const status = document.createElement('p');
  status.className = 'page-status';
  status.setAttribute('role', 'status');
  status.textContent = message;
  content.replaceChildren(status);
}
function draw() {
  const pool = questions.map((_, index) => index);
  for (let index = 0; index < 9; index++) {
    const swap = index + Math.floor(Math.random() * (pool.length - index));
    [pool[index], pool[swap]] = [pool[swap], pool[index]];
  }
  return { cells: pool.slice(0, 9), done: [] };
}
async function jpeg(file) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 960 / Math.max(image.width, image.height));
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    canvas.getContext('2d', { alpha: false }).drawImage(image, 0, 0, canvas.width, canvas.height);
    const standard = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', .78));
    return standard?.size > 450_000
      ? await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', .55))
      : standard;
  } finally {
    URL.revokeObjectURL(url);
  }
}
async function play() {
  try {
    await request('/api/join');
  } catch (error) {
    unavailable(error.message === '404'
      ? 'Esta partida ya no está disponible. Escaneá el QR actual del encuentro.'
      : 'No pudimos abrir la partida. Revisá tu conexión y recargá esta página.');
    return;
  }
  const storageKey = 'bingo-gm:' + room;
  let state;
  try { state = JSON.parse(localStorage.getItem(storageKey)); } catch {}
  if (!Array.isArray(state?.cells) || state.cells.length !== 9 || !state.cells.every(index => questions[index]) || !Array.isArray(state.done)) state = draw();
  function save() {
    try { localStorage.setItem(storageKey, JSON.stringify(state)); } catch {}
  }
  save();
  mount('player');
  function paint() {
    $('board').replaceChildren(...state.cells.map((index, position) => {
      const marked = state.done.includes(position);
      const cell = button(questions[index], () => choose(position, index));
      cell.className = marked ? 'tile done' : 'tile';
      cell.setAttribute('aria-pressed', String(marked));
      if (marked) {
        const mark = document.createElement('small');
        mark.textContent = '✓ Encontrada';
        cell.prepend(mark);
      }
      return cell;
    }));
    const bingo = lines.some(line => line.every(position => state.done.includes(position)));
    $('progress').textContent = (bingo ? '¡Bingo! · ' : '') + state.done.length + ' de 9 casillas';
    $('progress').classList.toggle('bingo', bingo);
  }
  function choose(position, index) {
    showDialog('Encontrá a alguien que ' + questions[index]);
    const marked = state.done.includes(position);
    const file = document.createElement('input');
    file.type = 'file';
    file.accept = 'image/*';
    file.setAttribute('capture', 'user');
    const fileLabel = document.createElement('label');
    fileLabel.append('Elegí o sacá una selfie ', file);
    const consent = document.createElement('input');
    consent.type = 'checkbox';
    const consentLabel = document.createElement('label');
    consentLabel.append(consent, ' Las dos personas estamos de acuerdo con que se proyecte esta foto.');
    const status = document.createElement('p');
    status.setAttribute('role', 'status');
    const cancel = button('Cerrar', () => dialog.close(), true);
    function mark() {
      if (!marked) state.done.push(position);
      save();
      dialog.close();
      paint();
    }
    const skip = button('Marcar sin foto', mark, true);
    const share = button('Enviar al mural', async () => {
      if (!file.files.length || !consent.checked) {
        status.textContent = 'Elegí una foto y confirmá el acuerdo de las dos personas.';
        return;
      }
      share.disabled = skip.disabled = cancel.disabled = true;
      dialog.oncancel = event => event.preventDefault();
      status.textContent = 'Enviando foto…';
      try {
        const blob = await jpeg(file.files[0]);
        if (!blob) throw new Error();
        await request('/api/photo?prompt=' + index, { method: 'POST', body: blob });
        mark();
      } catch (error) {
        status.textContent = error.message === '404' ? 'La partida ya se cerró.'
          : error.message === '507' ? 'El mural llegó al límite de fotos. Podés marcar la casilla sin foto.'
          : 'No se pudo enviar la foto. Probá con otra o marcá la casilla sin foto.';
      } finally {
        share.disabled = skip.disabled = cancel.disabled = false;
        dialog.oncancel = null;
      }
    });
    if (marked) {
      status.textContent = 'Esta casilla ya está marcada. Si querés, podés compartir una foto.';
    }
    const actions = document.createElement('div');
    actions.className = 'actions';
    actions.append(share);
    if (!marked) actions.append(skip);
    actions.append(cancel);
    dialog.append(fileLabel, consentLabel, status, actions);
  }
  paint();
}

async function facilitate() {
  try { await request('/api/session'); }
  catch (error) {
    if (['403', '404'].includes(error.message)) {
      try { if (sessionStorage.getItem(hostStorage) === location.href) sessionStorage.removeItem(hostStorage); } catch {}
    }
    unavailable('La vista de facilitación no está disponible. Si la partida sigue abierta, revisá el enlace y recargá esta página.');
    return;
  }
  mount('host');
  try { sessionStorage.setItem(hostStorage, location.href); } catch {}
  let paused = false;
  let visible = false;
  let loading = false;
  let lastPhotos;
  const imageUrls = new Map();
  const link = new URL('/', location.origin);
  link.searchParams.set('room', room);
  $('joinLink').href = link.href;
  $('joinLink').textContent = link.href;
  $('copy').onclick = async () => {
    try {
      await navigator.clipboard.writeText(link.href);
      $('copyStatus').textContent = 'Enlace copiado.';
    } catch {
      $('copyStatus').textContent = 'No se pudo copiar. Mantené presionado el enlace para copiarlo.';
    }
  };
  async function showInvite() {
    $('qrStatus').textContent = 'Preparando el QR…';
    try {
      const response = await request('/api/qr');
      const src = URL.createObjectURL(await response.blob());
      $('qr').src = src;
      $('qr').hidden = false;
      $('downloadQr').href = src;
      $('downloadQr').hidden = false;
      $('qrStatus').hidden = true;
    } catch {
      $('qrStatus').textContent = 'No se pudo generar el QR. Compartí el enlace o volvé a pulsar Mostrar QR.';
    }
  }
  async function photoUrl(id) {
    if (imageUrls.has(id)) return imageUrls.get(id);
    const response = await request('/api/photo/' + id);
    const url = URL.createObjectURL(await response.blob());
    imageUrls.set(id, url);
    return url;
  }
  function inspect(photo, src) {
    showDialog('Encontrá a alguien que ' + questions[photo.index]);
    const image = new Image();
    image.src = src;
    image.alt = 'Selfie compartida para esta consigna';
    const remove = button('Quitar foto', async () => {
      remove.disabled = true;
      try {
        await request('/api/photo/' + photo.id, { method: 'DELETE' });
        dialog.close();
        await refresh(true);
      } catch {
        remove.disabled = false;
        error.textContent = 'No se pudo quitar la foto. Volvé a intentar.';
      }
    }, true);
    const error = document.createElement('p');
    error.setAttribute('role', 'status');
    dialog.append(image, error, button('Cerrar', () => dialog.close()), ' ', remove);
  }
  async function refresh(force = false) {
    if (loading || (!force && (!visible || paused))) return;
    loading = true;
    try {
      const session = await (await request('/api/session')).json();
      $('connection').hidden = true;
      const signature = session.photos.map(photo => photo.id).join(',');
      if (signature === lastPhotos) return;
      const active = new Set(session.photos.map(photo => photo.id));
      for (const [id, url] of imageUrls) {
        if (!active.has(id)) {
          URL.revokeObjectURL(url);
          imageUrls.delete(id);
        }
      }
      const makeTile = async photo => {
        const src = await photoUrl(photo.id);
        const tile = button('Encontrá a alguien que ' + questions[photo.index], () => inspect(photo, src));
        tile.className = 'photo';
        const image = new Image();
        image.src = src;
        image.alt = '';
        image.loading = 'lazy';
        tile.prepend(image);
        return tile;
      };
      const tiles = [];
      for (let start = 0; start < session.photos.length; start += 8) {
        const results = await Promise.allSettled(session.photos.slice(start, start + 8).map(makeTile));
        tiles.push(...results.filter(result => result.status === 'fulfilled').map(result => result.value));
        if (start === 0) {
          $('photos').replaceChildren(...tiles);
          $('empty').hidden = Boolean(tiles.length);
        }
      }
      $('photos').replaceChildren(...tiles);
      $('empty').hidden = Boolean(tiles.length);
      lastPhotos = tiles.length === session.photos.length ? signature : undefined;
    } catch {
      $('connection').textContent = 'Se perdió la conexión con la partida. El mural volverá a actualizarse cuando se recupere.';
      $('connection').hidden = false;
    } finally {
      loading = false;
    }
  }
  $('invite').onclick = () => {
    visible = false;
    $('invite').setAttribute('aria-pressed', 'true');
    $('gallery').setAttribute('aria-pressed', 'false');
    $('entry').hidden = false;
    $('wall').hidden = $('pause').hidden = true;
    $('connection').hidden = true;
    if ($('qr').hidden && !$('invite').disabled) loadInvite();
  };
  $('gallery').onclick = () => {
    visible = true;
    $('invite').setAttribute('aria-pressed', 'false');
    $('gallery').setAttribute('aria-pressed', 'true');
    $('entry').hidden = true;
    $('wall').hidden = $('pause').hidden = false;
    refresh(true);
  };
  $('pause').onclick = () => {
    paused = !paused;
    $('pause').textContent = paused ? 'Reanudar mural' : 'Pausar mural';
    if (!paused) refresh();
  };
  $('reset').onclick = () => {
    showDialog('¿Cerrar esta partida?');
    const message = document.createElement('p');
    message.textContent = 'Se borrarán las fotos y se cerrará la partida. El QR sigue siendo el mismo: cuando quieras podés abrir otra partida.';
    const close = button('Cerrar y borrar fotos', async () => {
      close.disabled = true;
      try {
        await request('/api/session', { method: 'DELETE' });
      } catch (error) {
        if (error.message === '404') return finish();
        message.textContent = 'No se pudo cerrar la partida. Volvé a intentar.';
        close.disabled = false;
        return;
      }
      finish();
    });
    function finish() {
      try { sessionStorage.removeItem(hostStorage); } catch {}
      location.replace('/');
    }
    dialog.append(message, close, ' ', button('Cancelar', () => dialog.close(), true));
  };
  async function loadInvite() {
    $('invite').disabled = true;
    try { await showInvite(); }
    finally { $('invite').disabled = false; }
  }
  loadInvite();
  setInterval(refresh, 2000);
}
if (admin) facilitate();
else if (room) play();
else home();
