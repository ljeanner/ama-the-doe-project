import { t } from '../i18n';
import type { Ctx } from '../ctx';
import { company, constraints, esc } from '../content';

export function mountCompany(ctx: Ctx, host: HTMLElement): void {
  host.innerHTML = `
    <h2>${esc(company.name)}</h2>
    <dl>
      <dt>${t('company.industry')}</dt><dd>${esc(company.industry)}</dd>
      <dt>${t('company.hq')}</dt><dd>${esc(company.headquarters)}</dd>
      <dt>${t('company.fleet')}</dt><dd>${esc(company.fleet)}</dd>
      <dt>${t('company.customers')}</dt><dd>${esc(company.customers)}</dd>
    </dl>
    <button type="button" class="link" id="company-more">${t('company.more')}</button>
    <button type="button" class="icon" id="company-min" aria-label="${t('company.minimise')}" aria-expanded="true">–</button>`;
  host
    .querySelector('#company-more')!
    .addEventListener('click', () => ctx.select({ kind: 'hq', id: ctx.world.hq.id }, { fly: true }));
  const min = host.querySelector<HTMLButtonElement>('#company-min')!;
  min.addEventListener('click', () => {
    const c = host.classList.toggle('min');
    min.setAttribute('aria-expanded', String(!c));
    min.textContent = c ? '+' : '–';
  });
}

export function mountRegulation(ctx: Ctx, host: HTMLElement): void {
  host.innerHTML = `<h2 class="sr-only">${t('regulation.title')}</h2><span class="strip-label">${t('regulation.title')}</span>${constraints
    .map(
      (c) =>
        `<button type="button" class="reg" data-id="${c.id}" title="${esc(c.ensure)}">${esc(c.regulation)}</button>`,
    )
    .join('')}`;
  host.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button[data-id]');
    if (b) ctx.select({ kind: 'regulation', id: b.dataset.id! }, { emphasise: true });
  });
}
