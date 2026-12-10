// The three kinds of live stage. Each one mounts into the stage body and returns
// { onExample(example), destroy() }. The page around it (modes, waking, fallback,
// labels) is handled by demo-ui.js, so a stage only does its own job.
import { h, copyText, seconds } from './dom.js';
import { renderOutput } from './render.js';

// embed: someone else's live app in an iframe (Gradio Space, Copilot Studio, Streamlit).
// The page can't type into another site's iframe, so examples copy their prompt.
export function embed(body, ctx) {
  const live = ctx.config.modes.live;
  const frame = h('iframe', {
    title: live.title || `${ctx.config.project.name} live demo`,
    src: live.url,
    allow: live.allow || 'clipboard-write',
    referrerpolicy: 'strict-origin-when-cross-origin',
    allowfullscreen: live.fullscreen ? true : null,
  });
  body.append(frame);
  return {
    async onExample(ex) {
      if (!ex.prompt) { if (ex.note) ctx.note(ex.note); return; }
      const ok = await copyText(ex.prompt);
      ctx.note(ok ? `Copied "${ex.label}". Paste it into the ${live.inputName || 'chat'} below.` : 'Copy the prompt from the example on the left.');
    },
    destroy() { frame.remove(); },
  };
}

// api: a form built from the config, sent to your backend, with the JSON answer drawn by
// the "output" blocks. The key stays on the server; the page only knows the endpoint.
export function api(body, ctx) {
  const live = ctx.config.modes.live;
  const inputs = live.inputs?.length ? live.inputs : [{ name: 'prompt', type: 'textarea', label: 'Your question', maxLength: 500 }];
  const fields = {};
  let lastRun = 0;
  let current = null;
  let inflight = null;

  const form = h('form', { class: 'du-form', novalidate: true });
  for (const f of inputs) {
    const id = `du-in-${f.name}`;
    let control;
    if (f.type === 'select') control = h('select', { id, name: f.name }, (f.options || []).map((o) => h('option', { value: o.value ?? o }, o.label ?? o)));
    else if (f.type === 'textarea') control = h('textarea', { id, name: f.name, placeholder: f.placeholder, maxlength: f.maxLength || 500, rows: f.rows || 3 });
    else control = h('input', { id, name: f.name, type: f.type === 'number' ? 'number' : 'text', placeholder: f.placeholder, maxlength: f.type === 'number' ? null : f.maxLength || 200, min: f.min, max: f.max, step: f.step });
    if (f.value !== undefined) control.value = f.value;
    const field = h('div', { class: 'du-field' }, h('label', { for: id }, f.label || f.name), control);
    if (f.type !== 'number' && f.type !== 'select') {
      const max = f.maxLength || (f.type === 'textarea' ? 500 : 200);
      const count = h('span', { class: 'du-field__count' }, `0 / ${max}`);
      control.addEventListener('input', () => {
        count.textContent = `${control.value.length} / ${max}`;
        count.toggleAttribute('data-over', control.value.length >= max);
      });
      field.append(count);
    }
    fields[f.name] = control;
    form.append(field);
  }
  const run = h('button', { class: 'btn btn--solid btn--small', type: 'submit' }, live.submitLabel || 'Run');
  form.append(h('div', { class: 'du-form__row' }, run, h('span', { class: 'du-form__hint' }, live.hint || `Answers come from the live backend. Each request is capped and rate limited.`)));
  const result = h('div', { class: 'du-result', 'aria-live': 'polite' });
  body.append(form, result);

  function values() {
    const out = {};
    for (const [name, control] of Object.entries(fields)) out[name] = control.type === 'number' ? Number(control.value) : control.value.trim();
    return out;
  }

  async function send(ex) {
    const vals = values();
    const missing = inputs.find((f) => f.required !== false && f.type !== 'number' && !vals[f.name]);
    if (missing) { ctx.note(`Add ${missing.label || missing.name} first.`, 'warn'); fields[missing.name].focus(); return; }
    const wait = lastRun + live.cooldownMs - Date.now();
    if (wait > 0) { ctx.note(`One request every ${seconds(live.cooldownMs)}, please. Try again in a moment.`, 'warn'); return; }
    lastRun = Date.now();
    ctx.clearNote();
    inflight?.abort();
    const ctl = new AbortController();
    inflight = ctl;
    const timer = setTimeout(() => ctl.abort(), live.timeoutMs);
    run.disabled = true;
    run.textContent = 'Running…';
    result.replaceChildren(h('div', { class: 'du-msg' }, h('span', { class: 'du-spinner', style: 'width:16px;height:16px' }), 'Waiting for the live backend…'));
    try {
      let url = live.endpoint;
      const init = { method: live.method, headers: { Accept: 'application/json', ...(live.headers || {}) }, signal: ctl.signal };
      const payload = { ...(live.extra || {}), ...vals, ...(ex ? { example: ex.id } : {}) };
      if (live.method === 'GET') url += (url.includes('?') ? '&' : '?') + new URLSearchParams(payload);
      else { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(payload); }
      const res = await fetch(url, init);
      if (res.status === 429) { result.replaceChildren(); ctx.fallback('The live demo is at its rate limit right now', ex); return; }
      if (res.status >= 500) { result.replaceChildren(); ctx.fallback(`The live demo returned an error (HTTP ${res.status})`, ex); return; }
      const data = await res.json().catch(() => ({ error: 'The backend did not return JSON.' }));
      if (!res.ok) { result.replaceChildren(h('div', { class: 'du-msg du-msg--warn' }, data.error || data.detail || `The request was refused (HTTP ${res.status}).`)); return; }
      result.replaceChildren(...renderOutput(live.output, data));
      ctx.ended(ex);
    } catch (err) {
      if (inflight !== ctl) return; // replaced by a newer request
      result.replaceChildren();
      ctx.fallback(err.name === 'AbortError' ? `The live demo didn't answer within ${seconds(live.timeoutMs)}` : "The live demo couldn't be reached", ex);
    } finally {
      clearTimeout(timer);
      if (inflight === ctl) { inflight = null; run.disabled = false; run.textContent = live.submitLabel || 'Run'; }
    }
  }

  form.addEventListener('submit', (e) => { e.preventDefault(); send(current); current = null; });
  form.addEventListener('input', () => { current = null; });
  return {
    onExample(ex) {
      const vals = ex.inputs || (ex.prompt ? { [inputs[0].name]: ex.prompt } : {});
      for (const [k, v] of Object.entries(vals)) {
        if (!fields[k]) continue;
        fields[k].value = v;
        fields[k].dispatchEvent(new Event('input', { bubbles: false }));
      }
      current = ex;
      if (live.autorun !== false) { send(ex); current = null; }
    },
    destroy() { inflight?.abort(); },
  };
}

// custom: the demo's own browser code (a simulator, a dashboard, a client-side model).
// The module exports mount(element, ctx) and may return { onExample, destroy }.
export async function custom(body, ctx, modulePath) {
  const mod = await import(ctx.resolve(modulePath));
  if (typeof mod.mount !== 'function') throw new Error(`${modulePath} must export mount(element, ctx).`);
  const api = (await mod.mount(body, { ...ctx, render: (spec, data) => renderOutput(spec, data), h })) || {};
  return { onExample: api.onExample?.bind(api) || (() => {}), destroy: api.destroy?.bind(api) || (() => {}) };
}
