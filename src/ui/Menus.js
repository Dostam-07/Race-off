// Race-Off - the menus.
//
// Title screen, racer picker, cup / track selection, the pause overlay and the
// results screen. Everything here only manipulates DOM and calls into Game;
// the game state machine lives in Game.js.

import { $, formatTime } from '../core/utils.js';
import { ROSTER, CHAR_TUNING, getUnlocks } from '../kart/KartModel.js';
import { TRACK_ORDER } from '../tracks/definitions.js';
import { dailyConfig, dailyFriendTime } from '../core/daily.js';
import { dirAvailable, dirList } from '../net/directory.js';
import { ACTION_LABELS } from '../core/Input.js';
const STORE_RACER = 'ro-racer';

export class Menus {
  constructor(game) {
    this.game = game;
    this.pick = 0;
    this.mode = 'gp';
    this.tt = false;
    this.battle = false;
    this.elim = false;
    this.team = false;
    this.mpTeam = false; // team mode for the online room (host toggles)
    this.cc = 1;
    this.mirror = false;
    this.lastFocus = null;
    this.buildPicks();
    this.wire();
    this.restoreRacer();
    this.greetChallenge();
  }

  /** A friend shared #daily=<time>: greet the player with the target. */
  greetChallenge() {
    const t = dailyFriendTime();
    if (t == null) return;
    const d = dailyConfig();
    setTimeout(() => {
      this.game.hud?.toast(
        'CHALLENGE: BEAT ' + formatTime(t) + ' IN TODAY\'S DAILY!',
        'gold',
        4,
      );
    }, 3500);
  }

