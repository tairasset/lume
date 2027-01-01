const PATHS = {
  back: 'M15 5l-7 7 7 7',
  next: 'M9 5l7 7-7 7',
  list: 'M4 6h16M4 12h16M4 18h10',
  plus: 'M12 5v14M5 12h14',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  close: 'M6 6l12 12M18 6L6 18',
  undo: 'M9 7L4 12l5 5M4 12h11a5 5 0 0 1 5 5',
  check: 'M5 12.5l4.5 4.5L19 7',
  shelf: 'M4 20h16M6 20V5h4v15M10 8h4v12M14.5 8.6l3.6-1L21 19.6',
  words: 'M4 18L9 5l5 13M5.8 13.5h6.4M16 12.5c1-1.2 4.5-1.3 4.5 1.2V18m0-2.5c-3.5-.4-5 .4-5 1.6 0 1.700 3.500 1.700 5 0',
  notes: 'M5 4h14v11l-5 5H5zM14 20v-5h5M8.500 9h7M8.500 12.500h4',
  cards: 'M4 8.500l11-3 3.500 12-11 3zM17.500 6.500l2.500.500-1.500 7',
  gear: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 3v3M12 18v3M3 12h3M18 12h3M5.600 5.600l2.200 2.200M16.200 16.200l2.200 2.200M18.400 5.600l-2.200 2.200M7.800 16.200l-2.200 2.200',
  sound: 'M4 10v4h3.500L12 18V6L7.500 10zM15.500 9a4 4 0 0 1 0 6M18 6.500a8 8 0 0 1 0 11',
  mic: 'M12 3.500a2.800 2.800 0 0 0-2.800 2.800v5a2.800 2.800 0 0 0 5.600 0v-5A2.800 2.800 0 0 0 12 3.500zM5.500 11a6.500 6.500 0 0 0 13 0M12 17.500V21',
  trash: 'M5 7h14M10 7V4.500h4V7M7 7l1 13h8l1-13',
  spark: 'M12 3.500c.7 5 2.500 7.300 8 8.500-5.500 1.200-7.300 3.500-8 8.500-.7-5-2.500-7.300-8-8.500 5.500-1.200 7.300-3.500 8-8.500z',
  search: 'M10.500 4.500a6 6 0 1 0 0 12 6 6 0 0 0 0-12zM15 15l5 5',
  page: 'M6 3.500h8l4 4v13H6zM14 3.500v4h4',
  down: 'M12 4v11M7 11l5 5 5-5M5 20h14',
};
export type IconName = keyof typeof PATHS;
export function Icon({ name }: { name: IconName }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d={PATHS[name]} fill="none" stroke="currentColor" strokeWidth={name === 'more' ? 2.8 : 1.6} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
