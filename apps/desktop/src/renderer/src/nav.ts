import { createContext, useContext } from 'react';

export type Screen = 'home' | 'sale' | 'shift' | 'catalog' | 'parties' | 'purchases' | 'stock' | 'vouchers' | 'rates' | 'reports' | 'settings';

/** Where to land inside a screen: a report to open, a settings section to show. */
export interface NavParams {
  readonly report?: string;
  readonly section?: string;
}

export const NavCtx = createContext<(s: Screen, params?: NavParams) => void>(() => undefined);
export const NavParamsCtx = createContext<NavParams>({});

/** Move to another screen (e.g. "open a shift" from the sale screen, a report from Home). */
export const useNav = () => useContext(NavCtx);
/** The parameters the current screen was opened with. */
export const useNavParams = () => useContext(NavParamsCtx);
