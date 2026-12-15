import type { SVGProps } from 'react';

/** Minimal functional icon set (stroke icons, 20px grid). Every icon accompanies a label or tooltip. */
type P = SVGProps<SVGSVGElement> & { size?: number };

function Svg({ size = 18, children, ...rest }: P) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" {...rest}>
      {children}
    </svg>
  );
}

export const IconPlus = (p: P) => <Svg {...p}><path d="M10 4v12M4 10h12" /></Svg>;
export const IconX = (p: P) => <Svg {...p}><path d="M5 5l10 10M15 5L5 15" /></Svg>;
export const IconCheck = (p: P) => <Svg {...p}><path d="M4.5 10.5l3.5 3.5 7.5-8" /></Svg>;
export const IconChevronDown = (p: P) => <Svg {...p}><path d="M5.5 8l4.5 4.5L14.5 8" /></Svg>;
export const IconChevronRight = (p: P) => <Svg {...p}><path d="M8 5.5l4.5 4.5L8 14.5" /></Svg>;
export const IconChevronLeft = (p: P) => <Svg {...p}><path d="M12 5.5L7.5 10l4.5 4.5" /></Svg>;
export const IconSearch = (p: P) => <Svg {...p}><circle cx="9" cy="9" r="5.5" /><path d="M13.2 13.2L17 17" /></Svg>;
export const IconNote = (p: P) => <Svg {...p}><path d="M5 3.5h7l3 3v10H5z" /><path d="M8 9h4.5M8 12h4.5" /></Svg>;
export const IconRefresh = (p: P) => <Svg {...p}><path d="M15.5 8A6 6 0 0 0 4.7 6.2M4.5 12a6 6 0 0 0 10.8 1.8" /><path d="M15.7 3.5V8h-4.5M4.3 16.5V12h4.5" /></Svg>;
export const IconAlert = (p: P) => <Svg {...p}><path d="M10 3l7.5 13h-15z" /><path d="M10 8.5v3.2M10 14.2v.1" /></Svg>;
export const IconClock = (p: P) => <Svg {...p}><circle cx="10" cy="10" r="6.5" /><path d="M10 6.5V10l2.5 1.6" /></Svg>;
export const IconGrip = (p: P) => <Svg {...p} strokeWidth={0} fill="currentColor"><circle cx="7.5" cy="5.5" r="1.3" /><circle cx="12.5" cy="5.5" r="1.3" /><circle cx="7.5" cy="10" r="1.3" /><circle cx="12.5" cy="10" r="1.3" /><circle cx="7.5" cy="14.5" r="1.3" /><circle cx="12.5" cy="14.5" r="1.3" /></Svg>;
export const IconFilter = (p: P) => <Svg {...p}><path d="M3.5 5h13M6 10h8M8.5 15h3" /></Svg>;
export const IconColumns = (p: P) => <Svg {...p}><rect x="3.5" y="4" width="13" height="12" rx="1.5" /><path d="M8 4v12M12 4v12" /></Svg>;
export const IconDownload = (p: P) => <Svg {...p}><path d="M10 3.5v9M6 9l4 4 4-4M4 16.5h12" /></Svg>;
export const IconUpload = (p: P) => <Svg {...p}><path d="M10 13V4M6 8l4-4 4 4M4 16.5h12" /></Svg>;
export const IconPin = (p: P) => <Svg {...p}><path d="M7.5 3.5h5l-1 4.5 3 2.5H5.5l3-2.5zM10 10.5v6" /></Svg>;
export const IconCopy = (p: P) => <Svg {...p}><rect x="7" y="7" width="9" height="9.5" rx="1.5" /><path d="M13 7V4.5A1 1 0 0 0 12 3.5H5A1 1 0 0 0 4 4.5V12a1 1 0 0 0 1 1h2" /></Svg>;
export const IconEdit = (p: P) => <Svg {...p}><path d="M12.5 4.5l3 3L8 15H5v-3z" /></Svg>;
export const IconTrash = (p: P) => <Svg {...p}><path d="M4.5 6h11M8 6V4h4v2M6 6l.7 10h6.6L14 6" /></Svg>;
export const IconUndo = (p: P) => <Svg {...p}><path d="M7 5L3.5 8.5 7 12" /><path d="M3.5 8.5h8a4.5 4.5 0 0 1 0 9H9" /></Svg>;
export const IconSettings = (p: P) => <Svg {...p}><circle cx="10" cy="10" r="2.5" /><path d="M10 2.5v2M10 15.5v2M2.5 10h2M15.5 10h2M4.7 4.7l1.4 1.4M13.9 13.9l1.4 1.4M4.7 15.3l1.4-1.4M13.9 6.1l1.4-1.4" /></Svg>;
export const IconArchive = (p: P) => <Svg {...p}><rect x="3" y="4" width="14" height="3.5" rx="1" /><path d="M4.5 7.5V16h11V7.5M8 10.5h4" /></Svg>;
export const IconInfo = (p: P) => <Svg {...p}><circle cx="10" cy="10" r="7" /><path d="M10 9v4.5M10 6.5v.1" /></Svg>;
export const IconCalc = (p: P) => <Svg {...p}><rect x="4.5" y="3" width="11" height="14" rx="1.5" /><path d="M7 6.5h6M7.3 10h.1M10 10h.1M12.7 10h.1M7.3 13h.1M10 13h.1M12.7 13h.1" /></Svg>;
export const IconExternal = (p: P) => <Svg {...p}><path d="M11 4h5v5M16 4l-7 7M14 11.5V16H4V6h4.5" /></Svg>;
export const IconDots = (p: P) => <Svg {...p} strokeWidth={0} fill="currentColor"><circle cx="5" cy="10" r="1.5" /><circle cx="10" cy="10" r="1.5" /><circle cx="15" cy="10" r="1.5" /></Svg>;
export const IconBoard = (p: P) => <Svg {...p}><rect x="3" y="3.5" width="4" height="13" rx="1" /><rect x="8" y="3.5" width="4" height="9" rx="1" /><rect x="13" y="3.5" width="4" height="11" rx="1" /></Svg>;
export const IconTable = (p: P) => <Svg {...p}><rect x="3" y="4" width="14" height="12" rx="1.5" /><path d="M3 8h14M3 12h14M8 8v8" /></Svg>;
export const IconChart = (p: P) => <Svg {...p}><path d="M3.5 16.5h13" /><path d="M6 13.5V9M10 13.5V5M14 13.5v-6" /></Svg>;
export const IconHome = (p: P) => <Svg {...p}><path d="M3.5 9L10 3.5 16.5 9v7.5h-4.5V12H8v4.5H3.5z" /></Svg>;
export const IconUser = (p: P) => <Svg {...p}><circle cx="10" cy="7" r="3.2" /><path d="M3.8 16.5a6.2 6.2 0 0 1 12.4 0" /></Svg>;
export const IconUsers = (p: P) => <Svg {...p}><circle cx="7.5" cy="7.5" r="2.8" /><path d="M2.5 16a5 5 0 0 1 10 0" /><path d="M12.5 4.9a2.8 2.8 0 0 1 0 5.2M14.5 11.5a5 5 0 0 1 3 4.5" /></Svg>;
export const IconFlame = (p: P) => <Svg {...p}><path d="M10 17a5 5 0 0 0 5-5c0-3.5-3-5-3.5-8.5C9 5.5 8 7.5 8.5 9.5 7 9 6.5 7.5 6.5 7 5.5 8.3 5 9.8 5 12a5 5 0 0 0 5 5z" /></Svg>;
export const IconLink = (p: P) => <Svg {...p}><path d="M8.5 11.5l3-3M7 9.5L5.2 11.3a2.6 2.6 0 0 0 3.5 3.5l1.8-1.8M13 10.5l1.8-1.8a2.6 2.6 0 0 0-3.5-3.5L9.5 7" /></Svg>;
export const IconChecklist = (p: P) => <Svg {...p}><path d="M3.5 5.5l1.5 1.5 2.5-2.5M3.5 11l1.5 1.5 2.5-2.5" /><path d="M10 6h6.5M10 11.5h6.5M10 16h6.5" /></Svg>;
export const IconSort = (p: P) => <Svg {...p}><path d="M6.5 4v12M3.5 13l3 3 3-3M13.5 16V4M10.5 7l3-3 3 3" /></Svg>;
export const IconCalendar = (p: P) => <Svg {...p}><rect x="3.5" y="4.5" width="13" height="12" rx="1.5" /><path d="M3.5 8.5h13M7 3v3M13 3v3" /></Svg>;
export const IconTask = (p: P) => <Svg {...p}><rect x="3.5" y="3.5" width="13" height="13" rx="2.5" /><path d="M7 10l2 2 4-4.5" /></Svg>;
export const IconArrowLeft = (p: P) => <Svg {...p}><path d="M16 10H4.5M9 5.5L4.5 10 9 14.5" /></Svg>;
export const IconArrowRight = (p: P) => <Svg {...p}><path d="M4 10h11.5M11 5.5l4.5 4.5-4.5 4.5" /></Svg>;
export const IconEyeOff = (p: P) => <Svg {...p}><path d="M8.2 5.2A7.6 7.6 0 0 1 10 5c4 0 6.5 3.2 7.2 5a9.6 9.6 0 0 1-2 2.8M5.4 6.9A9.5 9.5 0 0 0 2.8 10c.7 1.8 3.2 5 7.2 5 1.2 0 2.3-.3 3.2-.7M3.5 3.5l13 13M8.6 8.7a2 2 0 0 0 2.7 2.7" /></Svg>;
export const IconTarget = (p: P) => <Svg {...p}><circle cx="10" cy="10" r="6.5" /><circle cx="10" cy="10" r="2.5" /></Svg>;
