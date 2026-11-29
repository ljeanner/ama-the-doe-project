import { t } from '../i18n';
import type { Ctx } from '../ctx';
import { describeObject, esc, termById, type Card } from '../content';
import { sameRef } from '../store';

export function mountDetail(ctx: Ctx, host: HTMLElement): void {
  host.setAttribute('aria-live', 'polite');
  let liveTimer = 0;
  let card: Card | null = null;

  const close = () => ctx.select(null);

  const render = () => {
    window.clearInterval(liveTimer);
    const sel = ctx.store.state.selected;
    card = sel ? describeObject(ctx.world, () => ctx.simT(), sel) : null;
    host.classList.toggle('open', !!card);
    host.hidden = !card;
    if (!card || !sel) {
      host.innerHTML = '';
      return;
    }
    const c = card;
    const terms = c.termIds.map((id) => termById(id)).filter((x) => !!x);
    const defs = terms
      .map(
        (g) => `
      <section class="def">
        ${terms.length > 1 ? `<h4>${esc(g!.term)}</h4>` : ''}
        <h3>${t('detail.definition')}</h3><p>${esc(g!.definition)}</p>
        <h3>${t('detail.forOperator')}</h3><p>${esc(g!.forThisOperator)}</p>
      </section>`,
      )
      .join('');
    const related = c.related
      .filter((id) => id !== sel.id && termById(id))
      .map((id) => `<button type="button" class="chip" data-term="${id}">${esc(termById(id)!.term)}</button>`)
      .join('');
    host.innerHTML = `
      <div class="detail-head">
        <div>
          <p class="kind">${esc(c.kindLabel)}</p>
          <h2 id="detail-title" tabindex="-1">${esc(c.title)}${c.badge ? ` <span class="badge">${esc(c.badge)}</span>` : ''}</h2>
        </div>
        <button type="button" class="icon" id="detail-close" aria-label="${t('actions.close')}">✕</button>
      </div>
      <div class="detail-body">
        ${c.bodyHtml ?? ''}
        ${defs}
        ${c.live ? `<section class="live"><h3>${t('detail.live')}</h3><div id="live-block" aria-live="off"></div></section>` : ''}
        ${related ? `<section><h3>${t('detail.related')}</h3><div class="chips">${related}</div></section>` : ''}
        ${c.show.length ? `<button type="button" class="primary" id="show-globe">${t('detail.showOnGlobe')}</button>` : ''}
      </div>`;
    host.querySelector('#detail-close')!.addEventListener('click', close);
    host.querySelector('#show-globe')?.addEventListener('click', () => {
      ctx.store.set({ highlight: c.show });
      ctx.globe?.flyTo(c.show);
    });
    host
      .querySelectorAll<HTMLButtonElement>('button[data-term]')
      .forEach((b) =>
        b.addEventListener('click', () =>
          ctx.select({ kind: 'term', id: b.dataset.term! }, { emphasise: true }),
        ),
      );
    if (c.live) {
      const upd = () => {
        const b = host.querySelector('#live-block');
        if (b && card?.live) b.innerHTML = card.live();
      };
      upd();
      liveTimer = window.setInterval(upd, 700);
    }
  };

  let lastSel = ctx.store.state.selected;
  ctx.store.subscribe((s) => {
    if (sameRef(s.selected, lastSel)) return;
    lastSel = s.selected;
    render();
  });
  render();
}
