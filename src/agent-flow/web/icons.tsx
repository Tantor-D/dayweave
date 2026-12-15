function glyph(path: string) {
  return function Icon({ className }: { className?: string }) {
    return (
      <svg
        aria-hidden="true"
        className={className}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d={path} />
      </svg>
    );
  };
}
export const Activity = glyph('M2 13H7L10 4L14 20L17 11H22');
export const Search = glyph('M17 10A7 7 0 1 1 3 10A7 7 0 1 1 17 10M15 15L21 21');
export const RefreshCw = glyph(
  'M4 10A8 8 0 0 1 19 8L21 10M21 5V10H16M20 14A8 8 0 0 1 5 16L3 14M3 19V14H8',
);
export const Settings2 = glyph(
  'M3 7H8M12 7H21M8 7A2 2 0 1 0 12 7A2 2 0 1 0 8 7M3 17H13M17 17H21M13 17A2 2 0 1 0 17 17A2 2 0 1 0 13 17',
);
export const X = glyph('M5 5L19 19M5 19L19 5');
export const Layers = glyph('M2 8L12 3L22 8L12 13ZM2 12L12 17L22 12M2 16L12 21L22 16');
export const Columns2 = glyph('M3 4H21V20H3ZM12 4V20');
export const FolderGit2 = glyph('M8 20H3V4H10L13 7H21V12M13 14H17V18M13 14V20M11 20H15M17 18H21');
export const GitMerge = glyph(
  'M6 7V17M6 8Q7 14 16 14M4 5A2 2 0 1 0 8 5A2 2 0 1 0 4 5M4 19A2 2 0 1 0 8 19A2 2 0 1 0 4 19M16 14A2 2 0 1 0 20 14A2 2 0 1 0 16 14',
);
export const Clock3 = glyph('M21 12A9 9 0 1 0 3 12A9 9 0 1 0 21 12M12 6V12L16 14');
export const Database = glyph(
  'M4 6A8 3 0 1 0 20 6A8 3 0 1 0 4 6V18A8 3 0 0 0 20 18V6M4 12A8 3 0 0 0 20 12',
);
export const Monitor = glyph('M3 4H21V17H3ZM12 17V21M8 21H16');
export const GitBranch = glyph(
  'M6 4V16M6 16Q18 16 18 8M4 18A2 2 0 1 0 8 18A2 2 0 1 0 4 18M16 6A2 2 0 1 0 20 6A2 2 0 1 0 16 6',
);
export const ArrowLeft = glyph('M21 12H3M10 5L3 12L10 19');
