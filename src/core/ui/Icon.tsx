const PATHS = {
  back: 'M15 5l-7 7 7 7',
  next: 'M9 5l7 7-7 7',
  settings: 'M10.3 4.9L10.5 2.1h3L13.7 4.9L15.8 5.8L17.9 4L20 6.1L18.2 8.2L19.1 10.3L21.9 10.5v3L19.1 13.7L18.2 15.8L20 17.9L17.9 20L15.8 18.2L13.7 19.1L13.5 21.9h-3L10.3 19.1L8.2 18.2L6.1 20L4 17.9L5.8 15.8L4.9 13.7L2.1 13.5v-3L4.9 10.3L5.8 8.2L4 6.1L6.1 4L8.2 5.8ZM12 8.8a3.2 3.2 0 1 0 0 6.4 3.2 3.2 0 0 0 0-6.4',
  eye: 'M2 12s3.600-6.500 10-6.500S22 12 22 12s-3.600 6.500-10 6.500S2 12 2 12ZM12 9.200a2.800 2.800 0 1 0 0 5.600 2.800 2.800 0 0 0 0-5.600',
  undo: 'M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
  redo: 'M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h3',
  sync: 'M20 11a8 8 0 0 0-14.500-3.600L4 9M4 4v5h5M4 13a8 8 0 0 0 14.500 3.600L20 15M20 20v-5h-5',
  'sync-off': 'M20 11a8 8 0 0 0-14.500-3.600L4 9M4 4v5h5M4 13a8 8 0 0 0 14.500 3.600L20 15M20 20v-5h-5M3 21L21 3',
  tick: 'M5 13l5 5 9-11',
  add: 'M12 5v14M5 12h14',
  /** As on an iPhone or iPad. */
  share: 'M12 15V3M8 6.500L12 2.500L16 6.500M8.500 10H6v11.500h12V10h-2.500',
  user: 'M12 4a4 4 0 1 0 0 8a4 4 0 0 0 0-8M4 21c0-5 3.500-7 8-7s8 2 8 7',
  flag: 'M6 21V4h12l-3 4 3 4H6',
  mark: 'M12 6v7M12 18h.01',
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 22, weight = 2 }: { name: IconName; size?: number; weight?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={weight} strokeLinecap="round" strokeLinejoin="round">
      <path d={PATHS[name]} />
    </svg>
  );
}
