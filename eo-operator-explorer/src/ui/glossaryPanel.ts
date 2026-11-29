import { t } from '../i18n';
import type { Ctx } from '../ctx';
import { esc, glossary } from '../content';

export function mountGlossary(ctx: Ctx, host: HTMLElement): void {
  host.innerHTML = `
    <div class="drawer-head">
      <h2 id="gloss-title">${t('glossary.title')}</h2>
      <button type="button" class="icon" id="gloss-toggle" aria-expanded="true" aria-label="${t('glossary.toggle')}">«</button>
    </div>
    <div class="drawer-body">
      <label class="sr-only" for="gloss-search">${t('glossary.search')}</label>
      <input id="gloss-search" type="search" placeholder="${t('glossary.search')}" autocomplete="off">
      <h3>${t('glossary.keyTerms')} <span class="count" id="gloss-key-count"></span></h3>
      <ul class="terms" id="gloss-key"></ul>
      <h3>${t('glossary.moreTerms')}</h3>
      <ul class="terms" id="gloss-more"></ul>
      <p class="empty" id="gloss-empty" hidden>${t('glossary.empty')}</p>
    </div>`;
  const key = host.querySelector<HTMLUListElement>('#gloss-key')!;
  const more = host.querySelector<HTMLUListElement>('#gloss-more')!;
  const search = host.querySelector<HTMLInputElement>('#gloss-search')!;
  const item = (g: (typeof glossary)[number]) =>
    `<li data-id="${g.id}"><button type="button" data-term="${g.id}"><span class="t">${esc(g.term)}</span>${
      g.keyTerm ? `<span class="badge">${t('labels.keyTerm')}</span>` : ''
    }<span class="s">${esc(g.short)}</span></button></li>`;
  const render = () => {
    const q = search.value.trim().toLowerCase();
    const match = (g: (typeof glossary)[number]) =>
      !q || `${g.term} ${g.short} ${g.definition} ${g.forThisOperator}`.toLowerCase().includes(q);
    key.innerHTML = glossary
      .filter((g) => g.keyTerm && match(g))
      .map(item)
      .join('');
    more.innerHTML = glossary
      .filter((g) => !g.keyTerm && match(g))
      .map(item)
      .join('');
    host.querySelector('#gloss-key-count')!.textContent = String(key.children.length);
    host.querySelector<HTMLElement>('#gloss-empty')!.hidden = key.children.length + more.children.length > 0;
    markSelected();
  };
  const markSelected = () => {
    const s = ctx.store.state.selected;
    host
      .querySelectorAll<HTMLElement>('li[data-id]')
      .forEach((li) => li.classList.toggle('active', s?.kind === 'term' && s.id === li.dataset.id));
  };
  host.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-term]');
    if (b) ctx.select({ kind: 'term', id: b.dataset.term! }, { emphasise: true });
  });
  search.addEventListener('input', render);
  host
    .querySelector('#gloss-toggle')!
    .addEventListener('click', () => ctx.store.set({ drawerOpen: !ctx.store.state.drawerOpen }));
  ctx.store.subscribe((s, p) => {
    if (s.selected !== p.selected) markSelected();
    if (s.drawerOpen !== p.drawerOpen) sync();
  });
  const sync = () => {
    const open = ctx.store.state.drawerOpen;
    host.classList.toggle('collapsed', !open);
    const b = host.querySelector<HTMLButtonElement>('#gloss-toggle')!;
    b.setAttribute('aria-expanded', String(open));
    b.textContent = open ? '«' : '»';
  };
  render();
  sync();
}
