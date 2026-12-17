/**
 * The AzizPOS icon set (desktop till and owner dashboard): simple stroke icons on a 24×24 grid, drawn
 * here so neither app needs an icon package and nothing is fetched at run time. Directional icons
 * flip in right-to-left layouts.
 */
import type { ReactNode, SVGProps } from 'react';

const paths = {
  cart: <><circle cx="9" cy="20" r="1.4" /><circle cx="17.5" cy="20" r="1.4" /><path d="M2.5 3.5h2.7l2.3 10.9a1.6 1.6 0 0 0 1.6 1.3h8.4a1.6 1.6 0 0 0 1.6-1.2L21 7.5H6" /></>,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7.5V12l3 2" /></>,
  box: <><path d="M20.5 7.8 12 3.2 3.5 7.8v8.4L12 20.8l8.5-4.6z" /><path d="M3.5 7.8 12 12.4l8.5-4.6M12 12.4v8.4" /></>,
  users: <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c.6-3.5 3.3-5.8 6.5-5.8s5.9 2.3 6.5 5.8" /><path d="M16 4.7a3.4 3.4 0 0 1 0 6.6M18.4 14.6c1.6.9 2.7 2.8 3 5.4" /></>,
  truck: <><path d="M2.5 5.5h10.5v10.5H2.5zM13 9h4.3l3.7 3.7V16h-8" /><circle cx="6.5" cy="17.5" r="2" /><circle cx="17" cy="17.5" r="2" /></>,
  layers: <><path d="M12 3.5 2.5 8.3 12 13l9.5-4.7z" /><path d="m2.5 12.4 9.5 4.7 9.5-4.7" /><path d="m2.5 16.3 9.5 4.7 9.5-4.7" /></>,
  wallet: <><path d="M18.5 7.5V5.2a1.2 1.2 0 0 0-1.2-1.2H5.2a2.2 2.2 0 0 0 0 4.4H20a1 1 0 0 1 1 1V19a1 1 0 0 1-1 1H5.2A2.2 2.2 0 0 1 3 17.8V6.2" /><path d="M16.5 14h.01" /></>,
  exchange: <><path d="M4 8.5h15l-3.5-3.5M20 15.5H5l3.5 3.5" /></>,
  chart: <><path d="M4 3.5v16.5h16.5" /><path d="M8.5 16v-4M12.5 16V7.5M16.5 16v-6" /></>,
  sliders: <><path d="M3.5 6h10M18.5 6h2M3.5 12h4M12.5 12h8M3.5 18h12M20.5 18h0" /><circle cx="16" cy="6" r="2.2" /><circle cx="10" cy="12" r="2.2" /><circle cx="18" cy="18" r="2.2" /></>,
  logout: <><path d="M14.5 4H18a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3.5" /><path d="M9.5 16.5 5 12l4.5-4.5M5 12h10.5" /></>,
  search: <><circle cx="11" cy="11" r="6.8" /><path d="m20 20-4.1-4.1" /></>,
  scan: <><path d="M3.5 7.5V5.5a2 2 0 0 1 2-2h2M16.5 3.5h2a2 2 0 0 1 2 2v2M20.5 16.5v2a2 2 0 0 1-2 2h-2M7.5 20.5h-2a2 2 0 0 1-2-2v-2" /><path d="M7.5 8v8M10.5 8v8M13.5 8v8M16.5 8v8" /></>,
  x: <path d="M18 6 6 18M6 6l12 12" />,
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  trash: <><path d="M4 7h16M10 11v5.5M14 11v5.5M6 7l.9 11.6A2 2 0 0 0 8.9 20.5h6.2a2 2 0 0 0 2-1.9L18 7M9 7V4.5h6V7" /></>,
  user: <><circle cx="12" cy="8" r="4" /><path d="M4 20.5c.8-3.9 4-6.4 8-6.4s7.2 2.5 8 6.4" /></>,
  phone: <path d="M8.6 3.5H6.2a2 2 0 0 0-2 2.2 16.6 16.6 0 0 0 14.1 14.1 2 2 0 0 0 2.2-2v-2.4a1.5 1.5 0 0 0-1.1-1.4l-2.9-.8a1.5 1.5 0 0 0-1.5.4l-1.2 1.2a12 12 0 0 1-5.2-5.2l1.2-1.2a1.5 1.5 0 0 0 .4-1.5l-.8-2.9a1.5 1.5 0 0 0-1.4-1.1z" />,
  chevronDown: <path d="m6 9 6 6 6-6" />,
  chevronLeft: <path d="m15 6-6 6 6 6" />,
  chevronRight: <path d="m9 6 6 6-6 6" />,
  check: <path d="M20 6.5 9.2 17.3 4 12" />,
  checkCircle: <><circle cx="12" cy="12" r="9" /><path d="m8 12.3 2.8 2.7L16.2 9.6" /></>,
  alert: <><path d="M10.3 4.2 2.6 17.6A2 2 0 0 0 4.3 20.5h15.4a2 2 0 0 0 1.7-2.9L13.7 4.2a2 2 0 0 0-3.4 0z" /><path d="M12 9.5v4M12 17h.01" /></>,
  info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v5.5M12 7.8h.01" /></>,
  refresh: <><path d="M20 11a8 8 0 0 0-14.6-4.5L4 8.5M4 4v4.5h4.5" /><path d="M4 13a8 8 0 0 0 14.6 4.5l1.4-2M20 20v-4.5h-4.5" /></>,
  cloud: <path d="M7 18.5a4.5 4.5 0 0 1-.7-9 6 6 0 0 1 11.5 1.6 3.7 3.7 0 0 1-.3 7.4z" />,
  cloudOff: <><path d="M7 18.5a4.5 4.5 0 0 1-.7-9M9.5 6a6 6 0 0 1 8.3 5.1 3.7 3.7 0 0 1 2.1 6" /><path d="m3 3 18 18" /></>,
  printer: <><path d="M7 9V3.5h10V9M7 17.5H5a2 2 0 0 1-2-2V11a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4.5a2 2 0 0 1-2 2h-2" /><path d="M7 14h10v6.5H7z" /></>,
  pause: <path d="M9 5.5v13M15 5.5v13" />,
  inbox: <><path d="M3 13h5l1.5 3h5l1.5-3h5" /><path d="M5.6 5h12.8L21 13v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-5z" /></>,
  undo: <><path d="M9 14 4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" /></>,
  percent: <><path d="M19 5 5 19" /><circle cx="7" cy="7" r="2.5" /><circle cx="17" cy="17" r="2.5" /></>,
  receipt: <><path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" /><path d="M9 8h6M9 12h6M9 16h3" /></>,
  eraser: <><circle cx="12" cy="12" r="9" /><path d="m15 9-6 6M9 9l6 6" /></>,
  lock: <><rect x="4.5" y="10.5" width="15" height="10" rx="2" /><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" /></>,
  keyboard: <><rect x="2.5" y="5.5" width="19" height="13" rx="2" /><path d="M6.5 9.5h.01M10 9.5h.01M14 9.5h.01M17.5 9.5h.01M6.5 13h.01M10 13h.01M14 13h.01M17.5 13h.01M8 15.8h8" /></>,
  panel: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16" /></>,
  sheet: <><path d="M14 3H6.5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V8.5z" /><path d="M14 3v5.5h5.5M8 12.5h8M8 16.5h8M12 12.5v4" /></>,
  file: <><path d="M14 3H6.5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V8.5z" /><path d="M14 3v5.5h5.5M8.5 13h7M8.5 17h4.5" /></>,
  banknote: <><rect x="2.5" y="6" width="19" height="12" rx="2" /><circle cx="12" cy="12" r="2.5" /><path d="M6 12h.01M18 12h.01" /></>,
  arrowIn: <><path d="M17 7 7 17M16 17H7V8" /></>,
  arrowOut: <><path d="M7 17 17 7M8 7h9v9" /></>,
  tag: <><path d="M3.5 12.2V4.5a1 1 0 0 1 1-1h7.7l8.3 8.3a1 1 0 0 1 0 1.4l-7.1 7.1a1 1 0 0 1-1.4 0z" /><circle cx="8" cy="8" r="1.4" /></>,
  store: <><path d="M4.5 10.5v9.5h15v-9.5" /><path d="M3 4h18l-1.3 5a2.6 2.6 0 0 1-4.9.4 2.8 2.8 0 0 1-5.6 0 2.6 2.6 0 0 1-4.9-.4z" /><path d="M10 20v-4.5h4V20" /></>,
  book: <><path d="M5 18.5V5.5a2 2 0 0 1 2-2h12v14H7a2 2 0 0 0-2 2 2 2 0 0 0 2 2h12" /></>,
  drawer: <><rect x="3" y="11" width="18" height="9" rx="1.5" /><path d="M5 11V5.5h14V11M10 15h4" /></>,
  calendar: <><rect x="3.5" y="5" width="17" height="15.5" rx="2" /><path d="M3.5 10h17M8 3v4M16 3v4" /></>,
  database: <><ellipse cx="12" cy="5.5" rx="8" ry="2.5" /><path d="M4 5.5v13c0 1.4 3.6 2.5 8 2.5s8-1.1 8-2.5v-13M4 12c0 1.4 3.6 2.5 8 2.5s8-1.1 8-2.5" /></>,
  globe: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" /></>,
  shield: <path d="M12 3 4.5 6v5.6c0 4.4 3.2 8.1 7.5 9.4 4.3-1.3 7.5-5 7.5-9.4V6z" />,
  grid: <><rect x="3.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="3.5" y="13.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="13.5" width="7" height="7" rx="1.5" /></>,
  more: <path d="M5.5 12h.01M12 12h.01M18.5 12h.01" strokeWidth={3} />,
  edit: <><path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z" /><path d="m13.5 6.5 4 4" /></>,
  upload: <><path d="M12 15V4M7.5 8.5 12 4l4.5 4.5" /><path d="M4 15v3.5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V15" /></>,
  download: <><path d="M12 4v11M7.5 10.5 12 15l4.5-4.5" /><path d="M4 15v3.5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V15" /></>,
  key: <><circle cx="8" cy="15" r="4" /><path d="m11 12 8.5-8.5M16.5 6.5 19 9M14.5 8.5l2 2" /></>,
  trend: <><path d="M3.5 17 9.5 11l4 4 7-7.5" /><path d="M15 7.5h5.5V13" /></>,
  coins: <><ellipse cx="9" cy="7" rx="5.5" ry="2.5" /><path d="M3.5 7v4c0 1.4 2.5 2.5 5.5 2.5s5.5-1.1 5.5-2.5V7" /><path d="M9.5 16.8c.9.5 2.5.7 4 .7 3 0 5.5-1.1 5.5-2.5v-4c0-1.2-1.7-2.2-4-2.4" /></>,
  package: <><path d="M20.5 7.8 12 3.2 3.5 7.8v8.4L12 20.8l8.5-4.6z" /><path d="M3.5 7.8 12 12.4l8.5-4.6M12 12.4v8.4M7.8 5.5l8.5 4.6" /></>,
  hash: <path d="M5 9h14M5 15h14M10 4 8 20M16 4l-2 16" />,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" /></>,
  delete: <><path d="M9 5h11a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H9l-6-7z" /><path d="m11.5 9.5 5 5M16.5 9.5l-5 5" /></>,
  home: <><path d="M3.5 10.5 12 3.5l8.5 7" /><path d="M5.5 9v11h13V9M10 20v-5.5h4V20" /></>,
  camera: <><path d="M4.5 7.5h3l1.6-2.5h5.8l1.6 2.5h3a1.5 1.5 0 0 1 1.5 1.5v9.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5V9a1.5 1.5 0 0 1 1.5-1.5z" /><circle cx="12" cy="13.5" r="3.5" /></>,
  torch: <><path d="M8 3h8v4l-2 4v10h-4V11L8 7z" /><path d="M8 7h8M12 14v2" /></>,
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof paths;

/** Icons that point somewhere: mirrored when the page runs right to left. */
const DIRECTIONAL = new Set<IconName>(['chevronLeft', 'chevronRight', 'logout', 'undo', 'arrowIn', 'arrowOut', 'trend', 'delete']);

export function Icon({ name, className, strokeWidth = 1.8, ...rest }: { name: IconName; className?: string; strokeWidth?: number } & Omit<SVGProps<SVGSVGElement>, 'name'>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={`${className ?? 'size-4'} shrink-0 ${DIRECTIONAL.has(name) ? 'rtl:-scale-x-100' : ''}`}
      {...rest}
    >
      {paths[name]}
    </svg>
  );
}
