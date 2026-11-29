// NRML OR MIS FOR SCALPERX'S ORDERS (30 Nov 2026).
// Martin: "Also I need a NRML/MIS switch for the options that I buy from scalper
// X screen. Keep this switch next to the Market/Limit trigger switch and keep
// the design similar to it. Keep it NRML by default."
//
// ScalperX has always bought as NRML (the product was written into its three
// requests: the order, the waiting Limit/Trigger order, and the "Req" margin).
// This is that product, now his to choose. Kept in localStorage, so it is what
// he last chose on this device; NRML until he chooses. ScalperX is two chart
// components side by side, so the value lives here and both follow it.
import { useSyncExternalStore } from 'react';

export type ScalpProduct = 'NRML' | 'MIS';
const KEY = 'scalpProduct';
/** Pure: what a stored value means. Anything but "MIS" is NRML. */
export const asScalpProduct = (v: unknown): ScalpProduct => (v === 'MIS' ? 'MIS' : 'NRML');

let value: ScalpProduct | null = null;
const subs = new Set<() => void>();
const read = (): ScalpProduct => { if (value === null) { try { value = asScalpProduct(localStorage.getItem(KEY)); } catch (e) { value = 'NRML'; } } return value; };
export const getScalpProduct = (): ScalpProduct => read();
export function setScalpProduct(p: ScalpProduct) {
  value = asScalpProduct(p);
  try { localStorage.setItem(KEY, value); } catch (e) { /* it still holds for this visit */ }
  subs.forEach((f) => { try { f(); } catch (e) {} });
}
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export const useScalpProduct = (): ScalpProduct => useSyncExternalStore(subscribe, read, () => 'NRML' as ScalpProduct);
