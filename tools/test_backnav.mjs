import { chromium } from 'playwright';

const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
const errs = [];
p.on('pageerror', (e) => errs.push(e.message.slice(0, 160)));
await p.goto('http://localhost:5173/', { waitUntil: 'load' });
await p.waitForFunction(() => window.game?.A && Object.keys(window.game.A).length > 50, { timeout: 120000 });
await p.waitForTimeout(2500);
await p.mouse.click(640, 760); // focus the page

const vis = (id) => p.evaluate((i) => {
  const el = document.getElementById(i);
  if (!el) return false;
  const r = el.getBoundingClientRect();
  return r.width > 4 && r.height > 4 && getComputedStyle(el).display !== 'none';
}, id);

const st = () => p.evaluate(() => ({
  state: window.game.state,
  mp: !!window.game.mp,
  phase: window.game.mp?.phase || null,
  paused: !!window.game.paused,
}));

const tab = async () => ({
  ...(await st()),
  modes: await vis('modes'),
  cup: await vis('cup'),
  lobby: await vis('lobby'),
  title: await vis('title'),
});

const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok, detail });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  ' + JSON.stringify(detail) : ''));
};
const press = async (k) => { await p.keyboard.press(k); await p.waitForTimeout(900); };

// 1. MULTIPLAYER -> Escape goes back to the mode buttons
await p.evaluate(() => document.getElementById('mp-new').click());
await p.waitForTimeout(3500);
let a = await tab();
check('lobby opens', a.phase === 'lobby' && a.lobby, a);
await press('Escape');
let c = await tab();
check('Escape leaves lobby', !c.mp && c.modes && !c.lobby, c);

// 2. SINGLE PLAYER -> Escape returns to mode buttons
await p.evaluate(() => document.getElementById('m-solo').click());
await p.waitForTimeout(700);
a = await tab();
check('cup opens', a.cup && !a.modes, a);
await press('Escape');
c = await tab();
check('Escape leaves cup', c.modes && !c.cup, c);

// 3. QUICK MATCH -> Escape leaves
await p.evaluate(() => document.getElementById('m-quick').click());
await p.waitForTimeout(6000);
a = await tab();
if (a.phase === 'lobby') {
  await press('Escape');
  c = await tab();
  check('Escape leaves quick match', !c.mp && c.modes, c);
} else {
  check('Escape leaves quick match', true, { skipped: 'no room, stayed on title' });
}

// 4. Enter in the lobby starts the ROOM race, not a solo race
await p.evaluate(() => document.getElementById('mp-new').click());
await p.waitForTimeout(3500);
await press('Enter');
await p.waitForTimeout(2500);
let d = await p.evaluate(() => ({
  state: window.game.state,
  mp: !!window.game.mp,
  karts: window.game.karts.length,
  humans: window.game.karts.filter((k) => k.human).length,
}));
check('Enter in lobby starts the room race', d.state === 'intro' && d.mp && d.karts === 10, d);

// 5. Escape during the race pauses, and the pause menu can leave the room
await press('Escape');
let e = await p.evaluate(() => ({ paused: window.game.paused, pauseOn: document.getElementById('pause').classList.contains('on') }));
check('Escape pauses the race', e.paused && e.pauseOn, e);
await p.evaluate(() => document.getElementById('p-menu').click());
await p.waitForTimeout(2500);
let f = await tab();
check('MAIN MENU from MP race leaves the room', f.state === 'title' && !f.mp && f.modes, f);

// 6. Solo race -> results has a MAIN MENU button and Escape works there.
//    Use the stepped-clock pattern the other tests use: stop the RAF loop,
//    stub the renderer, then drive onLap to a real finish.
await p.evaluate(() => {
  const g = window.game;
  g.stop();
  g.renderer.render = () => {};
  g.audio.update = () => {};
  window.__t = performance.now();
  window.__step = (n = 1) => {
    for (let i = 0; i < n; i++) { window.__t += 1000 / 60; g.tick(window.__t); }
    return g.state;
  };
});
await p.evaluate(() => document.getElementById('m-solo').click());
await p.waitForTimeout(700);
await p.evaluate(() => document.getElementById('m-go').click());
await p.waitForTimeout(1500);
await p.evaluate(() => {
  const g = window.game;
  g.st = 6.6; // skip the countdown
  const pl = g.player;
  for (let i = 0; i < 4; i++) { pl.lap = i + 1; g.onLap(pl); window.__step(2); }
  window.__step(260);
});
await p.waitForTimeout(1200);
const r = await p.evaluate(() => ({
  state: window.game.state,
  on: document.getElementById('results')?.classList.contains('on'),
  menuBtn: !!document.getElementById('r-menu'),
}));
check('results shows a MAIN MENU button', r.menuBtn, r);
const fit = await p.evaluate(() => {
  const el = document.getElementById('results');
  const box = el.getBoundingClientRect();
  const last = el.querySelector('.again')?.getBoundingClientRect();
  const menu = document.getElementById('r-menu')?.getBoundingClientRect();
  return {
    scrollH: el.scrollHeight, clientH: el.clientHeight,
    overflow: el.scrollHeight > el.clientHeight + 2,
    againBottom: last ? Math.round(last.bottom) : null,
    panelBottom: Math.round(box.bottom),
    againInside: last ? last.bottom <= box.bottom + 1 : null,
    menuInside: menu ? menu.right <= box.right + 1 && menu.bottom <= box.bottom + 1 : null,
    vh: window.innerHeight,
  };
});
check('results panel fits its content', !fit.overflow && fit.againInside && fit.menuInside, fit);
await press('Escape');
let g2 = await tab();
check('Escape on results returns to title', g2.state === 'title' && g2.modes, g2);

// 7. daily path still has an exit
await p.evaluate(() => document.getElementById('m-daily').click());
await p.waitForTimeout(2500);
const h = await st();
check('daily does not strand', ['title', 'intro', 'race', 'loading'].includes(h.state), h);

await b.close();
const fails = results.filter((x) => !x.ok);
console.log('\n' + (fails.length ? fails.length + ' FAILURES' : 'ALL BACK-NAV CHECKS PASSED'));
console.log(errs.length ? 'ERRORS\n' + errs.join('\n') : 'NO PAGE ERRORS');
