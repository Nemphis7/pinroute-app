// Claude's answer to a question asked in the planner, shown where it was asked: the text Claude saved with show_answer,
// its links, and a box to ask a follow-up, whose answer lands in the same place. Text goes through textContent only.
import { MessageSquare, ExternalLink, Sparkles, ChevronDown } from 'lucide';
import { app, ask, answers, answerKey, waiting, render } from './core.js';
import { h, icon, isEnter } from './dom.js';

// "**bold**" inside a line
const inline = (t) => t.split(/(\*\*[^*]+\*\*)/g).filter(Boolean).map((p) => (/^\*\*[^*]+\*\*$/.test(p) ? h('b', { text: p.slice(2, -2) }) : p));

// Paragraphs at blank lines; lines starting "- " or "* " (or "1. ") gather into a list. A numbered one goes on from the number
// it starts with: with a line of text under each point every point is a list of its own
export function prose(text) {
  const out = [];
  for (const para of String(text || '').trim().split(/\n\s*\n/)) {
    const lines = para.split('\n').map((l) => l.trim()).filter(Boolean);
    let list = null, kind = null;
    for (const l of lines) {
      const m = /^(?:([-*•])|(\d+)[.)])\s+(.*)$/.exec(l);
      if (m) {
        const k = m[1] ? 'ul' : 'ol';
        if (!list || kind !== k) { list = h(k, k === 'ol' ? { start: m[2] } : {}); kind = k; out.push(list); }
        list.append(h('li', {}, inline(m[3])));
      } else {
        list = null;
        out.push(h('p', {}, inline(l.replace(/^#+\s*/, ''))));
      }
    }
  }
  return out;
}

const when = (iso) => { try { return new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' }).format(new Date(iso)); } catch { return ''; } };
const drafts = {};
const opened = new Set();                 // the answers the traveller unfolded: Claude's text is long, the plan is what they work on
const FOLD = 160;                         // a text this short is never folded; a longer one folds only if it really needs more than a few lines

// key: what was asked, as passed to ask(); follow: the options to ask() a follow-up with (poll, done…)
export function answerBlock(key, follow = {}) {
  const a = answers[answerKey(key)];
  if (!a) return null;
  const id = `reply-${answerKey(key).replace(/[^\w-]/g, '_')}`;
  const open = opened.has(key), folds = String(a.answer || '').length > FOLD;
  const send = async () => {
    const t = (drafts[key] || '').trim();
    if (!t) return;
    drafts[key] = '';
    // A message that did not get through gives the traveller their words back
    if ((await ask(key, `${t} (A follow-up to my question in the Got a Plan planner.)`, follow)) === false) { drafts[key] = t; render(); }
  };
  // Once on screen: text that fits in the folded height is shown whole, with no fade and no button
  if (folds && !open) requestAnimationFrame(() => { const t = document.getElementById(`${id}-t`); if (t && t.scrollHeight <= t.clientHeight + 2) { t.classList.remove('fold'); document.getElementById(`${id}-fold`)?.remove(); } });
  return h('section', { class: 'answer', 'aria-label': 'Your assistant\'s answer' },
    h('p', { class: 'answer-by small' }, h('span', { class: 'spark' }, icon(Sparkles)), h('b', { text: 'Assistant' }), a.at ? ` · ${when(a.at)}` : ''),
    h('div', { class: `answer-text${folds && !open ? ' fold' : ''}`, id: `${id}-t` }, prose(a.answer)),
    folds ? h('button', { class: 'ghost fold-btn', id: `${id}-fold`, 'aria-expanded': String(open), 'aria-controls': `${id}-t`, onclick: () => { if (open) opened.delete(key); else opened.add(key); render(); } },
      icon(ChevronDown), open ? 'Show less' : 'Show more') : null,
    a.links?.length ? h('div', { class: 'answer-links' }, a.links.map((l) => h('button', { class: 'ghost', onclick: () => app.openLink({ url: l.url }) }, icon(ExternalLink), l.title))) : null,
    waiting[key] ? h('p', { class: 'small busy', text: 'Your assistant is answering; it shows here.' }) : null,
    h('div', { class: 'answer-reply' },
      h('label', { class: 'sr-only', for: id, text: 'Ask your assistant a follow-up' }),
      h('textarea', { id, rows: 1, maxlength: 600, value: drafts[key] || '', placeholder: 'Ask a follow-up…',
        oninput: (e) => { drafts[key] = e.target.value; },
        onkeydown: (e) => { if (isEnter(e) && !e.shiftKey) { e.preventDefault(); send(); } } }),
      h('button', { onclick: send, disabled: !!waiting[key] }, icon(MessageSquare), 'Ask')));
}
