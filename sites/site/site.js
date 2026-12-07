// gammapdf.com — the little behaviour the page needs. No dependencies.
//  - the mobile menu button
//  - "Download for <this OS>" on the primary buttons, and the visitor's card
//    marked in the download section
//  - a plain button if the Microsoft Store badge cannot load
//  - the front page's headline word, typed, rendered and handwritten in turn
//  - the front page's clips: a still until one comes near, then the animation
//  - copy buttons on code blocks
//  - on the front page, the latest release (version, per-OS asset links) and the
//    star count (api.github.com; every element keeps a working fallback link)
//  - on the pricing page, "Coming soon" for a plan Gamma Cloud does not sell
//    right now (one call to its /api/plans; a failure leaves the page as written)
//  - on a documentation page, the section being read marked in its
//    "On this page" list
(() => {
  const REPO = 'tim4431/Gamma';
  const STORE = 'https://apps.microsoft.com/detail/9N8WGWR2J2MV';
  const TESTFLIGHT = 'https://testflight.apple.com/join/nTmSHDx6';

  // Menu
  const menu = document.querySelector('.top__menu');
  const nav = document.getElementById('nav');
  menu?.addEventListener('click', () => {
    const open = nav.classList.toggle('nav--open');
    menu.setAttribute('aria-expanded', String(open));
  });
  const closeMenu = () => { nav?.classList.remove('nav--open'); menu?.setAttribute('aria-expanded', 'false'); };
  nav?.addEventListener('click', e => { if (e.target.closest('a')) closeMenu(); });
  // Escape, a click elsewhere, or focus leaving the header closes it too.
  addEventListener('keydown', e => {
    if (e.key === 'Escape' && nav?.classList.contains('nav--open')) { closeMenu(); menu.focus(); }
  });
  addEventListener('click', e => { if (!e.target.closest('.top')) closeMenu(); });
  document.querySelector('.top')?.addEventListener('focusout', e => {
    if (e.relatedTarget && !e.relatedTarget.closest('.top')) closeMenu();
  });

  // OS detection — the "platform" hints first, the user agent as a fallback.
  // An iPhone has no build: it keeps the plain "Download" that goes to the
  // download section, and is ruled out first because it says "like Mac OS X".
  // An iPad's Safari says it is a Mac; its touch points give it away. Android
  // says it is Linux ("Linux; Android", platform "Linux aarch64"), so it is
  // asked about before those.
  const ua = navigator.userAgent;
  const platform = (navigator.userAgentData?.platform || navigator.platform || '').toLowerCase();
  const mac = /mac/.test(platform) || /Mac OS X/.test(ua);
  const os = /iPhone|iPod/.test(ua) ? null
    : /iPad/.test(ua) || (mac && navigator.maxTouchPoints > 1) ? 'ipad'
    : /android/.test(platform) || /Android/.test(ua) ? 'android'
    : /win/.test(platform) || /Windows/.test(ua) ? 'windows'
    : mac ? 'macos'
    : /linux/.test(platform) || /Linux/.test(ua) ? 'linux'
    : null;
  const label = { windows: 'Download for Windows', macos: 'Download for macOS', linux: 'Download for Linux', ipad: 'Get the iPad beta', android: 'Download for Android' };
  const name = () => document.querySelectorAll('[data-download-label]').forEach(el => { el.textContent = label[os]; });
  // Android is named only once a release carries its APK (below): until
  // then the buttons stay the plain "Download" that goes to the section.
  if (os && os !== 'android') name();
  if (os) {
    const fixed = { windows: STORE, ipad: TESTFLIGHT }[os];
    if (fixed) document.querySelectorAll('[data-download]').forEach(a => { a.href = fixed; });
    document.querySelector(`.dl__card[data-os="${os}"]`)?.classList.add('dl__card--mine');
  }

  // The Store badge is the one external image; fall back to a plain button
  // when it can't load (offline, blocked).
  const badge = document.querySelector('[data-store-badge]');
  const badgeFailed = () => badge.closest('.dl__card')?.classList.add('store--failed');
  if (badge) {
    badge.addEventListener('error', badgeFailed);
    if (badge.complete && badge.naturalWidth === 0) badgeFailed();
  }

  // The headline's word, written the ways Gamma's notes take it: "papers"
  // typed; "books" typed as $\text{books}$ and rendered as LaTeX; "documents"
  // typed as `documents` and rendered as code; "notes" handwritten. Each is
  // deleted before the next. The line's room glides to what is written, so
  // the line stays centred. Without script, or once reduced motion is asked
  // for, it is "papers.", which is all a screen reader is told. It rests
  // while the heading is out of view or the tab hidden.
  const typer = document.querySelector('[data-typer]');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  if (typer && !reduced.matches) {
    const el = (tag, className, ...kids) => { const e = document.createElement(tag); e.className = className; e.append(...kids); return e; };
    const still = typer.textContent;
    const said = el('span', 'sr-only', still);
    const word = el('span', 'typer__word', still.slice(0, -1));
    const box = el('span', 'typer__in', word, el('span', 'typer__caret'), '.');
    typer.before(said);
    typer.setAttribute('aria-hidden', 'true');
    typer.replaceChildren(box);
    document.fonts.load('1em KaTeX_Main').catch(() => {});

    // The room follows what is written, from wherever it is now.
    const fit = (ms = 160) => {
      const from = typer.getBoundingClientRect().width, to = box.getBoundingClientRect().width;
      typer.getAnimations().forEach(a => a.cancel());
      typer.style.width = `${to / parseFloat(getComputedStyle(typer).fontSize)}em`;
      typer.animate({ width: [`${from}px`, `${to}px`] }, { duration: ms, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)' });
    };
    let seen = true, wake = () => {};
    new IntersectionObserver(([e]) => { seen = e.isIntersecting; wake(); }).observe(typer);
    document.addEventListener('visibilitychange', () => wake());
    const pause = async ms => {
      await new Promise(r => setTimeout(r, ms));
      while (!seen || document.hidden) await new Promise(r => { wake = r; });
      if (reduced.matches) throw new Error('reduced motion');
    };
    const show = (...kids) => { word.className = 'typer__word'; word.replaceChildren(...kids); };
    const pill = node => { show(node); word.classList.add('typer__word--code'); };
    const mode = (name, on) => typer.classList.toggle(`typer--${name}`, on);
    const hold = async () => { mode('busy', false); await pause(2200); mode('busy', true); };

    // Keys at a typist's uneven pace (a key every `pace` to 2.6 × `pace`
    // ms); Backspace quicker.
    const type = async (text, paint = show, pace = 50) => {
      for (let i = 1; i <= text.length; i++) { paint(text.slice(0, i)); fit(); await pause(pace * (1 + Math.random() * 1.6)); }
    };
    const backspace = async () => {
      for (let s = word.textContent; s;) { s = s.slice(0, -1); show(s); fit(); await pause(45); }
    };
    // Raw LaTeX reads as code with its brackets coloured; Markdown is plain
    // text until its closing backtick makes it code.
    const tex = s => show(el('span', 'typer__tex', ...s.split(/([{}])/).filter(Boolean).map(p => /^[{}]$/.test(p) ? el('span', 'typer__bk', p) : p)));
    const code = (...kids) => el('span', 'typer__mono', ...kids);
    const md = s => (/^`.+`$/.test(s) ? pill(code(el('span', 'typer__tick', '`'), s.slice(1, -1), el('span', 'typer__tick', '`'))) : show(s));
    // Typed, then rendered: the source gives way to what it makes.
    const render = (node, paint = show) => {
      paint(node);
      fit(320);
      node.animate({ opacity: [0, 1], filter: ['blur(4px)', 'none'] }, { duration: 320, easing: 'ease-out' });
    };
    // A rendered word goes whole: chosen, then deleted.
    const cut = async () => {
      mode('chosen', true);
      await pause(420);
      mode('chosen', false);
      show();
      fit(220);
      await pause(380);
    };

    // Handwriting: the strokes drawn in turn at an even pace, a nib at the
    // pen's point; then a faint eraser scrubs across from the left, and the
    // ink it meets fades away: its trail, drawn the same way in a mask, is
    // cut out of the strokes.
    // The eraser's way: down and up across the word, 22 apart, turning just
    // inside its top and bottom. A trail a little wider than the eraser
    // clears the corners between its turns.
    const RUB = 'M0 16C11 16 11 72 22 72C33 72 33 16 44 16C55 16 55 72 66 72C77 72 77 16 88 16C99 16 99 72 110 72C121 72 121 16 132 16C143 16 143 72 154 72C165 72 165 16 176 16C187 16 187 72 198 72C209 72 209 16 220 16';
    // The ink fades over FADE ms in RUBS even steps from the moment the
    // eraser meets it: the trail is laid RUBS times, each a little behind
    // the one before, the first taking 1/RUBS of the ink, the next
    // 1/(RUBS - 1) of what is left, and so on, the last all that remains.
    const RUBS = 8, FADE = 320;
    const INK = '<svg class="typer__ink" viewBox="2 0 210 80">'
      + '<mask id="typer-rub" maskUnits="userSpaceOnUse" x="-30" y="-30" width="280" height="140">'
      + '<rect x="-30" y="-30" width="280" height="140" fill="white"/>'
      + Array.from({ length: RUBS }, (_, j) => `<path class="typer__rub" pathLength="1" stroke-opacity="${1 / (RUBS - j)}" d="${RUB}"/>`).join('')
      + '</mask><g mask="url(#typer-rub)">'
      // One stroke in a hand's order: n (lead-in, leg, arch, leg), up to the
      // top of the o and round it anticlockwise, out of its top into the t
      // (up, then down), the e's loop anticlockwise, the s; the t crossed last.
      + '<path class="typer__stroke" pathLength="1" d="M4 66C8 50 12 36 17 32C19 46 19 64 18 80C19 62 26 36 39 34C50 33 50 50 49 62C48 72 50 80 57 78C63 70 70 44 84 36C88 34 91 36 93 39C89 34 78 34 74 44C70 56 72 76 84 79C96 81 101 66 99 54C98 45 96 41 93 39C97 38 103 38 108 36C112 32 116 20 118 8C116 30 113 56 114 72C115 82 124 82 133 72C142 63 160 58 162 46C163 36 152 33 145 40C136 49 135 70 146 78C156 84 168 76 175 66C180 58 185 46 192 36C198 44 188 52 196 60C204 68 208 78 196 81C188 83 182 80 178 74"/>'
      + '<path class="typer__stroke" pathLength="1" d="M104 33C112 32 122 30 131 29"/>'
      + '</g><circle class="typer__nib" r="4.5"/><circle class="typer__eraser" r="23"/></svg>';
    // step(t) each frame, t the ms since the start, ending on t = ms.
    const frames = (ms, step) => new Promise(resolve => {
      const start = performance.now();
      const frame = now => {
        const t = Math.min(ms, now - start);
        step(t);
        if (t < ms) requestAnimationFrame(frame); else resolve();
      };
      requestAnimationFrame(frame);
    });
    const ease = k => (1 - Math.cos(Math.PI * Math.min(1, Math.max(0, k)))) / 2;
    const put = (tip, at) => {
      tip.style.opacity = at ? 1 : 0;
      if (at) { tip.setAttribute('cx', at.x); tip.setAttribute('cy', at.y); }
    };
    // The paths drawn in turn at an even pace, `tip` at the point.
    const trace = (paths, tip, ms) => {
      const lengths = paths.map(p => p.getTotalLength()), total = lengths.reduce((a, b) => a + b);
      return frames(ms, t => {
        let left = ease(t / ms) * total, at = null;
        paths.forEach((p, i) => {
          const drawn = Math.max(0, Math.min(lengths[i], left));
          p.style.strokeDashoffset = 1 - drawn / lengths[i];
          if (left > 0 && left < lengths[i]) at = p.getPointAtLength(drawn);
          left -= lengths[i];
        });
        put(tip, at);
      });
    };
    const write = async () => {
      mode('pen', true);
      const sheet = document.createElement('span');
      sheet.innerHTML = INK;
      const ink = sheet.firstElementChild;
      show(ink);
      fit(300);
      await pause(320);
      await trace([...ink.querySelectorAll('.typer__stroke')], ink.querySelector('.typer__nib'), 1300);
      return ink;
    };
    // Each trail runs the eraser's course, later by its share of FADE.
    const rubOut = async (ink, ms = 1000) => {
      const trails = [...ink.querySelectorAll('.typer__rub')], eraser = ink.querySelector('.typer__eraser');
      const length = trails[0].getTotalLength(), lag = FADE / (RUBS - 1);
      await frames(ms + FADE, t => {
        trails.forEach((p, j) => { p.style.strokeDashoffset = 1 - ease((t - j * lag) / ms); });
        put(eraser, t < ms && trails[0].getPointAtLength(ease(t / ms) * length));
      });
      show();
      fit(220);
      mode('pen', false);
      await pause(300);
    };

    (async () => {
      mode('busy', true);
      for (;;) {
        await hold();
        await backspace();
        await pause(300);
        await type('$\\text{books}$', tex, 26);
        await pause(380);
        render(el('span', 'typer__math', 'books'));
        await hold();
        await cut();
        await type('`documents`', md);
        await pause(380);
        render(code('documents'), pill);
        await hold();
        await cut();
        const ink = await write();
        await hold();
        await rubOut(ink);
        await type('papers');
      }
    })().catch(() => {
      // Reduced motion asked for (or anything unforeseen): the plain headline back.
      said.remove();
      typer.removeAttribute('aria-hidden');
      typer.getAnimations().forEach(a => a.cancel());
      typer.removeAttribute('style');
      typer.className = 'typer';
      typer.replaceChildren(still);
    });
  }

  // Clips: the still until one comes near, so a visit that stops at the top
  // never fetches them. Under reduced motion the <source> keeps the still,
  // and a clip that fails to load goes back to it.
  const clips = new IntersectionObserver(entries => entries.forEach(({ isIntersecting, target }) => {
    if (!isIntersecting) return;
    clips.unobserve(target);
    const still = target.src;
    target.addEventListener('error', () => { target.src = still; }, { once: true });
    target.src = target.dataset.clip;
  }), { rootMargin: '200px' });
  document.querySelectorAll('img[data-clip]').forEach(img => clips.observe(img));

  // Copy buttons
  document.querySelectorAll('[data-copy]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const text = btn.parentElement.querySelector('code')?.textContent ?? '';
      try {
        await navigator.clipboard.writeText(text);
        btn.textContent = 'Copied';
      } catch {
        btn.textContent = 'Select and copy';
      }
      setTimeout(() => { btn.textContent = 'Copy'; }, 1600);
    });
  });

  // Latest release + stars. Silent on any failure (rate limit, offline).
  const fmt = n => n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(n);
  const assetFor = (release, test) => release?.assets?.find(a => test(a.name))?.browser_download_url;
  if (document.querySelector('[data-version], [data-asset], [data-download]')) {
    fetch(`https://api.github.com/repos/${REPO}/releases?per_page=30`, { headers: { Accept: 'application/vnd.github+json' } })
      .then(r => (r.ok ? r.json() : Promise.reject(r.status)))
      .then(releases => {
        const published = releases.filter(r => !r.draft && !r.prerelease);
        const desktop = published.find(r => /^v\d/.test(r.tag_name));
        if (desktop) {
          // The space comes with the version: without one the line reads "Latest release."
          document.querySelectorAll('[data-version]').forEach(el => { el.textContent = ` ${desktop.tag_name}`; });
          document.querySelectorAll('[data-version-link]').forEach(a => { a.href = desktop.html_url; });
          const links = {
            exe: assetFor(desktop, n => /\.exe$/i.test(n)),
            dmg: assetFor(desktop, n => /\.dmg$/i.test(n) && !/arm64/i.test(n)) || assetFor(desktop, n => /\.dmg$/i.test(n)),
            deb: assetFor(desktop, n => /\.deb$/i.test(n)),
          };
          for (const [kind, url] of Object.entries(links)) {
            if (url) document.querySelectorAll(`[data-asset="${kind}"]`).forEach(a => { a.href = url; });
          }
          const mine = { macos: links.dmg, linux: links.deb }[os];
          if (mine) document.querySelectorAll('[data-download]').forEach(a => { a.href = mine; });
        }
        // The Connector zip rides on the desktop release; older ones had their own extension-v* release.
        const zip = published.map(r => assetFor(r, n => /^gamma-connector-.*\.zip$/i.test(n))).find(Boolean);
        if (zip) document.querySelectorAll('[data-asset="extension"]').forEach(a => { a.href = zip; });
        // The Android APK rides on the release too, when that release's build
        // was signed; the newest release that carries one.
        const apk = published.map(r => assetFor(r, n => /\.apk$/i.test(n))).find(Boolean);
        if (apk) {
          document.querySelectorAll('[data-asset="apk"]').forEach(a => { a.href = apk; });
          if (os === 'android') {
            name();
            document.querySelectorAll('[data-download]').forEach(a => { a.href = apk; });
          }
        }
      })
      .catch(() => {});
  }
  const stars = document.querySelectorAll('[data-stars]');
  if (stars.length) {
    fetch(`https://api.github.com/repos/${REPO}`, { headers: { Accept: 'application/vnd.github+json' } })
      .then(r => (r.ok ? r.json() : Promise.reject(r.status)))
      .then(repo => {
        const n = repo.stargazers_count;
        if (!Number.isFinite(n)) throw n;
        stars.forEach(el => { el.textContent = fmt(n); el.hidden = false; });
      })
      .catch(() => stars.forEach(el => el.remove())); // its empty place would stay
  }

  // "On this page": the last heading above the sticky header's foot is the
  // section being read; at the very bottom, the last one, which may be too
  // short ever to reach the top.
  const toc = document.querySelector('.doctoc');
  if (toc) {
    const links = new Map([...toc.querySelectorAll('li > a')].map(a => [decodeURIComponent(a.hash.slice(1)), a]));
    const heads = [...document.querySelectorAll('.docs__main :is(h2, h3)[id]')].filter(h => links.has(h.id));
    let marked = null, queued = false;
    const mark = () => {
      queued = false;
      let at = null;
      for (const h of heads) { if (h.getBoundingClientRect().top <= 96) at = h; else break; }
      if (innerHeight + scrollY >= document.documentElement.scrollHeight - 2) at = heads.at(-1) ?? at;
      const link = at && links.get(at.id);
      if (link === marked) return;
      marked?.removeAttribute('aria-current');
      link?.setAttribute('aria-current', 'location');
      marked = link;
    };
    addEventListener('scroll', () => { if (!queued) { queued = true; requestAnimationFrame(mark); } }, { passive: true });
    mark();
  }

  // Plans on sale: the account server says which paid plans can be bought now.
  const choose = document.querySelectorAll('[data-plan]');
  if (choose.length) {
    fetch('https://account.gammapdf.com/api/plans')
      .then(r => (r.ok ? r.json() : Promise.reject(r.status)))
      .then(d => choose.forEach(a => {
        if (d.plans?.[a.dataset.plan]?.on_sale !== false) return;
        const soon = document.createElement('span');
        soon.className = 'btn btn--ghost';
        soon.setAttribute('aria-disabled', 'true');
        soon.textContent = 'Coming soon';
        a.replaceWith(soon);
      }))
      .catch(() => {});
  }
})();

// A page's pictures carry no size, so the browser's own jump to #anchor can
// land above the heading once they have loaded: jump again when they have.
// At once, whatever scroll-behavior says: a visitor from /download is not
// shown the whole front page going past.
if (location.hash.length > 1) {
  addEventListener('load', () => {
    try { document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView({ behavior: 'instant' }); } catch {}
  });
}
