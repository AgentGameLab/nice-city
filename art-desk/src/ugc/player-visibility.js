import { getLang, onLangChange } from './i18n.js';
import { createNearbyPlayers } from './nearby-players.js';
import { createNearbyAvatars } from '../play/nearby-avatars.js';

const COPY = {
  "zh-CN": {
    "title": "进城时是否对附近可见",
    "body": "公开世界里，附近已登录玩家默认能互相看到角色外观、位置和动作，包括步行、坐下和开车，所驾车辆也会显示。你随时可以隐身。隐身后双方看不见彼此角色，但物件变化仍会共享。",
    "enter": "保持可见进城",
    "hiddenEntry": "隐身进城",
    "visible": "附近可见",
    "hidden": "已隐身",
    "hide": "切换为隐身",
    "show": "切换为附近可见",
    "offline": "服务未连接"
  },
  "en": {
    "title": "Visibility in Town",
    "body": "In the public world, nearby signed-in players see each other's characters by default, including look, position, and actions. Walking, sitting, and driving all show, along with the vehicle. You can hide anytime. While hidden, you and nearby players can't see each other's characters, but object changes stay shared.",
    "enter": "Enter Visible",
    "hiddenEntry": "Enter Hidden",
    "visible": "Visible",
    "hidden": "Hidden",
    "hide": "Hide from nearby players",
    "show": "Become visible nearby",
    "offline": "Not connected"
  },
  "ja": {
    "title": "街に入るときの表示設定",
    "body": "公開ワールドでは初期設定で、近くのログイン中プレイヤーとお互いにキャラクターの見た目や位置、歩く・座る・運転する動きが見え、車も表示されます。いつでも姿を隠せます。非表示中は双方とも相手が見えませんが、物の変化は共有されます。",
    "enter": "姿を見せて入る",
    "hiddenEntry": "姿を隠して入る",
    "visible": "周囲に表示中",
    "hidden": "非表示中",
    "hide": "周囲から姿を隠す",
    "show": "周囲に姿を見せる",
    "offline": "未接続"
  }
};

export function mountPlayerVisibility({scene, runtime, play, slug, auth, revision, seat, validSeat, checkStep, machineVersion, defer = false}) {
  const dialog = document.createElement('dialog');
  dialog.className = 'nc-arrival';
  dialog.hidden = true;
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-labelledby', 'nc-arrival-title');
  dialog.setAttribute('aria-describedby', 'nc-arrival-body');
  dialog.innerHTML = `<h2 id="nc-arrival-title"></h2><p id="nc-arrival-body"></p>
    <div><button type="button" data-enter="visible"></button><button type="button" data-enter="hidden"></button></div>`;
  const enter = dialog.querySelector('[data-enter=visible]');
  const privateEntry = dialog.querySelector('[data-enter=hidden]');
  document.body.append(dialog);
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'nc-visibility';
  toggle.hidden = true;
  toggle.innerHTML = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
    <path d="M2 12Q12 -2 22 12Q12 26 2 12Z"/><circle cx="12" cy="12" r="3"/><path class="slash" d="M3 3L21 21"/></svg><span></span>`;
  document.querySelector('.nc-corner-tl').append(toggle);

  let account, enabled = false, failed = false, sharing = false, arriving = false;
  const viewer = () => auth()?.authenticated ? auth().user : null;
  const avatars = createNearbyAvatars({scene, runtime, play, validSeat, machineVersion, revision});
  // Only a real scene vehicle counts: the loaner test car, build mode and the
  // wardrobe pause presence exactly as they did before.
  const present = () => play.isWalkingInWorld() ||
    (!!play.visibleVehicleId() && sync.status().vehicles !== false);
  function sample() {
    if (!enabled || !sharing || account !== viewer()?.id) return null;
    const nodeId = play.visibleVehicleId();
    if (!nodeId && !play.isWalkingInWorld()) return null;
    // While driving, x/y/z/yaw are the car root (play state follows the vehicle).
    const {x, y, z, yaw} = play.getState();
    const {paletteId, style, headwear} = play.getHumanAvatarConfig();
    const pose = {x, y, z, yaw:Math.atan2(Math.sin(yaw), Math.cos(yaw)), paletteId, style, headwear};
    return nodeId ? {...pose, vehicle:{nodeId}} : {...pose, seat:seat()};
  }
  const sync = createNearbyPlayers({
    slug, revision, viewer, sample, vehicles:true,
    onConnected(peers) {
      if (failed) { failed = false; render(); }
      if (arriving) { arriving = false; play.shareArrival(peers); }
    },
    onPeers(peers) {
      avatars.receive(peers);
      for (const peer of peers) if (peer.act?.ageMs < 900) checkStep(peer.act);
    },
    onError() { failed = true; render(); },
  });

  function render() {
    const words = COPY[getLang()] || COPY.en;
    dialog.querySelector('h2').textContent = words.title;
    dialog.querySelector('p').textContent = words.body;
    enter.textContent = words.enter;
    privateEntry.textContent = words.hiddenEntry;
    const current = !enabled ? words.hidden : failed || !sharing ? words.offline : words.visible;
    const action = enabled ? words.hide : words.show;
    toggle.querySelector('span').textContent = current;
    toggle.setAttribute('aria-pressed', String(enabled));
    toggle.setAttribute('aria-label', current + ' · ' + action);
    toggle.title = action;
  }
  function stop() {
    sync.stop();
    avatars.clear();
    failed = false;
    sharing = false;
  }
  function updateMode() {
    const active = enabled && present();
    if (active === sharing) return;
    if (active) { sharing = true; failed = true; sync.start(); }
    else stop();
    render();
  }
  const tabs = typeof BroadcastChannel === 'function' ? new BroadcastChannel('nc-player-visibility') : null;
  if (tabs) tabs.onmessage = ({data}) => {
    if (data === 'hide' && enabled) choose(false, false);
  };
  function choose(show, notify = true) {
    if (!account || account !== viewer()?.id) { refresh(); return; }
    arriving = dialog.open && show && present();
    if (dialog.open) dialog.close();
    dialog.hidden = true;
    if (!show && notify) tabs?.postMessage('hide');
    enabled = show;
    toggle.hidden = false;
    updateMode();
    render();
    toggle.blur();
  }
  function refresh() {
    const id = viewer()?.id ?? null;
    if (id === account) return;
    stop();
    enabled = false;
    account = id;
    toggle.hidden = true;
    if (dialog.open) dialog.close();
    dialog.hidden = !id;
    if (!id) return;
    render();
    dialog.showModal();
    enter.focus();
  }
  enter.onclick = () => choose(true);
  privateEntry.onclick = () => choose(false);
  dialog.oncancel = event => { event.preventDefault(); choose(false); };
  toggle.onclick = () => choose(!enabled);
  const off = onLangChange(render);
  if (!defer) refresh();
  return {
    refresh, rides:avatars.rides, seatVisible:avatars.seatVisible,
    actionHeaders:sync.actionHeaders,
    acted(item) { if (enabled && sharing) avatars.acted(item); },
    tick(dt, elapsed) {
      if (!enabled) return;
      updateMode();
      if (sharing) avatars.tick(dt, elapsed);
    },
    dispose() {
      sync.dispose();
      tabs?.close();
      avatars.dispose();
      off();
      if (dialog.open) dialog.close();
      dialog.remove();
      toggle.remove();
    },
  };
}
