// demo-ui v1.2.0 · builds a whole demo page from demo.config.json, out of the portfolio's own elements.
//
//   <body data-config="demo.config.json"> <div id="demo"></div>
//   <script type="module" src="demo-ui/demo-ui.js"></script>
//
// URL switches for previews and tests: ?mode=live|replay|sim  ?look=bw|mono
// ?appearance=dark|light  ?config=<path inside this site>  ?debug=1 (show config warnings)
import { h, append, inline, link, isExternal, seconds } from './lib/dom.js';
import { loadConfig, normalize, findSecrets, resolve } from './lib/config.js';
import { probe } from './lib/probe.js';
import { Player, recordingLabel } from './lib/replay.js';
import { embed, api, custom } from './lib/stages.js';

export const VERSION = '1.2.0';
const MODE_NAME = { live: 'Live', replay: 'Recorded', sim: 'Simulation' };
const ACTION = { embed: 'Copy prompt', api: 'Run', custom: 'Run', replay: 'Play recording', sim: 'Run' };

class DemoPage {
  constructor(root, config, warnings, secrets) {
    this.root = root;
    this.c = config;
    this.warnings = warnings;
    this.secrets = secrets;
    this.mode = null;
    this.stage = null;
    this.example = null;
    this.token = 0;
  }

  // ---------- focus layout (default): a slim header, examples in a rail, the demo gets the room ----------
  buildFocus() {
    const { project: p, intro, examples, site } = this.c;
    const dither = document.documentElement.dataset.look === 'bw' && this.c.background !== 'none';
    document.title = `${p.name} · live demo`;
    const links = p.links || {};
    const home = site.home;
    const ext = { target: '_blank', rel: 'noopener' };
    this.makeStageParts();

    const asks = h('ul', {}, examples.map((ex) => this.exampleButton(ex)));
    const howHref = links.blog || links.readme;
    this.root.replaceChildren();
    append(this.root, [
      dither ? h('div', { class: 'bg', 'data-bg': true, 'aria-hidden': 'true' }) : null,
      h('a', { class: 'skip', href: '#stage' }, 'Skip to the demo'),
      this.secrets.length ? h('div', { class: 'du-guard', role: 'alert' }, 'This config contains what looks like a key or token, so live mode is off. Keys belong in the backend’s environment, never in the page.') : null,
      h('header', { class: 'wrap wrap--wide bar' }, h('nav', { class: 'bar__inner', 'aria-label': 'Main' },
        h('a', { class: 'bar__mark', href: home, 'aria-label': `${site.owner}, home` }, 'hk', h('span', {}, '.')),
        h('div', { class: 'bar__links' }, site.nav.map((n) => h('a', { href: new URL(n.href, home).href }, n.label))),
        site.cta ? h('a', { class: 'btn btn--solid btn--small bar__cta', href: new URL(site.cta.href, home).href }, site.cta.label) : null)),
      h('main', { id: 'main', class: 'wrap wrap--wide' },
        this.warnings.length ? h('div', { class: 'du-msg du-msg--warn', style: 'margin-top:16px', role: 'status' },
          h('div', {}, h('b', {}, 'Config check: '), this.warnings.join(' '))) : null,
        h('article', { class: 'project project--focus' },
          h('div', { class: 'du-fhead' },
            h('div', { class: 'du-fhead__text' },
              h('div', { class: 'du-fhead__row' },
                h('a', { class: 'back', href: new URL(site.back.href, home).href }, site.back.label),
                h('span', { class: 'label' }, intro.eyebrow || { live: 'Live demo', replay: 'Replay demo', sim: 'Interactive demo' }[this.c.modes.first] || 'Demo'),
                this.statusEl),
              h('h1', { 'data-decrypt': true }, p.name),
              h('p', { class: 'du-pitch' }, p.pitch),
              p.notice ? h('p', { class: 'du-fnotice' }, inline(p.notice)) : null),
            h('div', { class: 'du-fhead__links' },
              howHref ? h('a', { class: 'btn btn--small', href: howHref, ...(isExternal(howHref) ? ext : {}) }, 'How it works ', arrowSvg()) : null,
              links.source ? h('a', { class: 'btn btn--small', href: links.source, ...ext }, githubSvg(), ' Source ', arrowSvg()) : null,
              links.video ? h('a', { class: 'btn btn--small', href: links.video, ...ext }, 'Video ', arrowSvg()) : null)),
          h('div', { class: 'du-work' },
            examples.length ? h('aside', { class: 'du-rail asks', 'aria-label': 'Examples' },
              h('p', { class: 'label' }, this.c.labels.examples || (examples.every((e) => e.prompt) ? 'Questions to try' : 'Try it')),
              intro.text ? h('p', { class: 'du-hint du-rail__intro' }, inline(intro.text)) : null,
              asks,
              intro.hint ? h('p', { class: 'du-hint du-rail__after' }, inline(intro.hint)) : null) : null,
            h('section', { class: 'project__try', id: 'stage', 'aria-label': 'Demo' },
              h('div', { class: 'du-stage__bar' }, this.titleEl, this.honestEl, this.metaEl,
                h('div', { class: 'du-stage__tools' }, this.openEl, this.modesEl)),
              this.noteEl,
              this.bodyEl),
            h('div', { class: 'du-happened' }, h('p', { class: 'label' }, 'What just happened'), this.happenedEl)))),
      h('footer', { class: 'wrap wrap--wide foot' },
        h('span', {}, site.owner, site.location ? ` · ${site.location}` : ''),
        h('span', {}, inline(this.c.footer),
          dither ? [' · Dither background ported from React Bits · ', link('notices', new URL('THIRD_PARTY_NOTICES.md', import.meta.url).href)] : null))]);
    this.finishBuild();
  }

