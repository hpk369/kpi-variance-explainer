// Turns a JSON response (live or recorded) into result blocks, driven by the config's
// "output" list. Each block reads one field ("from", a dotted path; "" is the whole response).
//
//   { "type": "answer",    "from": "answer" }                    markdown-ish text
//   { "type": "badge",     "from": "verdict", "tones": { "Approved": "good", "Refused": "bad" } }
//   { "type": "metrics",   "from": "metrics" }                   [{label, value}] or {label: value}
//   { "type": "citations", "from": "sources" }                   [{title, section, snippet, href}]
//   { "type": "table",     "from": "rows", "columns": [{ "key": "id", "label": "ID" }] }
//   { "type": "list",      "from": "steps" }                     array of strings
//   { "type": "kv",        "from": "deal" }                      object as a two-column list
//   { "type": "json",      "from": "", "collapsed": true }       raw JSON, for engineers
import { h, get, markdown, inline, link } from './dom.js';

const fmt = (v) => (typeof v === 'number' ? v.toLocaleString(undefined, { maximumFractionDigits: 4 }) : v === null || v === undefined ? '—' : String(v));

const BLOCKS = {
  answer: (v) => markdown(v),
  text: (v) => h('p', { class: 'du-answer' }, String(v)),
  badge: (v, b) => h('span', { class: 'du-badge', 'data-tone': (b.tones || {})[v] || b.tone || null }, String(v)),
  metrics: (v) => {
    const items = Array.isArray(v) ? v : Object.entries(v).map(([label, value]) => ({ label, value }));
    return h('div', { class: 'du-metrics' }, items.map((m) => h('div', { class: 'du-metric' }, h('b', {}, fmt(m.value) + (m.unit || '')), h('span', {}, m.label))));
  },
  citations: (v) => h('ol', { class: 'du-cites' }, (Array.isArray(v) ? v : [v]).map((c) => h('li', {},
    h('b', {}, c.href ? link(c.title || c.source || 'Source', c.href) : (c.title || c.source || 'Source'), c.section ? ` · ${c.section}` : ''),
    h('span', {}, inline(c.snippet || c.text || ''))))),
  table: (v, b) => {
    const rows = Array.isArray(v) ? v : [];
    const cols = b.columns || Object.keys(rows[0] || {}).map((key) => ({ key, label: key }));
    return h('div', { class: 'du-table-wrap' }, h('table', { class: 'du-table' },
      h('thead', {}, h('tr', {}, cols.map((c) => h('th', { scope: 'col' }, c.label || c.key)))),
      h('tbody', {}, rows.slice(0, b.limit || 50).map((r) => h('tr', {}, cols.map((c) => h('td', {}, fmt(get(r, c.key)))))))));
  },
  list: (v) => h('ul', { class: 'du-answer' }, (Array.isArray(v) ? v : [v]).map((s) => h('li', {}, inline(String(s))))),
  kv: (v) => h('dl', { class: 'du-step__body' }, Object.entries(v || {}).flatMap(([k, val]) => [h('dt', {}, k), h('dd', {}, fmt(typeof val === 'object' ? JSON.stringify(val) : val))])),
  json: (v) => h('pre', { class: 'du-json' }, JSON.stringify(v, null, 2)),
};

export function renderOutput(spec, data) {
  const out = [];
  const blocks = spec && spec.length ? spec : [{ type: 'json', from: '' }];
  for (const b of blocks) {
    const value = get(data, b.from || '');
    if (value === undefined || value === null || value === '') continue;
    const make = BLOCKS[b.type] || BLOCKS.json;
    let node;
    try { node = make(value, b); } catch { node = BLOCKS.json(value); }
    if (b.type === 'json' && b.collapsed !== false) node = h('details', { class: 'du-details' }, h('summary', {}, b.label || 'Raw response'), node);
    else if (b.label) node = h('div', {}, h('div', { class: 'du-label du-block-label' }, b.label), node);
    out.push(node);
  }
  return out;
}
