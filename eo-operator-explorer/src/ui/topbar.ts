import { t } from '../i18n';
import { el, type Ctx } from '../ctx';

export function mountTopbar(ctx: Ctx, host: HTMLElement): void {
  host.innerHTML = `
    <div class="brandwrap"><h1 class="brand">${t('app.title')}</h1><p class="tagline">${t('app.tagline')}</p></div>
    <div class="tabs" role="tablist" aria-label="${t('tabs.label')}">
      <button role="tab" id="tab-business" data-view="business" aria-controls="stage">${t('tabs.business')}</button>
      <button role="tab" id="tab-today" data-view="today" aria-controls="today">${t('tabs.today')}</button>
    </div>
    <button class="link" id="about-btn" type="button">${t('app.about')}</button>`;
  host
    .querySelectorAll<HTMLButtonElement>('[role=tab]')
    .forEach((b) =>
      b.addEventListener('click', () => ctx.store.set({ view: b.dataset.view as 'business' | 'today' })),
    );
  host.querySelector('#about-btn')!.addEventListener('click', () => ctx.store.set({ aboutOpen: true }));
  const sync = () => {
    host.querySelectorAll<HTMLButtonElement>('[role=tab]').forEach((b) => {
      const on = b.dataset.view === ctx.store.state.view;
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
    });
  };
  ctx.store.subscribe(sync);
  sync();
  host.querySelector('.tabs')!.addEventListener('keydown', (e) => {
    const k = (e as KeyboardEvent).key;
    if (k === 'ArrowRight' || k === 'ArrowLeft') {
      ctx.store.set({ view: ctx.store.state.view === 'business' ? 'today' : 'business' });
      host.querySelector<HTMLButtonElement>('[aria-selected=true]')?.focus();
    }
  });
}

export function mountAbout(ctx: Ctx, host: HTMLElement): void {
  const dlg = el(
    'dialog',
    { id: 'about', 'aria-labelledby': 'about-title' },
    `
    <h2 id="about-title">${t('about.title')}</h2>
    <p>${t('about.body')}</p>
    <p class="note">${t('app.disclaimer')}</p>
    <p class="note">${t('about.timings')}</p>
    <button type="button" class="primary" id="about-close">${t('actions.close')}</button>`,
  );
  host.appendChild(dlg);
  dlg.querySelector('#about-close')!.addEventListener('click', () => ctx.store.set({ aboutOpen: false }));
  dlg.addEventListener('close', () => ctx.store.set({ aboutOpen: false }));
  ctx.store.subscribe((s, p) => {
    if (s.aboutOpen === p.aboutOpen) return;
    if (s.aboutOpen && !dlg.open) dlg.showModal();
    if (!s.aboutOpen && dlg.open) dlg.close();
  });
}