  makeStageParts() {
    this.statusEl = h('span', { class: 'status status--wait' }, 'Starting');
    this.honestEl = h('span', { class: 'du-honest du-status du-status--wait' });
    this.metaEl = h('span', { class: 'du-stage__meta' });
    this.modesEl = h('div', { class: 'du-modes', role: 'group', 'aria-label': 'Demo mode' });
    this.openEl = h('span');
    this.noteEl = h('div', { class: 'du-stage__note', 'aria-live': 'polite' });
    this.bodyEl = h('div', { class: 'du-stage__body' });
    this.wakeEl = h('div', { class: 'du-wake', hidden: true });
    this.titleEl = h('strong');
    this.exampleEls = new Map();
    this.happenedEl = h('ol');
  }

  exampleButton(ex) {
    const btn = h('button', { class: 'du-ask du-ex', type: 'button', 'aria-pressed': 'false', onclick: () => this.pick(ex) },
      h('span', { class: 'du-ask__label' }, ex.label),
      ex.prompt ? h('code', {}, ex.prompt) : null,
      h('span', { class: 'du-ask__row' },
        ex.expect ? h('span', {}, ex.expect) : null,
        ex.kind === 'break' ? h('span', { class: 'du-break' }, 'Try to break it') : null,
        h('span', { class: 'du-ask__action' })));
    this.exampleEls.set(ex.id, btn);
    return h('li', {}, btn);
  }

  finishBuild() {
    this.bodyEl.append(this.wakeEl);
    this.setHappened(null);
    for (const m of this.c.modes.available) {
      const name = this.c.modes[m]?.name || MODE_NAME[m];
      this.modesEl.append(h('button', { class: 'du-btn', type: 'button', 'data-mode': m, 'aria-pressed': 'false', onclick: () => this.start(m, { user: true }) }, name));
    }
    if (this.c.modes.available.length < 2) this.modesEl.hidden = true;
    decorate(this.root);
  }