  // ------------------------------------------------------------------ wiring
  wire() {
    const g = this.game;

    $('m-solo')?.addEventListener('click', () => {
      g.audio.resume();
      g.audio.sfx('tick');
      document.body.classList.add('solo');
      this.showCup();
    });
    $('m-daily')?.addEventListener('click', () => {
      g.audio.resume();
      g.audio.sfx('tick');
      g.startDaily();
    });
    $('mp-new')?.addEventListener('click', () => {
      g.audio.resume();
      g.startMultiplayer();
    });
    $('m-quick')?.addEventListener('click', () => {
      g.audio.resume();
      g.quickMatch();
    });
    $('l-vis')?.addEventListener('click', () => {
      if (g.mp && g.mp.isHost) g.setRoomPublic(!g.mp.isPublic);
    });
    $('l-team')?.addEventListener('click', () => {
      if (!g.mp || !g.mp.isHost) return;
      this.mpTeam = !this.mpTeam;
      this.updateTeamBtn();
      g.audio.sfx('tick');
    });
    $('l-invite')?.addEventListener('click', () => g.copyInvite());
    $('l-leave')?.addEventListener('click', () => g.leaveRoom());
    $('l-start')?.addEventListener('click', () => this.startRoom());
    $('l-name')?.addEventListener('input', (e) => {
      try {
        localStorage.setItem('ro-name', e.target.value);
      } catch { /* private mode */ }
      if (g.mp) g.mp.pick(g.mp.me.racer, e.target.value);
    });
    $('l-name')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') e.target.blur();
      e.stopPropagation();
    });
    document.querySelectorAll('#l-mode .mchip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const mp = g.mp;
        const m = chip.dataset.m;
        if (!mp || !mp.isHost || g.state !== 'title' || mp.phase !== 'lobby') return;
        if (m === 'gp') {
          if (mp.gp) return;
          mp.gp = { i: 0, pts: {} };
          if (g.track.def.id !== TRACK_ORDER[0]) {
            g.loadTrack(TRACK_ORDER[0], { mode: 'title' });
          }
        } else {
          mp.gp = null;
          if (m !== g.track.def.id) g.loadTrack(m, { mode: 'title' });
        }
        mp.sync();
      });
    });
    $('pick')?.addEventListener('click', (e) => e.stopPropagation());
    $('m-back')?.addEventListener('click', () => this.showModes());
    $('m-go')?.addEventListener('click', () => {
      g.audio.resume();
      document.body.classList.remove('solo');
      this.startSome();
    });

    document.querySelectorAll('#levels .lvl').forEach((el) => {
      el.addEventListener('click', () => {
        const l = el.dataset.l;
        document.querySelectorAll('#levels .lvl').forEach((e) => e.classList.toggle('on', e === el));
        this.mode = l;
        this.updateGoLabel(el.querySelector('b')?.textContent);
        g.audio.sfx('tick');
      });
    });

    $('p-resume')?.addEventListener('click', () => g.togglePause(false));
    $('p-restart')?.addEventListener('click', () => { g.togglePause(false); g.restartRace(); });
    $('p-menu')?.addEventListener('click', () => { g.togglePause(false); g.toTitle(); });
    $('p-sound')?.addEventListener('click', () => this.updateSoundBtn());

    // Graphics quality chips: save the choice and reload to rebuild the
    // renderer (anti-aliasing and shadow size are set at construction).
    document.querySelectorAll('#p-quality .mchip').forEach((chip) => {
      chip.addEventListener('click', () => {
        try {
          localStorage.setItem('ro-quality', chip.dataset.q);
        } catch { /* private mode */ }
        location.reload();
      });
    });

    this.buildKeymap();

    // Time-trial / battle / elimination toggle on the track picker.
    document.querySelectorAll('#ttmode .mchip').forEach((el) => {
      el.addEventListener('click', () => {
        this.tt = el.dataset.tt === '1';
        this.battle = el.dataset.battle === '1';
        this.elim = el.dataset.elim === '1';
        this.team = el.dataset.team === '1';
        document.querySelectorAll('#ttmode .mchip').forEach((e) =>
          e.classList.toggle('on', e === el));
        this.filterLevels();
        this.updateGoLabel();
        g.audio.sfx('tick');
      });
    });

    // Engine class + mirror toggle on the track picker.
    document.querySelectorAll('#ccmode .mchip').forEach((el) => {
      el.addEventListener('click', () => {
        if (el.dataset.cc) {
          this.cc = parseFloat(el.dataset.cc);
          document.querySelectorAll('#ccmode .mchip[data-cc]').forEach((e) =>
            e.classList.toggle('on', e === el));
        } else if (el.dataset.mirror) {
          this.mirror = !this.mirror;
          el.classList.toggle('on', this.mirror);
          // Rebuild the title backdrop so the flip is visible right away.
          if (g.state === 'title' && g.track) g.loadTrack(g.track.def.id, {});
        }
        try {
          localStorage.setItem('ro-cc', String(this.cc));
          localStorage.setItem('ro-mirror', this.mirror ? '1' : '0');
        } catch { /* private mode */ }
        this.applyClass();
        g.audio.sfx('tick');
      });
    });
    this.restoreClass();

    $('results')?.addEventListener('click', (e) => {
      if (e.target.closest('.again')) g.raceAgain();
    });
  }

  // ------------------------------------------------------------- racer picker
  buildPicks() {
    const host = $('picks');
    if (!host) return;
    host.innerHTML = '';

    const arrow = (label, delta) => {
      const el = document.createElement('div');
      el.className = 'arrow';
      el.textContent = label;
      el.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        this.select(this.pick + delta);
      });
      return el;
    };

    host.appendChild(arrow('\u25C0', -1));
    ROSTER.forEach((r, i) => {
      const el = document.createElement('div');
      el.className = 'pk';
      el.style.setProperty('--c', r.css);
      el.dataset.id = r.id;
      el.innerHTML = `<img src="${this.game.icons?.[r.id] || ''}" alt="${r.name}">`;
      el.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        this.select(i);
      });
      host.appendChild(el);
      if ((getUnlocks().gold || []).includes(r.id)) {
        const star = document.createElement('i');
        star.className = 'goldstar';
        star.textContent = '\u2B50';
        star.title = 'Champion livery unlocked';
        el.appendChild(star);
      }
    });
    host.appendChild(arrow('\u25B6', 1));
  }

  restoreRacer() {
    let saved = null;
    try {
      saved = localStorage.getItem(STORE_RACER);
    } catch { /* private mode */ }
    const idx = ROSTER.findIndex((r) => r.id === saved);
    this.select(idx >= 0 ? idx : 0, true);
  }

  select(index, silent = false) {
    const g = this.game;
    this.pick = (index + ROSTER.length) % ROSTER.length;
    const char = ROSTER[this.pick];

    document.querySelectorAll('#picks .pk').forEach((el, i) => {
      el.classList.toggle('on', i === this.pick);
    });

    const nameEl = $('pickname');
    if (nameEl) {
      const tuning = CHAR_TUNING[char.id];
      nameEl.innerHTML = `${char.name}<small>${(tuning?.label || '').toUpperCase()}</small>`;
      nameEl.style.color = char.css;
    }

    if (g.player) {
      g.player.setChar(char.id);
      g.player.squash = 1;
      if (!silent) g.audio.sfx('pickup');
    }
    g.hud?.setPlayer(char.id);

    try {
      localStorage.setItem(STORE_RACER, char.id);
    } catch { /* private mode */ }

    // Tell the room about the new racer (unless this is a host assignment).
    if (g.mp && !silent) g.mp.pick(this.pick, $('l-name')?.value || '');
  }

  // ------------------------------------------------------------------ screens
  showTitle() {
    $('title')?.classList.add('on');
    $('hud')?.classList.remove('on');
    $('results')?.classList.remove('on');
    this.showModes();
  }

  showModes() {
    document.body.classList.remove('solo');
    $('cup')?.classList.remove('on');
    $('lobby')?.classList.remove('on');
    $('modes')?.classList.add('on');
    $('mp')?.classList.add('on');
    this.refreshRooms();
    this.game.fitUI();
  }

  /** Track name for the room list. */
  trackLabel(id) {
    const names = {
      beach: 'BEACH', jungle: 'JUNGLE', desert: 'DESERT',
      volcano: 'VOLCANO', snow: 'SNOW', sky: 'SKY',
    };
    return names[id] || (id || '').toUpperCase();
  }

  /** Refresh the public-room list under the mode buttons (every 6s). */
  async refreshRooms() {
    const host = document.getElementById('roomlist');
    if (!host) return;
    clearTimeout(this._roomsT);
    host.innerHTML = '';
    // Keep the loop alive even when the list is empty or we are hidden -
    // otherwise a first empty result would silence the panel forever.
    this._roomsT = setTimeout(() => this.refreshRooms(), 6000);
    if (!this.visible() || !dirAvailable()) return;
    const list = await dirList();
    if (!list.length) return;
    if (!this.visible()) return;
    const cap = document.createElement('div');
    cap.className = 'rl-h';
    cap.textContent = 'OPEN ROOMS - PICK ONE';
    host.appendChild(cap);
    for (const r of list.slice(0, 6)) {
      const row = document.createElement('div');
      row.className = 'rl';
      const code = document.createElement('b');
      code.textContent = r.code;
      const info = document.createElement('span');
      info.textContent = (r.name ? r.name + ' \u00B7 ' : '') + r.players + '/6 \u00B7 ' +
        this.trackLabel(r.level);
      row.append(code, info);
      row.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        this.game.joinRoom(r.code);
      });
      host.appendChild(row);
    }
  }

  visible() {
    return !document.body.classList.contains('solo') && !document.body.classList.contains('mp');
  }

  /** Push the chosen engine class / mirror flag into the live game. */
  applyClass() {
    this.game.cc = this.cc;
    this.game.mirror = this.mirror;
  }

  /** Restore the engine class / mirror choice from the last session. */
  restoreClass() {
    try {
      const cc = parseFloat(localStorage.getItem('ro-cc'));
      if (cc === 0.85 || cc === 1 || cc === 1.15) this.cc = cc;
      this.mirror = localStorage.getItem('ro-mirror') === '1';
    } catch { /* private mode */ }
    document.querySelectorAll('#ccmode .mchip[data-cc]').forEach((e) =>
      e.classList.toggle('on', parseFloat(e.dataset.cc) === this.cc));
    document.querySelector('#ccmode .mchip[data-mirror]')?.classList.toggle('on', this.mirror);
    this.applyClass();
  }

  /** Start button label reflects GP vs track vs time trial. */
  /** Lobby team-mode chip: host sees a live toggle, guests see the state. */
  updateTeamBtn() {
    const el = $('l-team');
    if (!el) return;
    const g = this.game;
    const host = !!(g.mp && g.mp.isHost);
    el.textContent = 'TEAM RACE: ' + (this.mpTeam ? 'ON' : 'OFF');
    el.classList.toggle('on', this.mpTeam);
    el.style.opacity = host ? '1' : '.5';
    el.style.pointerEvents = host ? '' : 'none';
  }

  updateGoLabel(trackName) {
    const go = $('m-go');
    if (!go) return;
    if (this.mode === 'gp' && !this.tt && !this.battle && !this.elim && !this.team) go.textContent = 'START GRAND PRIX';
    else {
      const name = trackName || document.querySelector('#cup .lvl.on b')?.textContent || 'RACE';
      go.textContent = this.battle ? `BATTLE: ${name}`
        : this.tt ? `TIME TRIAL: ${name}`
        : this.elim ? `ELIMINATION: ${name}`
        : this.team ? `TEAM RACE: ${name}`
        : `START ${name}`;
    }
  }

  /** Show race tracks for race/time-trial/elimination, arenas for battle.
   *  The GP card only makes sense for plain races - hide it otherwise so the
   *  GO button can never start a grand prix in a per-track mode. */
  filterLevels() {
    const lvls = document.querySelectorAll('#cup .lvl');
    const perTrack = this.tt || this.battle || this.elim || this.team;
    lvls.forEach((e) => {
      const arena = e.classList.contains('arena');
      e.hidden = this.battle ? !arena : arena || (perTrack && e.classList.contains('gp'));
    });
    // If the current pick is hidden, select the first visible one.
    const on = document.querySelector('#cup .lvl.on');
    if (!on || on.hidden) {
      const first = document.querySelector('#cup .lvl:not([hidden])');
      if (first) {
        lvls.forEach((e) => e.classList.toggle('on', e === first));
        this.mode = first.dataset.l;
      }
    }
  }

  showCup() {
    $('modes')?.classList.remove('on');
    $('cup')?.classList.add('on');
    document.querySelectorAll('#ttmode .mchip').forEach((e) =>
      e.classList.toggle('on', (e.dataset.tt === '1') === !!this.tt
        && (e.dataset.battle === '1') === !!this.battle
        && (e.dataset.elim === '1') === !!this.elim
        && (e.dataset.team === '1') === !!this.team));
    this.filterLevels();
    const first = document.querySelector('#cup .lvl.on') || document.querySelector('#cup .lvl:not([hidden])');
    if (first) {
      document.querySelectorAll('#cup .lvl').forEach((e) => e.classList.toggle('on', e === first));
      this.mode = first.dataset.l;
      const go = $('m-go');
      if (go) {
        go.textContent = this.mode === 'gp'
          ? 'START GRAND PRIX'
          : `START ${first.querySelector('b').textContent}`;
      }
    }
    this.game.fitUI();
  }

  showLobby() {
    $('modes')?.classList.remove('on');
    $('cup')?.classList.remove('on');
    $('lobby')?.classList.add('on');
    this.updateTeamBtn();
    this.game.fitUI();
  }

  hideAll() {
    $('title')?.classList.remove('on');
    $('mutechip')?.classList.remove('on');
  }

  muteChip(muted) {
    const el = $('mutechip');
    if (!el) return;
    el.textContent = muted ? '\u{1F507} Sound off \u00B7 press M' : '\u{1F50A} Sound on \u00B7 press M';
    el.classList.toggle('off', muted);
    el.classList.add('on');
    clearTimeout(this._muteT);
    this._muteT = setTimeout(() => el.classList.remove('on'), 1800);
  }

  updateSoundBtn() {
    const muted = this.game.audio.toggleMute();
    const btn = $('p-sound');
    if (btn) btn.textContent = muted ? 'SOUND: OFF' : 'SOUND: ON';
  }

  /** Build the control-remapping rows in the pause menu. */
  buildKeymap() {
    const grid = document.getElementById('km-grid');
    const input = this.game.input;
    if (!grid || !input) return;
    grid.innerHTML = '';
    for (const action of Object.keys(ACTION_LABELS)) {
      const row = document.createElement('div');
      row.className = 'km-row';
      const name = document.createElement('span');
      name.textContent = ACTION_LABELS[action];
      const key = document.createElement('b');
      key.id = 'km-' + action;
      key.textContent = input.label(action);
      row.append(name, key);
      row.addEventListener('click', () => {
        if (input.capturing) return;
        grid.querySelectorAll('.km-row').forEach((r) => r.classList.remove('listen'));
        row.classList.add('listen');
        key.textContent = 'PRESS KEY';
        input.capture(action, () => {
          row.classList.remove('listen');
          this.refreshKeyHints();
        });
      });
      grid.appendChild(row);
    }
    this.refreshKeyHints();
  }

  /** Sync every key hint (pause rows + the in-race ITEM key badge). */
  refreshKeyHints() {
    const input = this.game.input;
    if (!input) return;
    for (const action of Object.keys(ACTION_LABELS)) {
      const el = document.getElementById('km-' + action);
      if (el) el.textContent = input.label(action);
    }
    const ik = document.getElementById('itemkey');
    if (ik) ik.textContent = input.label('item');
  }

  pause(on) {
    $('pause')?.classList.toggle('on', on);
    const btn = $('p-sound');
    if (btn && on) btn.textContent = this.game.audio.muted ? 'SOUND: OFF' : 'SOUND: ON';
    if (on) {
      let saved = '';
      try {
        saved = localStorage.getItem('ro-quality') || '';
      } catch { /* private mode */ }
      const active = saved || this.game.quality;
      document.querySelectorAll('#p-quality .mchip').forEach((c) =>
        c.classList.toggle('on', c.dataset.q === active),
      );
    }
  }

  /**
   * Step back one screen. Every screen that hides the menu needs an exit, so
   * Escape / Back goes through here rather than leaving the player stranded.
   * Returns true when it handled the press.
   */
  back() {
    const g = this.game;
    if (g.paused) {
      g.togglePause(false);
      return true;
    }
    if (g.state === 'results' || g.state === 'done' || g.state === 'finish') {
      g.toTitle();
      return true;
    }
    if (g.state !== 'title') return false;
    // In a room: leaving it is the way back.
    if (g.mp) {
      g.leaveRoom();
      return true;
    }
    // Track picker: back to the four mode buttons.
    if (document.body.classList.contains('solo')) {
      this.showModes();
      return true;
    }
    return false;
  }

  // ------------------------------------------------------------------- input
  onKey(key) {
    const g = this.game;
    if (g.state === 'title') {
      if (key === 'ArrowLeft' || key === 'a') this.select(this.pick - 1);
      if (key === 'ArrowRight' || key === 'd') this.select(this.pick + 1);
    }
  }

  onEnter() {
    const g = this.game;
    if (g.state === 'results' || g.state === 'done') g.raceAgain();
    else if (g.state === 'race' && g.finishedCount && g.player.finished) g.raceAgain();
    else if (g.state === 'title') {
      // In a room Enter starts the room race; otherwise it is the same as the
      // green button on whatever screen is open.
      if (g.mp) this.startRoom();
      else if (document.body.classList.contains('solo')) this.startSome();
      else g.startSolo();
    }
  }

  /** Start the room race - shared by the START button and the Enter key. */
  startRoom() {
    const g = this.game;
    if (!g.mp || !g.mp.isHost || g.mp.phase !== 'lobby') return;
    g.mp.start({ cc: g.cc, mirror: g.mirror, team: this.mpTeam, teams: () => g.mpTeamMap() });
  }

  /** Start whatever mode the track picker currently shows. */
  startSome() {
    const g = this.game;
    if (this.tt && this.mode !== 'gp') g.startTimeTrial(this.mode);
    else if (this.battle) g.startBattle(this.mode);
    else if (this.elim) g.startElimination(this.mode);
    else if (this.team) g.startTeamRace(this.mode);
    else g.startCupOrTrack(this.mode);
  }
}
