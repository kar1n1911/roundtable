/** Line icons on a 16-unit grid, all drawn with the same 1.5px stroke. */
const ICON_PATHS = {
  convergence: 'M1.5 3h2c2.8 0 2.8 5 5.5 5M1.5 13h2c2.8 0 2.8-5 5.5-5M1.5 8H9M11.75 10.25a2.25 2.25 0 1 0 0-4.5 2.25 2.25 0 0 0 0 4.5Z',
  research: 'M2 3h5v10H2zM9 3h5v10H9zM4 6h1M4 8.5h1M11 6h1M11 8.5h1',
  plan: 'M2 2.5h4v4H2zM10 2.5h4v4h-4zM10 9.5h4v4h-4zM6 4.5h4M8 4.5v7h2',
  discussion: 'M2 3h12v8H7l-3 2.5V11H2zM5 6h6M5 8.2h4',
  tasks: 'M2 3h3.2v10H2zM6.4 3h3.2v7H6.4zM10.8 3H14v4.5h-3.2z',
  history: 'M2.5 8A5.5 5.5 0 1 0 4 4.2L2.5 5.7M2.5 2.5v3.2h3.2M8 5v3.2l2 1.3',
  members: 'M6 7.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM1.5 13.5a4.5 4.5 0 0 1 9 0M10.5 2.8a2.5 2.5 0 0 1 0 4.4M12.5 9.6a4.5 4.5 0 0 1 2 3.9',
  folder: 'M1.5 3.5h4.5l1.5 2h7v7.5h-13z',
  folderPlus: 'M1.5 3.5h4.5l1.5 2h7v7.5h-13zM8 7.5v3.5M6.25 9.25h3.5',
  branch: 'M4.5 5.5v5M4.5 5.5a1.75 1.75 0 1 0 0-3.5 1.75 1.75 0 0 0 0 3.5ZM4.5 14a1.75 1.75 0 1 0 0-3.5 1.75 1.75 0 0 0 0 3.5ZM11.5 6.5a1.75 1.75 0 1 0 0-3.5 1.75 1.75 0 0 0 0 3.5ZM11.5 6.5c0 2.5-3 3-7 4',
  lounge: 'M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2ZM5.5 8h5',
  enter: 'M9 2.5h4.5v11H9M2 8h7.5M6.5 5 9.5 8l-3 3',
  plus: 'M8 3v10M3 8h10',
  close: 'M4 4l8 8M12 4l-8 8',
  check: 'M3 8.5 6.5 12 13 4.5',
  chevronDown: 'M4 6l4 4 4-4',
  chevronLeft: 'M10 4 6 8l4 4',
  arrowRight: 'M3 8h10M9 4l4 4-4 4',
  arrowUp: 'M8 13V3M4 7l4-4 4 4',
  search: 'M7 11.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9ZM10.3 10.3 14 14',
  refresh: 'M13.5 8A5.5 5.5 0 1 1 12 4.2l1.5 1.5M13.5 2.5v3.2h-3.2',
  panelLeft: 'M2 3h12v10H2zM6 3v10',
  panelRight: 'M2 3h12v10H2zM10 3v10',
  stop: 'M4 4h8v8H4z',
  copy: 'M5.5 5.5h8v8h-8zM10.5 5.5v-3h-8v8h3',
  download: 'M8 2.5v8M4.5 7 8 10.5 11.5 7M2.5 13.5h11',
  upload: 'M8 10.5v-8M4.5 6 8 2.5 11.5 6M2.5 13.5h11',
  file: 'M4 1.5h5l3 3v10H4zM9 1.5v3h3',
  lock: 'M3.5 7h9v6.5h-9zM5.5 7V5a2.5 2.5 0 0 1 5 0v2',
  shield: 'M8 1.5 13 3.5v4c0 3.2-2 5.6-5 7-3-1.4-5-3.8-5-7v-4z',
  pencil: 'M3 13l.6-2.8L10.8 3 13 5.2 5.8 12.4z',
  trash: 'M2.5 4h11M6 4V2.5h4V4M4 4l.6 9.5h6.8L12 4',
  columns: 'M2 3h12v10H2zM8 3v10',
  rows: 'M3 4h10M3 8h10M3 12h6',
  link: 'M6.5 9.5l3-3M7 4.5l1-1a2.8 2.8 0 0 1 4 4l-1 1M9 11.5l-1 1a2.8 2.8 0 0 1-4-4l1-1',
  external: 'M9 2.5h4.5V7M13.5 2.5 7.5 8.5M11.5 9.5v4h-9v-9h4',
  merge: 'M4.5 6v4.5M4.5 5.5a1.75 1.75 0 1 0 0-3.5 1.75 1.75 0 0 0 0 3.5ZM4.5 14a1.75 1.75 0 1 0 0-3.5 1.75 1.75 0 0 0 0 3.5ZM11.5 10.5a1.75 1.75 0 1 0 0-3.5 1.75 1.75 0 0 0 0 3.5ZM4.5 5.5c.5 2.5 2.5 3.3 5.2 3.3',
  settings: 'M2 5h6M12 5h2M10 3.2a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6ZM2 11h2M8 11h6M6 9.2a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6Z',
  gear: 'M6.8 1.5h2.4l.4 1.8 1.2.7 1.8-.6 1.2 2.1-1.4 1.3v1.4l1.4 1.3-1.2 2.1-1.8-.6-1.2.7-.4 1.8H6.8l-.4-1.8-1.2-.7-1.8.6-1.2-2.1 1.4-1.3V6.8L2.2 5.5l1.2-2.1 1.8.6 1.2-.7zM8 9.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z',
  terminal: 'M2 3h12v10H2zM4.5 6l2 2-2 2M8.5 10h3',
  palette: 'M2.5 2.5h4.5V7H2.5zM9 2.5h4.5V7H9zM2.5 9H7v4.5H2.5zM9 9h4.5v4.5H9z',
  team: 'M8 5.5A1.75 1.75 0 1 0 8 2a1.75 1.75 0 0 0 0 3.5ZM3.5 13a1.75 1.75 0 1 0 0-3.5 1.75 1.75 0 0 0 0 3.5ZM12.5 13a1.75 1.75 0 1 0 0-3.5 1.75 1.75 0 0 0 0 3.5ZM6.9 5.2 4.4 9.7M9.1 5.2l2.5 4.5M5.2 11.2h5.6',
} as const

export type IconName = keyof typeof ICON_PATHS

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0"
    >
      <path d={ICON_PATHS[name]} />
    </svg>
  )
}
