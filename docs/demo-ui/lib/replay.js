// Replay player: plays one recording as a timed list of steps, then shows the outcome
// and (if the recording kept the backend's response) the same result blocks live mode shows.
//
// Recording format (CLAUDE.md, "Replay recording format"), with two optional extras:
//   { "id", "title", "source": "recorded" | "synthetic", "recorded_at": "YYYY-MM-DD", "model": "...",
//     "steps": [{ "t_ms": 0, "type": "event", "label": "...", "payload": { "text": "..." } }],
//     "outcome": { "summary": "...", "severity": "P1" },
//     "request":  { ... }      // what was sent (shown to engineers, optional)
//     "response": { ... } }    // the backend's JSON, rendered with the config's "output" blocks
// Step types: event, tool_call, tool_result, message, metric, log, alert.
import { h, inline } from './dom.js';
import { renderOutput } from './render.js';

const SPEEDS = [0.5, 1, 2];
const MAX_FRAME = 100; // a background tab must not jump the replay forward
const TYPE_NAME = { event: 'event', tool_call: 'tool call', tool_result: 'tool result', message: 'message', metric: 'metric', log: 'log', alert: 'alert' };
const ICON = {
  play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z" fill="currentColor"/></svg>',
  pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" fill="currentColor"/></svg>',
};

export function recordingLabel(rec) {
  if (!rec) return 'Recorded run';
  if (rec.source === 'synthetic') return 'Synthetic example · not a real run';
  return ['Recorded run', rec.recorded_at, rec.model].filter(Boolean).join(' · ');
}

function stepBody(payload = {}) {
  const body = h('div', { class: 'du-step__body' });
  const { text, ...rest } = payload || {};
  if (text) body.append(h('p', {}, inline(String(text))));
  const keys = Object.keys(rest);
  if (keys.length) {
    body.append(h('dl', {}, keys.flatMap((k) => [h('dt', {}, k), h('dd', {}, typeof rest[k] === 'object' ? JSON.stringify(rest[k]) : String(rest[k]))])));
  }
  return body;
}

export class Player {
  constructor(root, { output, onEnd, autoplay = true, speed = 1 } = {}) {
    this.root = root;
    this.output = output;
    this.onEnd = onEnd;
    this.autoplay = autoplay;
    this.speed = SPEEDS.includes(speed) ? speed : 1;
    this.t = 0;
    this.playing = false;
    this.raf = 0;
  }

  async load(url) {
    const res = await fetch(url, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`Couldn't load the recording (HTTP ${res.status}).`);
    this.rec = await res.json();
    this.build();
    if (this.autoplay && this.steps.length) this.play(); else this.finishIfEmpty();
    return this.rec;
  }

  build() {
    const rec = this.rec;
    const steps = (rec.steps || []).slice().sort((a, b) => a.t_ms - b.t_ms);
    this.total = rec.duration_ms || (steps.length ? steps[steps.length - 1].t_ms + 1200 : 0);
    this.btn = h('button', { class: 'du-btn', type: 'button', 'aria-label': 'Play', onclick: () => (this.playing ? this.pause() : this.play()) });
    this.speedBtn = h('button', { class: 'du-btn', type: 'button', title: 'Playback speed', onclick: () => this.cycleSpeed() }, `${this.speed}×`);
    const restart = h('button', { class: 'du-btn', type: 'button', onclick: () => this.restart() }, 'Restart');
    const skip = h('button', { class: 'du-btn', type: 'button', onclick: () => this.seek(this.total) }, 'Skip to end');
    this.bar = h('i');
    this.list = h('ol', { class: 'du-player__steps', 'aria-live': 'polite' });
    this.steps = steps.map((s) => {
      const node = h('li', { class: 'du-step', 'data-type': s.type || 'event', hidden: true },
        h('span', { class: 'du-step__t' }, `${(s.t_ms / 1000).toFixed(1)} s`),
        h('div', { class: 'du-step__head' }, h('span', { class: 'du-step__type' }, TYPE_NAME[s.type] || s.type || 'event'), s.label || ''),
        stepBody(s.payload));
      this.list.append(node);
      return { t: s.t_ms, node };
    });
    this.outcome = h('div', { class: 'du-outcome', hidden: true });
    if (rec.outcome?.summary) this.outcome.append(h('b', {}, 'Outcome: '), inline(rec.outcome.summary), rec.outcome.severity ? ` · ${rec.outcome.severity}` : '');
    this.result = h('div', { class: 'du-result', hidden: true });
    const head = h('div', { class: 'du-player__head' }, h('span', { class: 'du-player__title' }, rec.title || 'Recorded run'));
    if (this.steps.length) head.append(this.btn, this.speedBtn, restart, skip);
    this.root.replaceChildren(h('div', { class: 'du-player', tabindex: '-1', onkeydown: (e) => this.key(e) },
      head, this.steps.length ? h('div', { class: 'du-player__progress' }, this.bar) : null, this.list, this.outcome, this.result));
    this.icon();
  }

  icon() {
    this.btn.innerHTML = this.playing ? ICON.pause : ICON.play; // static SVG, no data
    this.btn.append(h('span', {}, this.playing ? 'Pause' : 'Play'));
    this.btn.setAttribute('aria-label', this.playing ? 'Pause' : 'Play');
  }

  key(e) {
    if (e.key === ' ' && e.target.tagName !== 'BUTTON') { e.preventDefault(); this.playing ? this.pause() : this.play(); }
  }

  play() {
    if (this.t >= this.total) this.t = 0;
    this.playing = true;
    this.icon();
    let last = performance.now();
    const tick = (now) => {
      if (!this.playing) return;
      this.t += Math.min(now - last, MAX_FRAME) * this.speed;
      last = now;
      this.draw();
      if (this.t >= this.total) { this.end(); return; }
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  pause() { this.playing = false; cancelAnimationFrame(this.raf); this.icon(); }
  restart() { this.pause(); this.t = 0; this.draw(); this.outcome.hidden = true; this.result.hidden = true; this.play(); }
  seek(t) { this.t = t; this.draw(); if (t >= this.total) this.end(); }
  cycleSpeed() { this.speed = SPEEDS[(SPEEDS.indexOf(this.speed) + 1) % SPEEDS.length]; this.speedBtn.textContent = `${this.speed}×`; }

  draw() {
    let lastShown = null;
    for (const s of this.steps) {
      const show = s.t <= this.t;
      if (show && s.node.hidden) lastShown = s.node;
      s.node.hidden = !show;
    }
    if (lastShown && this.list.scrollHeight > this.list.clientHeight) this.list.scrollTop = this.list.scrollHeight;
    this.bar.style.width = `${Math.min(100, (100 * this.t) / (this.total || 1))}%`;
  }

  end() {
    this.pause();
    this.t = this.total;
    this.draw();
    this.showOutcome();
  }

  finishIfEmpty() { if (!this.steps.length) this.showOutcome(); }

  showOutcome() {
    if (this.outcome.childNodes.length) this.outcome.hidden = false;
    if (this.rec.response !== undefined) {
      this.result.replaceChildren(...renderOutput(this.rec.output || this.output, this.rec.response));
      this.result.hidden = false;
    }
    this.onEnd?.(this.rec);
  }

  destroy() { this.pause(); }
}
