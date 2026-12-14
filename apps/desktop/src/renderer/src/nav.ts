import { createContext, useContext } from 'react';

export type Screen = 'sale' | 'shift' | 'catalog' | 'parties' | 'purchases' | 'stock' | 'vouchers' | 'rates' | 'reports' | 'settings';

export const NavCtx = createContext<(s: Screen) => void>(() => undefined);

/** Move to another screen (e.g. "open a shift" from the sale screen). */
export const useNav = () => useContext(NavCtx);
