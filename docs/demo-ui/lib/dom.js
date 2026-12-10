// Small DOM helpers. Nothing here uses innerHTML with data, so config text,
// recordings and backend responses can never inject markup into the page.

export function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value);
    else if (key === 'href' || key === 'src') node.setAttribute(key, safeUrl(value));
    else node.setAttribute(key, value === true ? '' : String(value));
  }
  append(node, children);
  return node;
}

export function append(node, children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

// Only http(s), mailto and relative links. Anything else (javascript:, data:) becomes "#".
export function safeUrl(url) {
  const s = String(url ?? '').trim();
  if (!s) return '#';
  if (/^(https?:|mailto:)/i.test(s)) return s;
  if (/^[a-z][a-z0-9+.-]*:/i.test(s) || s.startsWith('//')) return '#';
  return s;
}

export function isExternal(url) {
  return /^https?:/i.test(String(url || '')) && !String(url).startsWith(location.origin);
}

export function link(label, href, cls) {
  const ext = isExternal(href);
  return h('a', { class: cls, href, target: ext ? '_blank' : null, rel: ext ? 'noopener' : null }, label);
}

// Inline: **bold**, *italic*, `code`, [label](https://url)
export function inline(text) {
  const frag = document.createDocumentFragment();
  const re = /(\*\*[^*]+\*\*|\*[^*\s][^*]*\*|`[^`]+`|\[[^\]]+\]\([^)\s]+\))/g;
  let last = 0;
  for (const m of String(text ?? '').matchAll(re)) {
    if (m.index > last) frag.append(text.slice(last, m.index));
    const tok = m[0];
    if (tok.startsWith('**')) frag.append(h('b', {}, tok.slice(2, -2)));
    else if (tok.startsWith('*')) frag.append(h('i', {}, tok.slice(1, -1)));
    else if (tok.startsWith('`')) frag.append(h('code', {}, tok.slice(1, -1)));
    else {
      const [, label, href] = tok.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/);
      frag.append(link(label, href));
    }
    last = m.index + tok.length;
  }
  if (last < String(text ?? '').length) frag.append(String(text).slice(last));
  return frag;
}

// Paragraphs and "- " / "1. " lists, with inline formatting. Enough for model answers.
export function markdown(text) {
  const root = h('div', { class: 'du-answer' });
  const lines = String(text ?? '').replace(/\r/g, '').split('\n');
  let list = null;
  let para = [];
  const flush = () => { if (para.length) { root.append(h('p', {}, inline(para.join(' ')))); para = []; } };
  for (const raw of lines) {
    const line = raw.trim();
    const bullet = line.match(/^[-*]\s+(.*)$/);
    const num = line.match(/^\d+[.)]\s+(.*)$/);
    if (bullet || num) {
      flush();
      const tag = bullet ? 'ul' : 'ol';
      if (!list || list.tagName.toLowerCase() !== tag) { list = h(tag); root.append(list); }
      list.append(h('li', {}, inline((bullet || num)[1])));
    } else if (!line) {
      flush(); list = null;
    } else {
      list = null; para.push(line);
    }
  }
  flush();
  return root;
}

export function get(obj, path) {
  if (!path) return obj;
  return String(path).split('.').reduce((o, k) => (o === null || o === undefined ? undefined : o[k]), obj);
}

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* fall through */ }
  const area = h('textarea', { style: 'position:fixed;opacity:0' });
  area.value = text;
  document.body.append(area);
  area.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  area.remove();
  return ok;
}

export function seconds(ms) { return `${Math.round(ms / 1000)} s`; }