  // ---------- detailed layout (v1.1): the full project card ----------
  build() {
    if (this.c.layout !== 'detailed') { this.buildFocus(); return; }
    const { project: p, intro, examples, how, artifacts, site } = this.c;
    const dither = document.documentElement.dataset.look === 'bw' && this.c.background !== 'none';
    document.title = `${p.name} · live demo`;
    const links = p.links || {};
    const home = site.home;
    const ext = { target: '_blank', rel: 'noopener' };
    const arrow = () => svg('<path d="M7 17L17 7M9 7h8v8"/>', true);

    this.makeStageParts();
    const asks = h('ul', {}, examples.map((ex) => this.exampleButton(ex)));

    const facts = [['Proves', p.proves], ['Built with', p.stack.join(' · ')], ...(p.facts || []).map((f) => [f.label, f.value])].filter(([, v]) => v);
    const sourceBtn = links.source ? h('a', { class: 'btn btn--small', href: links.source, ...ext },
      svg('<path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/>', false, '0 0 16 16'),
      ' Source on GitHub ', arrow()) : null;

    this.root.replaceChildren();
    append(this.root, [
      dither ? h('div', { class: 'bg', 'data-bg': true, 'aria-hidden': 'true' }) : null,
      h('a', { class: 'skip', href: '#main' }, 'Skip to content'),
      this.secrets.length ? h('div', { class: 'du-guard', role: 'alert' }, 'This config contains what looks like a key or token, so live mode is off. Keys belong in the backend’s environment, never in the page.') : null,
      h('header', { class: 'wrap bar' }, h('nav', { class: 'bar__inner', 'aria-label': 'Main' },
        h('a', { class: 'bar__mark', href: home, 'aria-label': `${site.owner}, home` }, 'hk', h('span', {}, '.')),
        h('div', { class: 'bar__links' }, site.nav.map((n) => h('a', { href: new URL(n.href, home).href }, n.label))),
        site.cta ? h('a', { class: 'btn btn--solid btn--small bar__cta', href: new URL(site.cta.href, home).href }, site.cta.label) : null)),
      h('main', { id: 'main', class: 'wrap' },
        h('a', { class: 'back', href: new URL(site.back.href, home).href }, site.back.label),
        this.warnings.length ? h('div', { class: 'du-msg du-msg--warn', style: 'margin-top:16px', role: 'status' },
          h('div', {}, h('b', {}, 'Config check: '), this.warnings.join(' '))) : null,
        h('article', { class: 'project' },
          h('div', { class: 'project__info' },
            h('div', { class: 'du-info-top' },
              h('div', { class: 'du-head-row' }, h('span', { class: 'label' }, intro.eyebrow || { live: 'Live demo', replay: 'Replay demo', sim: 'Interactive demo' }[this.c.modes.first] || 'Demo'), this.statusEl),
              h('h1', { 'data-decrypt': true }, p.name),
              h('p', { class: 'du-pitch' }, p.pitch),
              intro.text ? h('p', { class: 'du-intro' }, inline(intro.text)) : null,
              h('p', { class: 'du-notice' }, inline(p.notice || '')),
              examples.length ? h('div', { class: 'asks' },
                h('p', { class: 'label' }, this.c.labels.examples || (examples.every((e) => e.prompt) ? 'Questions to try' : 'Try it')),
                intro.hint ? h('p', { class: 'du-hint' }, inline(intro.hint)) : null,
                asks) : null),
            h('div', { class: 'du-info-more' },
              facts.length ? h('dl', { class: 'facts' }, facts.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, inline(v))])) : null,
              how.length ? h('div', { class: 'du-how' }, h('p', { class: 'label', style: 'margin:0 0 10px' }, 'How it works'),
                h('ol', {}, how.map((s) => h('li', {}, inline(s))))) : null,
              artifacts.length ? h('div', {}, h('p', { class: 'label', style: 'margin:0 0 10px' }, 'Customer artifacts'),
                h('ul', { class: 'artifacts' }, artifacts.map((a) => h('li', {}, h('a', { href: a.href, title: a.note || null, ...(isExternal(a.href) ? ext : {}) }, `${a.label}${isExternal(a.href) ? ' ↗' : ''}`))))) : null,
              (sourceBtn || links.readme || links.video) ? h('div', { class: 'project__links' },
                sourceBtn,
                links.readme ? h('a', { class: 'btn btn--small', href: links.readme, ...ext }, 'README') : null,
                links.video ? h('a', { class: 'btn btn--small', href: links.video, ...ext }, 'Watch the video') : null) : null)),
          h('section', { class: 'project__try', id: 'stage', 'aria-label': 'Demo' },
            h('div', { class: 'du-stage__bar' }, this.titleEl, this.honestEl, this.metaEl,
              h('div', { class: 'du-stage__tools' }, this.openEl, this.modesEl)),
            this.noteEl,
            this.bodyEl,
            h('div', { class: 'du-happened' }, h('p', { class: 'label' }, 'What just happened'), this.happenedEl)))),
      h('footer', { class: 'wrap foot' },
        h('span', {}, site.owner, site.location ? ` · ${site.location}` : ''),
        h('span', {}, inline(this.c.footer),
          dither ? [' · Dither background ported from React Bits · ', link('notices', new URL('THIRD_PARTY_NOTICES.md', import.meta.url).href)] : null))]);
    this.finishBuild();
  }

  setHappened(ex) {
    const lines = (ex && ex.explain && ex.explain.length ? ex.explain : this.c.happened);
    this.happenedEl.replaceChildren(...(lines.length ? lines : ['Pick an example to see the demo work.']).map((s) => h('li', {}, inline(s))));
  }

  note(text, tone, action) {
    if (!text) { this.noteEl.replaceChildren(); return; }
    const msg = h('div', { class: `du-msg${tone === 'warn' ? ' du-msg--warn' : ''}` }, h('span', {}, inline(text)));
    if (action) msg.append(h('button', { class: 'du-btn', type: 'button', onclick: action.fn }, action.label));
    this.noteEl.replaceChildren(msg);
  }

  // kind: live | rec | sim | wait. The pill by the title says the mode in one word, as on the
  // portfolio; the line by the stage title carries the full honesty label.
  status(kind, text) {
    const pill = { live: ['live', 'Live'], sim: ['sim', 'Simulated'], rec: ['static', 'Recorded'], wait: ['wait', text] }[kind] || ['static', text];
    this.statusEl.className = `status status--${pill[0]}`;
    this.statusEl.textContent = pill[1];
    this.honestEl.className = `du-honest du-status du-status--${kind}`;
    this.honestEl.textContent = text;
    this.honestEl.title = text;
  }

  ctx(mode) {
    return {
      config: this.c,
      mode,
      resolve: (path) => resolve(this.c, path),
      note: (t, tone, action) => this.note(t, tone, action),
      clearNote: () => this.note(''),
      ended: (ex) => this.setHappened(ex || this.example),
      fallback: (reason, ex) => this.fallback(reason, ex),
      setStatus: (kind, text) => this.status(kind, text),
      example: () => this.example,
    };
  }

  // ---------- modes ----------
  async start(mode, opts = {}) {
    const token = ++this.token;
    this.stage?.destroy?.();
    this.stage = null;
    this.player = null;
    this.pending = null;
    this.mode = mode;
    for (const b of this.modesEl.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
    for (const [id, btn] of this.exampleEls) {
      const ex = this.c.examples.find((e) => e.id === id);
      let action = mode === 'live' ? ACTION[this.c.modes.live.stage] : ACTION[mode];
      if (mode === 'live' && this.c.modes.live.stage === 'embed' && !ex.prompt) action = 'Show me how';
      const usable = mode !== 'replay' || ex.recording;
      btn.querySelector('.du-ask__action').textContent = usable ? action : 'Live only';
      btn.disabled = !usable;
    }
    for (const node of [...this.bodyEl.children]) if (node !== this.wakeEl) node.remove();
    this.wakeEl.hidden = true;
    this.openEl.replaceChildren();
    this.metaEl.textContent = '';
    if (!opts.keepNote) this.note('');

    try {
      if (mode === 'live') await this.startLive(token);
      else if (mode === 'replay') await this.startReplay(token, opts.example || this.example);
      else if (mode === 'sim') await this.startSim(token);
    } catch (err) {
      if (token !== this.token) return;
      console.error(err);
      if (mode === 'live') this.fallback("The live demo couldn't start", opts.example);
      else this.note(`${err.message}`, 'warn');
    }
    if (opts.example && mode !== 'replay' && token === this.token) this.stage?.onExample(opts.example);
  }

  async startLive(token) {
    const live = this.c.modes.live;
    this.titleEl.textContent = live.title || (live.stage === 'embed' ? 'Live demo' : 'Ask the live demo');
    this.status('live', live.badge || 'Live · no sign-in');
    if (live.limits) this.metaEl.textContent = live.limits;
    if (live.stage === 'embed' && live.openInNewTab !== false) this.openEl.append(h('a', { class: 'du-btn', href: live.url, target: '_blank', rel: 'noopener' }, 'Open in a new tab ↗'));

    // Mount first so a sleeping host starts waking while we check on it.
    const ctx = this.ctx('live');
    this.stage = live.stage === 'embed' ? embed(this.bodyEl, ctx) : live.stage === 'api' ? api(this.bodyEl, ctx) : await custom(this.bodyEl, ctx, live.module);
    if (token !== this.token) return;

    const startedAt = Date.now();
    let first = await probe(live);
    if (token !== this.token) return;
    if (first.state === 'up') return;
    if (first.state === 'down') { this.fallback(live.downText || "The live demo isn't answering right now"); return; }

    // Waking: show progress, poll, and give up after wakeMs.
    const time = h('span', { class: 'du-wake__time' }, '0 s');
    const canReplay = this.c.modes.available.includes('replay');
    this.wakeEl.replaceChildren();
    append(this.wakeEl, [h('span', { class: 'du-spinner' }), h('h4', {}, 'Waking up the live demo'),
      h('p', {}, live.wakeText || 'It sleeps when nobody is using it, so the first visit takes a little longer. It is starting now.'), time,
      canReplay ? h('button', { class: 'btn btn--small', type: 'button', onclick: () => this.start('replay', { user: true }) }, 'Watch a recorded run instead') : null]);
    this.wakeEl.hidden = false;
    this.status('wait', 'Starting');
    while (token === this.token) {
      await new Promise((r) => setTimeout(r, 3000));
      if (token !== this.token) return;
      const elapsed = Date.now() - startedAt;
      time.textContent = seconds(elapsed);
      const next = await probe(live);
      if (token !== this.token) return;
      if (next.state === 'up') {
        this.wakeEl.hidden = true;
        this.status('live', live.badge || 'Live · no sign-in');
        if (this.pending) { const ex = this.pending; this.pending = null; this.note(''); this.stage?.onExample(ex); }
        return;
      }
      if (next.state === 'down' || elapsed > live.wakeMs) { this.fallback(`The live demo didn't wake up within ${seconds(live.wakeMs)}`); return; }
    }
  }

  async startReplay(token, preferred) {
    const ex = (preferred && preferred.recording) ? preferred : this.c.examples.find((e) => e.recording);
    const path = ex ? ex.recording : this.c.modes.replay?.recordings?.[0];
    this.titleEl.textContent = this.c.modes.replay?.title || 'Recorded run';
    this.status('rec', 'Recorded run');
    const host = h('div');
    this.bodyEl.append(host);
    const output = this.c.modes.replay?.output || this.c.modes.live?.output;
    this.player = new Player(host, { output, speed: this.c.modes.replay?.speed, autoplay: this.c.modes.replay?.autoplay !== false, onEnd: () => this.setHappened(ex) });
    this.stage = this.player;
    const rec = await this.player.load(resolve(this.c, path));
    if (token !== this.token) return;
    this.status('rec', recordingLabel(rec));
    if (ex) this.mark(ex);
  }

  async startSim(token) {
    const sim = this.c.modes.sim;
    this.titleEl.textContent = sim.title || 'Simulation';
    this.status('sim', sim.label || 'Simulation · runs in your browser');
    this.stage = await custom(this.bodyEl, this.ctx('sim'), sim.module);
    if (token !== this.token) this.stage.destroy();
  }

  fallback(reason, ex) {
    const avail = this.c.modes.available;
    const retry = avail.includes('live') ? { label: 'Try live again', fn: () => this.start('live', { user: true }) } : null;
    if (avail.includes('replay')) {
      const target = (ex && ex.recording) ? ex : null;
      this.start('replay', { example: target, keepNote: true }).then(() => {
        const date = this.player?.rec?.recorded_at;
        this.note(`${reason}, so this is a recorded run${date ? ` from ${date}` : ''}.`, 'warn', retry);
      });
    } else if (avail.includes('sim')) {
      this.start('sim', { keepNote: true }).then(() => this.note(`${reason}, so this is the in-browser simulation.`, 'warn', retry));
    } else {
      const live = this.c.modes.live;
      this.stage?.destroy?.();
      this.stage = null;
      this.status('wait', 'Unavailable');
      this.note('');
      this.wakeEl.replaceChildren();
      append(this.wakeEl, [h('h4', {}, `${reason}.`),
        h('p', {}, 'It may be restarting or over its daily limit. The source code and README explain how it works in the meantime.'),
        h('div', { class: 'du-form__row', style: 'justify-content:center' },
          retry ? h('button', { class: 'btn btn--small', type: 'button', onclick: retry.fn }, retry.label) : null,
          live?.url && live.stage === 'embed' ? h('a', { class: 'btn btn--demo btn--small', href: live.url, target: '_blank', rel: 'noopener' }, 'Open it directly ↗') : null)]);
      this.wakeEl.hidden = false;
    }
  }

  mark(ex) {
    this.example = ex;
    for (const [id, btn] of this.exampleEls) btn.setAttribute('aria-pressed', String(id === ex.id));
  }

  pick(ex) {
    this.mark(ex);
    this.setHappened(ex);
    const stageTop = document.getElementById('stage').getBoundingClientRect().top;
    if (stageTop > window.innerHeight * 0.6 || stageTop < -200) document.getElementById('stage').scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (this.mode === 'replay') { if (ex.recording) this.start('replay', { example: ex, user: true }); return; }
    if (this.mode === 'live' && !this.wakeEl.hidden) {
      this.pending = ex;
      this.note(`"${ex.label}" will run as soon as the live demo is awake.`);
      return;
    }
    this.stage?.onExample(ex);
  }
}

