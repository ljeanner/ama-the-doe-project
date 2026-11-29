import en from './en.json';

type Dict = Record<string, unknown>;

export function t(key: string, vars?: Record<string, string | number>): string {
  let cur: unknown = en as Dict;
  for (const part of key.split('.')) {
    if (cur && typeof cur === 'object' && part in (cur as Dict)) cur = (cur as Dict)[part];
    else return key;
  }
  let s = typeof cur === 'string' ? cur : key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
  return s;
}
