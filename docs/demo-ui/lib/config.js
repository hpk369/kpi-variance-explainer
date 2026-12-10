// Loading, defaults and checks for demo.config.json.
// The config is the only thing a demo writes; everything on the page comes from it.

const SECRET_KEY = /(api[_-]?key|secret|token|password|passwd|bearer|authorization|private[_-]?key|client[_-]?secret)/i;
const SECRET_VALUE = /(sk-ant-[A-Za-z0-9_-]{8,}|sk-proj-[A-Za-z0-9_-]{8,}|\bsk-[A-Za-z0-9]{24,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|\bAKIA[0-9A-Z]{16}\b|xox[abpr]-[A-Za-z0-9-]{10,}|\bhf_[A-Za-z0-9]{24,}|-----BEGIN [A-Z ]*PRIVATE KEY)/;

export const MODES = ['live', 'replay', 'sim'];

// Where the config comes from, in order: an inline <script type="application/json" id="demo-config">,
// ?config=<relative path> (same site only), the data-config attribute on <body>, then demo.config.json.
export async function loadConfig() {
  const inline = document.getElementById('demo-config');
  if (inline && inline.textContent.trim()) return { config: JSON.parse(inline.textContent), base: location.href };
  const param = new URLSearchParams(location.search).get('config');
  let path = document.body.dataset.config || 'demo.config.json';
  if (param) {
    if (/^[a-z][a-z0-9+.-]*:|^\/\/|\.\./i.test(param)) throw new Error('?config= only accepts a path inside this site.');
    path = param;
  }
  const url = new URL(path, location.href);
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`Couldn't load ${path} (HTTP ${res.status}).`);
  return { config: await res.json(), base: url.href };
}

// Anything that looks like a credential. Keys belong in the backend's environment, never here.
export function findSecrets(value, path = 'config', out = []) {
  if (Array.isArray(value)) value.forEach((v, i) => findSecrets(v, `${path}[${i}]`, out));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (SECRET_KEY.test(k) && v !== null && v !== '' && typeof v !== 'object' && typeof v !== 'boolean') out.push(`${path}.${k}`);
      findSecrets(v, `${path}.${k}`, out);
    }
  } else if (typeof value === 'string' && SECRET_VALUE.test(value)) out.push(path);
  return out;
}

const isPlaceholder = (s) => !s || /^REPLACE/i.test(String(s));

// The bar, back link and footer link to the portfolio, as its own pages do.
export function siteDefaults(site = {}, links = {}) {
  return {
    home: site.home || links.portfolio || 'https://portfolio.inkandinfra.com/',
    owner: site.owner || 'Harsh Keshruwala',
    location: site.location ?? 'Windsor, Ontario',
    nav: site.nav || [{ label: 'Work', href: '#work' }, { label: 'About', href: '#about' }, { label: 'Blogs', href: '#notes' }, { label: 'Contact', href: '#contact' }],
    cta: site.cta === null ? null : (site.cta || { label: 'Résumé', href: 'docs/resume.pdf' }),
    back: site.back || { label: '← All projects', href: '#work' },
  };
}

export function normalize(raw, base) {
  const errors = [];
  const c = structuredClone(raw || {});
  const p = c.project || {};
  if (!p.name) errors.push('project.name is required.');
  if (!p.pitch) errors.push('project.pitch is required: one plain-English sentence.');
  if (!p.notice) errors.push('project.notice is required: say what is fictional, synthetic, simulated or recorded.');

  const modes = c.modes || {};
  const live = modes.live || null;
  if (live) {
    live.stage = live.stage || (live.endpoint ? 'api' : live.module ? 'custom' : 'embed');
    if (!['embed', 'api', 'custom'].includes(live.stage)) errors.push(`modes.live.stage must be embed, api or custom (got "${live.stage}").`);
    live.wakeMs = live.wakeMs ?? 45000;
    live.timeoutMs = live.timeoutMs ?? (live.stage === 'api' ? 20000 : 8000);
    live.cooldownMs = live.cooldownMs ?? 2500;
    live.method = (live.method || 'POST').toUpperCase();
    if (live.health && typeof live.health === 'string') live.health = { url: live.health };
    if (live.health) live.health.timeoutMs = live.health.timeoutMs ?? 5000;
    if (live.headers && Object.keys(live.headers).some((k) => SECRET_KEY.test(k))) errors.push('modes.live.headers must not carry credentials.');
  }
  // A custom live stage can carry its own backend address in "url"; a placeholder there means "not connected yet".
  const target = live && (live.stage === 'api' ? live.endpoint : live.stage === 'custom' ? ('url' in live ? live.url : live.module) : live.url);
  const examples = (c.examples || []).map((ex, i) => ({ id: ex.id || `example-${i + 1}`, kind: 'normal', explain: [], ...ex }));
  const recordings = examples.filter((ex) => ex.recording).length + (modes.replay?.recordings?.length || 0);

  const available = [];
  if (live && !isPlaceholder(target)) available.push('live');
  if (recordings) available.push('replay');
  if (modes.sim?.module) available.push('sim');
  if (!available.length) errors.push('Nothing to show: add modes.live, a recording on an example, or modes.sim.');
  if (examples.length && examples.length < 2) errors.push('Give at least 2 examples (3 is best) so a visitor can try it in one click.');

  let first = modes.default && available.includes(modes.default) ? modes.default : available[0];
  return {
    errors,
    config: {
      version: c.version || 1,
      look: c.look === 'mono' ? 'mono' : 'bw',
      appearance: ['auto', 'light'].includes(c.appearance) ? c.appearance : 'dark',   // the portfolio is dark
      background: c.background === 'none' ? 'none' : 'dither',
      layout: c.layout === 'detailed' ? 'detailed' : 'focus',   // focus: the demo gets the room
      site: siteDefaults(c.site, p.links),
      base,
      project: { stack: [], links: {}, nav: [], ...p },
      intro: c.intro || {},
      examples,
      modes: { ...modes, available, first, live, liveConnected: available.includes('live') },
      how: c.how || [],
      happened: c.happened || [],
      artifacts: c.artifacts || [],
      footer: c.footer || p.notice || '',
      labels: { stage: 'Try it', ...(c.labels || {}) },
    },
  };
}

// Paths in the config are relative to the config file, wherever the page is.
export function resolve(config, path) {
  return new URL(path, config.base).href;
}