// Inline SVG icons from fixed strings (never from config data).
function svg(paths, stroke, viewBox = '0 0 24 24') {
  const el = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  el.setAttribute('aria-hidden', 'true');
  el.setAttribute('width', '14');
  el.setAttribute('height', '14');
  el.setAttribute('viewBox', viewBox);
  el.setAttribute('fill', stroke ? 'none' : 'currentColor');
  if (stroke) { el.setAttribute('stroke', 'currentColor'); el.setAttribute('stroke-width', '2'); }
  el.innerHTML = paths;
  return el;
}

// The portfolio's page effects: the dither background and the headline that resolves from
// scrambled characters once (site.js), so a demo page feels like the rest of the site.
function arrowSvg() { return svg('<path d="M7 17L17 7M9 7h8v8"/>', true); }
function githubSvg() {
  return svg('<path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/>', false, '0 0 16 16');
}

function decorate(root) {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const bg = root.querySelector('[data-bg]');
  if (bg && document.documentElement.dataset.scheme === 'dark' && document.createElement('canvas').getContext('webgl2')) {
    const mount = () => window.HK?.mountDither?.(bg, {
      waveColor: [0.05, 0.05, 0.05], backgroundColor: 'transparent', colorNum: 4, pixelSize: 2, waveSpeed: 0.03,
      waveFrequency: 3, waveAmplitude: 0.3, mouseRadius: 0.6, mouseEffect: 'erase', clickRipple: false, intro: true,
    });
    if (window.HK?.mountDither) mount();
    else document.head.append(h('script', { src: new URL('vendor/dither.js', import.meta.url).href, onload: mount }));
  }
  if (reduce) return;
  const GLYPHS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#%&*+=?/<>';
  root.querySelectorAll('[data-decrypt]').forEach((el) => {
    const text = el.textContent;
    el.setAttribute('aria-label', text);
    const glyphs = [];
    el.replaceChildren(...text.split(/(\s+)/).filter(Boolean).map((part) => {
      if (/^\s+$/.test(part)) return document.createTextNode(part);
      return h('span', { class: 'dc-word', 'aria-hidden': 'true' }, [...part].map((ch) => {
        const glyph = h('span', { class: 'dc-glyph' }, ch);
        glyphs.push({ el: glyph, ch });
        return h('span', { class: 'dc-cell' }, h('span', { class: 'dc-ghost' }, ch), glyph);
      }));
    }));
    const startAt = performance.now();
    const step = (now) => {
      const done = Math.floor(glyphs.length * Math.min(1, (now - startAt) / 1100));
      glyphs.forEach((g, i) => { g.el.textContent = i < done ? g.ch : GLYPHS[Math.floor(Math.random() * GLYPHS.length)]; });
      if (done < glyphs.length) requestAnimationFrame(step);
      else { el.textContent = text; el.removeAttribute('aria-label'); }
    };
    requestAnimationFrame(step);
  });
}

