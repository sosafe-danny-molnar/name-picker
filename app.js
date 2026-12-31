'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const canvas = $('wheel');
  const ctx = canvas.getContext('2d');
  const STORAGE_KEY = 'name-picker:v1';
  const THEME_KEY = 'name-picker:theme'; // appearance only (no names), so it is kept even when "Remember my list" is off
  const light = '#ffffff', dark = '#08203a';
  // Wheel slices ({ bg, ink }) and the highlight for the winning slice ({ bg, ink }) per theme. The page colours live in style.css.
  const THEMES = {
    noir: {
      name: 'Noir',
      slices: [['#1f3326', '#d9f5df'], ['#253046', '#dbe6ff'], ['#3a2742', '#f2dcff'], ['#3a3524', '#f5ecc2'], ['#1f3a3a', '#d1f4f2'], ['#432a25', '#ffdfd6']].map(([bg, ink]) => ({ bg, ink })),
      hi: { bg: '#9bc53d', ink: '#0d1500' }
    },
    default: {
      name: 'Ember',
      slices: ['#a3283d', '#1f7a57', '#2a4390', '#b07410', '#14707a', '#7a2f6e'].map(bg => ({ bg, ink: light })),
      hi: { bg: '#e0b04e', ink: '#2a1a00' }
    },
    argentina: {
      name: 'Albiceleste',
      slices: [{ bg: '#74acdf', ink: dark }, { bg: '#ffffff', ink: dark }, { bg: '#f6b40e', ink: '#2a1a00' }],
      hi: { bg: '#4f8ec9', ink: '#ffffff' }
    },
    portugal: {
      name: 'Fado',
      slices: [{ bg: '#d62839', ink: light }, { bg: '#0b7a3e', ink: light }, { bg: '#f4c430', ink: '#2a1a00' }],
      hi: { bg: '#e8b92a', ink: '#2a1a00' }
    },
    hungary: {
      name: 'Paprika',
      slices: [{ bg: '#ce2939', ink: light }, { bg: '#ffffff', ink: '#14301f' }, { bg: '#477050', ink: light }],
      hi: { bg: '#d44a58', ink: '#ffffff' }
    }
  };
  let theme = 'default'; // the palette on screen
  let themeMode = 'default'; // what the picker is set to: a theme key, or 'random'
  const palette = () => THEMES[theme];
  const cssVar = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  // Cycle the palette, but never let the last slice match the first one (odd counts would wrap into the same colour).
  function sliceStyle(i, total) {
    const list = palette().slices;
    let k = i % list.length;
    if (i === total - 1 && i > 0 && k === 0 && list.length > 2) {
      k = [...list.keys()].find(n => n !== (i - 1) % list.length && n !== 0);
    }
    return list[k];
  }
  let names = [], absent = new Set(), history = [], rotation = 0, busy = false;
  let stats = {}; // picks per name; kept in memory, saved only when "Remember my list" is on
  let animation;
  let restAngle = 0; // where the wheel will stop (radians); labels are oriented for that resting position
  let highlight = -1; // index of the winning slice once the wheel has stopped (the others dim)
  let closeWinner = null; // closes the winner takeover when it is showing
  const available = () => names.filter(name => !absent.has(name) && (!$('no-repeat').checked || !history.includes(name)));

  // The big headline: an eyebrow line and the h1. Idle it reads "Who's next?"; after a pick it becomes the winner's name.
  function headline(label, text) {
    $('result-label').textContent = label;
    if (text) $('result').textContent = text;
    else {
      const q = document.createElement('span'); q.className = 'q'; q.textContent = '?';
      $('result').replaceChildren('Who’s next', q);
    }
  }

  function parse(value) {
    const all = value.split(/\r?\n/).map(name => name.trim()).filter(Boolean);
    const unique = [...new Set(all)];
    return { names: unique.slice(0, 100), duplicates: all.length - unique.length, overflow: unique.length > 100 };
  }

  const validMode = mode => mode === 'random' || Object.hasOwn(THEMES, mode);

  function applyTheme(next) {
    theme = Object.hasOwn(THEMES, next) ? next : 'default';
    if (theme === 'default') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.dataset.theme = theme;
  }

  // 'random' picks any theme. Choosing it again re-rolls to a different one (avoid = the theme on screen).
  function setThemeMode(mode, reroll) {
    themeMode = validMode(mode) ? mode : 'default';
    if (themeMode === 'random') {
      const options = Object.keys(THEMES).filter(key => !reroll || key !== theme);
      applyTheme(options[randomIndex(options.length)]);
    } else applyTheme(themeMode);
    document.querySelectorAll('.theme-btn').forEach(btn => btn.setAttribute('aria-pressed', String(btn.dataset.theme === themeMode)));
    $('theme-note').textContent = themeMode === 'random' ? `Random colours: ${THEMES[theme].name}` : `Colours: ${THEMES[theme].name}`;
  }

  function persistTheme() {
    try { localStorage.setItem(THEME_KEY, themeMode); } catch { /* Appearance is optional. */ }
  }

  function persist() {
    try {
      if ($('remember').checked) {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ names, absent: [...absent], noRepeat: $('no-repeat').checked, stats }));
      } else localStorage.removeItem(STORAGE_KEY);
      $('storage-note').textContent = '';
    } catch {
      $('storage-note').textContent = 'Browser storage is unavailable. Your list works for this visit; saved data could not be updated or removed.';
    }
  }

  // The canvas is drawn at its on-screen size times the pixel ratio so labels stay sharp; all coordinates below are in a 1000 x 1000 space.
  function fitCanvas() {
    const px = Math.round(canvas.clientWidth * (window.devicePixelRatio || 1));
    if (px && canvas.width !== px) { canvas.width = px; canvas.height = px; }
    ctx.setTransform(canvas.width / 1000, 0, 0, canvas.width / 1000, 0, 0);
  }

  function draw() {
    fitCanvas();
    const entries = available();
    const total = entries.length || 8;
    const step = Math.PI * 2 / total;
    ctx.clearRect(0, 0, 1000, 1000);
    const lineColor = cssVar('--bg'), emptyColor = cssVar('--surface-2');
    const hi = palette().hi;
    for (let i = 0; i < total; i++) {
      const slice = sliceStyle(i, total);
      const on = i === highlight, dim = highlight >= 0 && !on;
      // A lone name is a plain disc with its label upright at the pointer (no seam line).
      const single = entries.length === 1;
      const start = (single ? 0 : -Math.PI / 2) + step * i;
      ctx.beginPath();
      if (single) ctx.arc(500, 500, 500, 0, Math.PI * 2);
      else { ctx.moveTo(500, 500); ctx.arc(500, 500, 500, start, start + step); ctx.closePath(); }
      ctx.globalAlpha = dim ? .35 : 1;
      ctx.fillStyle = entries.length ? (on ? hi.bg : slice.bg) : emptyColor; ctx.fill();
      ctx.strokeStyle = lineColor; ctx.lineWidth = 5; ctx.stroke();
      ctx.globalAlpha = 1;
      if (entries.length) {
        // The pointer sits on the left. Slices that end up in the left half are flipped 180 degrees so no label rests upside down.
        const mid = start + step / 2, flip = Math.cos(mid + restAngle) < -1e-9;
        ctx.save(); ctx.translate(500, 500); ctx.rotate(flip ? mid + Math.PI : mid);
        ctx.textAlign = flip ? 'left' : 'right'; ctx.textBaseline = 'middle';
        ctx.globalAlpha = dim ? .45 : 1; ctx.fillStyle = on ? hi.ink : slice.ink;
        ctx.font = `750 ${total > 24 ? 32 : total > 14 ? 48 : total > 9 ? 62 : 76}px system-ui, sans-serif`;
        let label = entries[i];
        while (ctx.measureText(label).width > 370 && label.length > 1) label = label.slice(0, -1);
        if (label !== entries[i]) label = label.slice(0, -1) + '…';
        ctx.fillText(label, flip ? -465 : 465, 0); ctx.restore();
      }
    }
  }

  function render() {
    const entries = available();
    const active = names.filter(name => !absent.has(name));
    $('count').textContent = `${names.length} ${names.length === 1 ? 'person' : 'people'}`;
    // "Last one standing": a round with several people where exactly one is still waiting for their turn.
    const lastOne = !busy && $('no-repeat').checked && entries.length === 1 && active.length > 1;
    $('pick').disabled = busy || !entries.length;
    $('pick').firstChild.textContent = busy ? 'Picking… ' : lastOne ? 'Reveal the last one ' : 'Pick someone ';
    $('wheel-hub').classList.toggle('inactive', $('pick').disabled);
    $('wheel-hub').classList.toggle('pulse', lastOne);
    $('remaining').textContent = !names.length ? 'Add at least one name to get rolling.' : !active.length ? 'Everyone’s away. Check a name to include them.' : !entries.length ? 'Everyone’s had a turn. Start fresh for another round.' : lastOne ? `Only ${entries[0]} is left. Click to wrap up the round.` : $('no-repeat').checked ? `${entries.length} of ${active.length} people left this round` : `${active.length} ${active.length === 1 ? 'person' : 'people'} in the mix · repeats allowed`;
    $('people').replaceChildren(...names.map(name => {
      const label = document.createElement('label');
      label.className = `person${absent.has(name) ? ' absent' : ''}${history.includes(name) ? ' picked' : ''}`;
      const input = document.createElement('input'); input.type = 'checkbox'; input.checked = !absent.has(name); input.disabled = busy;
      input.setAttribute('aria-label', `Include ${name}`);
      input.addEventListener('change', () => {
        if (input.checked) absent.delete(name); else absent.add(name);
        persist(); render();
      });
      label.append(input, document.createTextNode(name)); return label;
    }));
    $('history').replaceChildren(...history.map((name, i) => {
      const li = document.createElement('li'); const number = document.createElement('span'); number.textContent = `${i + 1}.`;
      li.append(number, document.createTextNode(name)); return li;
    }));
    $('empty-history').hidden = !!history.length;
    renderRig(); renderStats();
    ['names', 'no-repeat', 'example', 'clear', 'reset', 'rig', 'rig-who'].forEach(id => { $(id).disabled = busy; });
    draw();
  }

  function renderRig() {
    const select = $('rig-who'), previous = select.value;
    select.replaceChildren(...names.map(name => new Option(name, name)));
    if (names.includes(previous)) select.value = previous;
    $('rig-row').hidden = !$('rig').checked;
  }

  function renderStats() {
    const total = names.reduce((sum, name) => sum + (stats[name] || 0), 0);
    $('stats-summary').textContent = total ? `${total} ${total === 1 ? 'pick' : 'picks'} so far` : 'No picks yet.';
    const fair = names.length ? 100 / names.length : 0;
    $('stats').replaceChildren(...names.map(name => {
      const count = stats[name] || 0, share = total ? count / total * 100 : 0;
      const row = document.createElement('div'); row.className = 'stat-row';
      const label = document.createElement('span'); label.className = 'stat-name'; label.textContent = name;
      const bar = document.createElement('span'); bar.className = 'stat-bar';
      const fill = document.createElement('span'); fill.className = 'stat-fill'; fill.style.width = `${share}%`;
      const tick = document.createElement('span'); tick.className = 'stat-tick'; tick.style.left = `${fair}%`;
      bar.append(fill, tick);
      const value = document.createElement('span'); value.className = 'stat-value';
      value.textContent = `${count} · ${Math.round(share)}% (fair ${Math.round(fair)}%)`;
      row.append(label, bar, value); return row;
    }));
  }

  // Rejection sampling avoids favouring any index when the range does not divide 2^32.
  function randomIndex(length) {
    const range = 0x100000000;
    const limit = range - range % length;
    const value = new Uint32Array(1);
    do { crypto.getRandomValues(value); } while (value[0] >= limit);
    return value[0] % length;
  }

  function wobblePointer() {
    const pointer = document.querySelector('.pointer');
    pointer.classList.remove('tick'); void pointer.offsetWidth; pointer.classList.add('tick');
  }

  // Confetti: a one-off burst on its own full-screen canvas, in the colours of the current theme.
  const confettiCanvas = $('confetti'), cctx = confettiCanvas.getContext('2d');
  let confettiParts = [], confettiLoop = false;
  function stopConfetti() { confettiParts = []; cctx.setTransform(1, 0, 0, 1, 0, 0); cctx.clearRect(0, 0, confettiCanvas.width, confettiCanvas.height); }
  // Adds a burst to the confetti in the air (a second burst does not cut off the first).
  function burst(x, y, count) {
    const dpr = window.devicePixelRatio || 1;
    if (confettiCanvas.width !== Math.round(innerWidth * dpr) || confettiCanvas.height !== Math.round(innerHeight * dpr)) {
      confettiCanvas.width = Math.round(innerWidth * dpr); confettiCanvas.height = Math.round(innerHeight * dpr);
    }
    const bright = [cssVar('--accent'), cssVar('--accent-strong'), palette().hi.bg, cssVar('--fname'), '#ffffff'];
    const colors = theme === 'noir' ? bright : bright.concat(palette().slices.map(slice => slice.bg));
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2, speed = 6 + Math.random() * 15;
      confettiParts.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 6, w: 7 + Math.random() * 8, h: 4 + Math.random() * 6, rot: Math.random() * 6.28, spin: (Math.random() - .5) * .45, color: colors[i % colors.length], age: 0, life: 110 + Math.random() * 90 });
    }
    if (confettiLoop) return;
    confettiLoop = true;
    let last = performance.now();
    (function frame(now) {
      const k = Math.min(3, (now - last) / 16.67); last = now;
      cctx.setTransform(dpr, 0, 0, dpr, 0, 0); cctx.clearRect(0, 0, innerWidth, innerHeight);
      confettiParts = confettiParts.filter(p => p.age < p.life);
      for (const p of confettiParts) {
        p.age += k;
        p.vx *= Math.pow(.985, k); p.vy = p.vy * Math.pow(.985, k) + .3 * k;
        p.x += p.vx * k; p.y += p.vy * k; p.rot += p.spin * k;
        cctx.globalAlpha = Math.max(0, Math.min(1, (p.life - p.age) / 35));
        cctx.save(); cctx.translate(p.x, p.y); cctx.rotate(p.rot); cctx.fillStyle = p.color; cctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); cctx.restore();
      }
      cctx.globalAlpha = 1;
      if (confettiParts.length) requestAnimationFrame(frame); else { cctx.clearRect(0, 0, innerWidth, innerHeight); confettiLoop = false; }
    })(last);
  }

  // The winner takeover: the name grows out of its slice on the wheel while a dark flood opens from that spot. Click, Enter, Space or Esc closes it (it also closes by itself after a while).
  function showWinner(name, caption, done, big) {
    const popup = $('winner-popup'), nameEl = $('winner-name'), opened = performance.now();
    const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    nameEl.textContent = name; $('winner-caption').textContent = caption;
    // The winning slice sits at 9 o'clock on the wheel; its label is about 60% of the way out from the hub.
    const wheel = canvas.getBoundingClientRect();
    const ox = wheel.left + wheel.width * .2, oy = wheel.top + wheel.height / 2;
    popup.style.setProperty('--ox', `${Math.round(ox)}px`); popup.style.setProperty('--oy', `${Math.round(oy)}px`);
    popup.classList.add('on'); popup.setAttribute('aria-hidden', 'false');
    wobblePointer();
    if (!reduceMotion) {
      const box = nameEl.getBoundingClientRect();
      const cx = box.left + box.width / 2, cy = box.top + box.height / 2; // the resting centre of the name, measured before it moves
      const dx = ox - cx, dy = oy - cy;
      nameEl.animate([
        { transform: `translate(${dx}px, ${dy}px) scale(.3)`, opacity: 0 },
        { opacity: 1, offset: .2 },
        { transform: 'translate(0, 0) scale(1)', opacity: 1 }
      ], { duration: 900, easing: 'cubic-bezier(.2,.8,.2,1)' });
      popup.querySelectorAll('small, em, .winner-hint').forEach(el => el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 500, delay: 500, easing: 'ease-out', fill: 'backwards' }));
      setTimeout(() => {
        if (closeWinner === null) return;
        burst(cx, cy, big ? 220 : 150);
        if (big) setTimeout(() => { if (closeWinner !== null) burst(cx, cy, 120); }, 350);
      }, 600);
    }
    const timer = setTimeout(() => close(true), reduceMotion ? 8000 : big ? 6000 : 5000); // a moment after the confetti has settled
    function close(force) {
      if (!force && performance.now() - opened < 500) return; // ignore the click or key press that started the pick
      clearTimeout(timer); closeWinner = null; stopConfetti();
      popup.classList.remove('on'); popup.setAttribute('aria-hidden', 'true');
      done();
    }
    closeWinner = close;
  }

  // The pointer flicks every time a slice boundary passes it, like the flapper on a real prize wheel.
  function tickPointer(anim, step, from) {
    const pointer = document.querySelector('.pointer');
    let flick, lastTick = performance.now(), rot = from, lastAngle = from;
    let lastIndex = Math.floor((270 - rot) / step);
    (function frame(now) {
      if (anim.playState !== 'running') return;
      const m = new DOMMatrix(getComputedStyle(canvas).transform);
      const angle = Math.atan2(m.b, m.a) * 180 / Math.PI;
      rot += ((angle - lastAngle + 540) % 360) - 180; lastAngle = angle; // unwrap to a running total of degrees turned
      const index = Math.floor((270 - rot) / step);
      if (index < lastIndex) {
        const gap = now - lastTick; lastTick = now;
        if (flick) flick.cancel();
        flick = pointer.animate([{ transform: 'rotate(0deg)' }, { transform: 'rotate(-18deg)', offset: .3 }, { transform: 'rotate(0deg)' }], { duration: Math.max(40, Math.min(150, gap * .9)), easing: 'ease-out' });
      }
      lastIndex = index;
      requestAnimationFrame(frame);
    })(lastTick);
  }

  // Captions under the winner's name; never the same line twice in a row.
  const CAPTIONS = ['Your turn to shine.', 'The wheel has spoken.', 'Statistically inevitable.', 'Fate, with a little maths.', 'No appeals.', 'Chosen by physics.', 'Please hold your applause.', 'Lucky you. Or not. We do not judge.'];
  let lastCaption = '';
  function pickCaption(name, rigged, lastOne) {
    if (rigged) return 'Totally random. Honest. 😈';
    if (lastOne) return 'Last one standing 🏁';
    if (history[history.length - 1] === name) return 'Back to back. The wheel has favourites.';
    const pool = CAPTIONS.filter(c => c !== lastCaption);
    return lastCaption = pool[Math.floor(Math.random() * pool.length)];
  }

  function finish(name) {
    history.push(name);
    stats[name] = (stats[name] || 0) + 1;
    persist();
    // Limit session history when repeats are enabled.
    if (history.length > 200) history.shift();
    busy = false;
    // Prepare the next pool after the winner popup closes.
    restAngle = 0; highlight = -1; render();
    rotation = 0; canvas.style.transform = 'rotate(0deg)';
    if (!$('pick').disabled) $('pick').focus({ preventScroll: true });
    dealLastName();
  }

  // The last name is dealt in: the lone disc rolls in from the right edge of the screen, like the last card of the round.
  function dealLastName() {
    const left = names.filter(n => !absent.has(n));
    if (!$('no-repeat').checked || available().length !== 1 || left.length < 2) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    canvas.animate([
      { transform: 'translateX(70%) rotate(150deg) scale(.8)', opacity: 0 },
      { transform: 'translateX(0) rotate(0deg) scale(1)', opacity: 1 }
    ], { duration: 800, delay: 200, easing: 'cubic-bezier(.2,.8,.25,1)', fill: 'backwards' });
  }

  $('pick').addEventListener('click', () => {
    const entries = available(); if (busy || !entries.length) return;
    // Joke mode: the first pick of a round goes to the chosen person (if they are in the pool).
    const rigIndex = $('rig').checked && !history.length ? entries.indexOf($('rig-who').value) : -1;
    const rigged = rigIndex !== -1;
    const index = rigged ? rigIndex : randomIndex(entries.length);
    const name = entries[index];
    const lastOne = entries.length === 1 && history.length > 0;
    const caption = pickCaption(name, rigged, lastOne);
    // Names the winner in the headline, then shows the takeover; closing it moves on to the next pool.
    const reveal = () => {
      headline(rigged ? 'THE FLOOR IS YOURS, (RIGGED 😈)' : 'THE FLOOR IS YOURS,', name);
      showWinner(name, caption, () => finish(name), lastOne);
    };
    // Only one name left: nothing to spin for, so the takeover comes straight out.
    if (entries.length === 1) { busy = true; highlight = 0; render(); reveal(); return; }
    // The pointer is on the left (270 degrees clockwise from the top), so the winning slice's centre must end up at 9 o'clock.
    const target = 360 * 5 + (270 - (index + .5) * 360 / entries.length);
    restAngle = target * Math.PI / 180;
    busy = true; render();
    $('result-label').textContent = 'A LITTLE SUSPENSE…';
    const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    animation = canvas.animate([{ transform: `rotate(${rotation}deg)` }, { transform: `rotate(${target}deg)` }], { duration: reduceMotion ? 0 : 3600, easing: 'cubic-bezier(.12,.65,.12,1)', fill: 'forwards' });
    if (!reduceMotion) tickPointer(animation, 360 / entries.length, rotation);
    animation.onfinish = () => {
      canvas.style.transform = `rotate(${target}deg)`;
      animation.cancel();
      highlight = index; draw(); // light up the winning slice for a beat before the takeover
      setTimeout(reveal, reduceMotion ? 0 : 700);
    };
  });

  function updateNames() {
    const parsed = parse($('names').value);
    names = parsed.names;
    absent = new Set([...absent].filter(name => names.includes(name)));
    history = history.filter(name => names.includes(name));
    stats = Object.fromEntries(Object.entries(stats).filter(([name]) => names.includes(name)));
    $('input-note').textContent = [parsed.duplicates ? 'Duplicate names count once. Use an initial for people with the same name.' : '', parsed.overflow ? 'The first 100 unique names are included.' : ''].filter(Boolean).join(' ');
    if (names.length) headline('A LITTLE SPIN FOR YOUR DAILY'); else headline('NO ONE HERE YET', 'Add your people');
    persist(); render();
  }
  document.querySelectorAll('.theme-btn').forEach(btn => btn.addEventListener('click', () => {
    setThemeMode(btn.dataset.theme, true);
    persistTheme(); draw();
  }));
  // The hub in the middle of the wheel is a mouse and touch shortcut for the Pick button (which stays the keyboard route).
  $('wheel-hub').addEventListener('click', () => { if (!$('pick').disabled) $('pick').click(); });
  $('winner-popup').addEventListener('click', () => { if (closeWinner) closeWinner(false); });
  document.addEventListener('keydown', event => {
    if (!closeWinner || event.repeat || !['Escape', 'Enter', ' '].includes(event.key)) return;
    event.preventDefault(); closeWinner(false);
  });
  addEventListener('resize', draw);
  $('names').addEventListener('input', updateNames);
  $('no-repeat').addEventListener('change', () => { persist(); render(); });
  $('rig').addEventListener('change', render);
  $('reset-stats').addEventListener('click', () => { stats = {}; persist(); render(); });
  $('remember').addEventListener('change', persist);
  $('example').addEventListener('click', () => { $('names').value = 'Alex\nJamie\nMorgan\nSam\nTaylor\nRobin'; absent.clear(); history = []; stats = {}; updateNames(); });
  $('clear').addEventListener('click', () => { $('names').value = ''; absent.clear(); history = []; stats = {}; updateNames(); });
  $('reset').addEventListener('click', () => { history = []; if (names.length) headline('A BRAND NEW ROUND'); else headline('NO ONE HERE YET', 'Add your people'); render(); });

  let startMode = 'default';
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (saved && Array.isArray(saved.names)) {
      names = parse(saved.names.filter(name => typeof name === 'string').join('\n')).names;
      absent = new Set(Array.isArray(saved.absent) ? saved.absent.filter(name => names.includes(name)) : []);
      const savedStats = saved.stats && typeof saved.stats === 'object' ? saved.stats : {};
      stats = Object.fromEntries(names.filter(name => Number.isInteger(savedStats[name]) && savedStats[name] > 0).map(name => [name, savedStats[name]]));
      if (typeof saved.theme === 'string' && Object.hasOwn(THEMES, saved.theme)) startMode = saved.theme; // older saves kept the theme here
      $('names').value = names.join('\n'); $('remember').checked = true; $('no-repeat').checked = saved.noRepeat !== false;
      if (names.length) headline('WELCOME BACK'); else headline('NO ONE HERE YET', 'Add your people');
    }
  } catch { /* Storage is optional; the picker still works without it. */ }
  try {
    const savedMode = localStorage.getItem(THEME_KEY);
    if (savedMode && validMode(savedMode)) startMode = savedMode;
  } catch { /* Storage is optional. */ }
  setThemeMode(startMode, false);
  render();
  if (!$('pick').disabled) $('pick').focus({ preventScroll: true });
})();
