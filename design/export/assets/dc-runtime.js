/*
 * Hook Factory — mini runtime for the exported design pages.
 * Renders the <template id="dc-tpl"> markup with the page's logic class:
 * {{holes}}, <sc-for>, <sc-if>, <dc-import>, onClick / onMouseMove handlers,
 * setState with DOM morphing (so CSS transitions and typed input survive).
 * No dependencies. Design reference only, not the production app.
 */
(function () {
  'use strict';

  class DCLogic {
    constructor(props) { this.props = props || {}; this.state = {}; }
    setState(patch) {
      const p = typeof patch === 'function' ? patch(this.state, this.props) : patch;
      this.state = Object.assign({}, this.state, p);
      this._schedule();
    }
    forceUpdate() { this._schedule(); }
    renderVals() { return {}; }
    _schedule() {
      if (this._queued) return;
      this._queued = true;
      Promise.resolve().then(() => { this._queued = false; if (this._host) this._render(); });
    }
    _render() {
      this._importSeq = 0;
      const vals = this.renderVals() || {};
      const frag = document.createDocumentFragment();
      renderChildren(this._tpl, vals, frag, this);
      morphChildren(this._host, frag);
      attachImports(this._host, this);
    }
  }

  const HOLE_ONLY = /^\s*\{\{\s*([^}]+?)\s*\}\}\s*$/;
  const HOLE = /\{\{\s*([^}]+?)\s*\}\}/g;

  function lookup(path, scope) {
    path = path.trim();
    if (path === 'true') return true;
    if (path === 'false') return false;
    if (path === 'null') return null;
    if (/^-?\d+(\.\d+)?$/.test(path)) return Number(path);
    if (/^(['"]).*\1$/.test(path)) return path.slice(1, -1);
    let v = scope;
    for (const k of path.split('.')) { if (v == null) return undefined; v = v[k]; }
    return v;
  }

  function interp(str, scope) {
    const m = str.match(HOLE_ONLY);
    if (m) return lookup(m[1], scope);
    if (str.indexOf('{{') < 0) return str;
    return str.replace(HOLE, (_, p) => { const v = lookup(p, scope); return v == null ? '' : String(v); });
  }

  const camel = (s) => s.replace(/-([a-z])/g, (_, c) => c.toUpperCase());

  function renderChildren(parent, scope, out, owner) {
    for (const node of parent.childNodes) renderNode(node, scope, out, owner);
  }

  function renderNode(node, scope, out, owner) {
    if (node.nodeType === 3) { out.appendChild(document.createTextNode(interp(node.data, scope))); return; }
    if (node.nodeType !== 1) return;
    const tag = node.localName;
    if (tag === 'helmet') return;
    if (tag === 'sc-if') {
      if (interp(node.getAttribute('value') || '', scope)) renderChildren(node, scope, out, owner);
      return;
    }
    if (tag === 'sc-for') {
      const list = interp(node.getAttribute('list') || '', scope) || [];
      const as = node.getAttribute('as') || 'item';
      list.forEach((item, i) => {
        const s = Object.assign({}, scope, { [as]: item, $index: i });
        renderChildren(node, s, out, owner);
      });
      return;
    }
    if (tag === 'dc-import') {
      const host = document.createElement('dc-host');
      host.style.display = 'contents';
      const props = {};
      for (const a of node.attributes) {
        if (a.name === 'name' || a.name.startsWith('hint-')) continue;
        props[camel(a.name)] = interp(a.value, scope);
      }
      owner._importSeq = (owner._importSeq || 0) + 1;
      host.setAttribute('data-name', node.getAttribute('name'));
      host.setAttribute('data-key', String(owner._importSeq));
      host._props = props;
      out.appendChild(host);
      return;
    }
    const el = document.createElementNS(node.namespaceURI, tag);
    for (const a of node.attributes) {
      if (a.name.startsWith('hint-')) continue;
      if (/^on[a-z]+$/i.test(a.name)) {
        const fn = interp(a.value, scope);
        if (typeof fn === 'function') addHandler(el, a.name.slice(2).toLowerCase(), fn);
        continue;
      }
      const v = interp(a.value, scope);
      if (v == null || v === false) continue;
      el.setAttribute(a.name, v === true ? '' : String(v));
    }
    renderChildren(node.localName === 'template' ? node.content : node, scope, el, owner);
    out.appendChild(el);
  }

  function addHandler(el, evt, fn) {
    el._dch = el._dch || {};
    el._dch[evt] = fn;
    ensureListener(el, evt);
  }
  function ensureListener(el, evt) {
    el._dcreg = el._dcreg || {};
    if (el._dcreg[evt]) return;
    el._dcreg[evt] = true;
    el.addEventListener(evt, (e) => { const f = el._dch && el._dch[evt]; if (f) f(e); });
  }

  function morphNode(o, n) {
    if (o.nodeType !== n.nodeType || (o.nodeType === 1 && o.localName !== n.localName)) { o.replaceWith(n); return; }
    if (o.nodeType === 3) { if (o.data !== n.data) o.data = n.data; return; }
    if (o.nodeType !== 1) return;
    for (const a of Array.from(o.attributes)) if (!n.hasAttribute(a.name)) o.removeAttribute(a.name);
    for (const a of n.attributes) if (o.getAttribute(a.name) !== a.value) o.setAttribute(a.name, a.value);
    o._dch = n._dch;
    if (n._dch) for (const evt in n._dch) ensureListener(o, evt);
    if (o.localName === 'dc-host') { o._props = n._props; return; }
    morphChildren(o, n);
  }

  function morphChildren(o, n) {
    const oc = Array.from(o.childNodes), nc = Array.from(n.childNodes);
    nc.forEach((c, i) => { if (i < oc.length) morphNode(oc[i], c); else o.appendChild(c); });
    for (let i = nc.length; i < oc.length; i++) oc[i].remove();
  }

  function attachImports(root, owner) {
    owner._children = owner._children || {};
    for (const host of root.querySelectorAll('dc-host')) {
      const outer = host.parentElement && host.parentElement.closest('dc-host');
      if (outer && outer !== root && root.contains(outer)) continue;
      const key = host.getAttribute('data-key') + ':' + host.getAttribute('data-name');
      let inst = owner._children[key];
      if (!inst) {
        inst = mount(host.getAttribute('data-name'), host, host._props);
        owner._children[key] = inst;
      } else {
        inst.props = host._props;
        inst._host = host;
        inst._render();
      }
    }
  }

  function loadComponent(name) {
    const tpl = document.getElementById(name ? 'dc-tpl-' + name : 'dc-tpl');
    const logic = document.getElementById(name ? 'dc-logic-' + name : 'dc-logic');
    if (!tpl || !logic) throw new Error('Hook Factory runtime: component not found: ' + (name || 'page'));
    const Cls = new Function('DCLogic', logic.textContent + '\n;return Component;')(DCLogic);
    let defaults = {};
    try {
      const raw = JSON.parse(logic.getAttribute('data-props') || '{}');
      for (const k in raw) if (k[0] !== '$' && raw[k] && 'default' in raw[k]) defaults[k] = raw[k].default;
    } catch (e) { /* ignore */ }
    return { tpl: tpl.content, Cls, defaults };
  }

  function mount(name, host, props) {
    const c = loadComponent(name);
    const inst = new c.Cls(Object.assign({}, c.defaults, props || {}));
    inst._tpl = c.tpl;
    inst._host = host;
    inst._render();
    if (typeof inst.componentDidMount === 'function') inst.componentDidMount();
    return inst;
  }

  /*
   * Bridge to the app backend (Next.js route handlers under /api).
   * Screens call HF.api('/api/...') from componentDidMount or handlers and
   * keep their built-in demo data as fallback when the call fails.
   */
  async function api(path, opts) {
    const o = Object.assign({ method: 'GET', headers: {} }, opts || {});
    if (o.body !== undefined && typeof o.body !== 'string') {
      o.body = JSON.stringify(o.body);
      o.headers = Object.assign({ 'Content-Type': 'application/json' }, o.headers);
    }
    o.credentials = 'same-origin';
    const res = await fetch(path, o);
    const text = await res.text();
    const data = text ? JSON.parse(text) : null;
    if (!res.ok) throw Object.assign(new Error((data && data.error) || res.statusText), { status: res.status, data });
    return data;
  }
  // Path params of the clean route, e.g. /tracks/trk_demo01/clips -> { id: 'trk_demo01' }
  function params() {
    const seg = location.pathname.split('/').filter(Boolean);
    if (seg[0] === 'tracks' && seg[1]) return { id: decodeURIComponent(seg[1]) };
    if (seg[0] === 'a' && seg[1]) return { token: decodeURIComponent(seg[1]) };
    return {};
  }
  window.HF = { api, params };

  window.DCLogic = DCLogic;
  document.addEventListener('DOMContentLoaded', () => {
    mount(null, document.getElementById('dc-root'), {});
  });
})();