function applyLook(config) {
  const q = new URLSearchParams(location.search);
  const look = ['bw', 'mono'].includes(q.get('look')) ? q.get('look') : config.look;
  const appearance = ['dark', 'light', 'auto'].includes(q.get('appearance')) ? q.get('appearance') : config.appearance;
  const html = document.documentElement;
  html.dataset.look = look;
  const media = matchMedia('(prefers-color-scheme: light)');
  const set = () => { html.dataset.scheme = appearance === 'auto' ? (media.matches ? 'light' : 'dark') : appearance; };
  set();
  if (appearance === 'auto') media.addEventListener('change', set);
}

export async function mount(root = document.getElementById('demo')) {
  document.body.classList.add('du');
  if (!root) { root = h('div', { id: 'demo' }); document.body.append(root); }
  root.replaceChildren(h('div', { class: 'du-boot' }, 'Loading the demo…'));
  let loaded;
  try { loaded = await loadConfig(); } catch (err) {
    root.replaceChildren(h('div', { class: 'du-wrap du-boot' }, h('div', { class: 'du-msg du-msg--warn' }, `This demo's config couldn't be read: ${err.message}`)));
    throw err;
  }
  const { config, errors } = normalize(loaded.config, loaded.base);
  const secrets = findSecrets(loaded.config);
  if (secrets.length) {
    console.error('demo-ui: these config fields look like credentials; live mode is off:', secrets);
    config.modes.available = config.modes.available.filter((m) => m !== 'live');
    if (config.modes.first === 'live') config.modes.first = config.modes.available[0];
  }
  for (const e of errors) console.warn(`demo-ui config: ${e}`);
  applyLook(config);
  const q = new URLSearchParams(location.search);
  const debug = q.get('debug') === '1' || ['localhost', '127.0.0.1', ''].includes(location.hostname);
  const page = new DemoPage(root, config, debug ? errors : [], secrets);
  page.build();
  const forced = q.get('mode');
  const first = forced && config.modes.available.includes(forced) ? forced : config.modes.first;
  if (first) page.start(first);
  else page.note('Nothing to show yet: this demo has no live backend, recording or simulation configured.', 'warn');
  window.demoUI = page; // handy in the console
  return page;
}

// Starts by itself unless the page sets window.DEMO_UI_MANUAL = true and calls mount() later.
if (!window.DEMO_UI_MANUAL) {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => mount());
  else mount();
}
