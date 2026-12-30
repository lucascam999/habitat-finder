// Big screens such as a laptop: the tabs run down the side and a spot's map sits
// beside its details (Lucas picked this, 30 Dec 2026). The same width and height
// as the wide part of src/polish.css, which holds the layout itself.
const WIDE = '(min-width: 900px) and (min-height: 500px)';
export const isWide = () => Boolean(globalThis.matchMedia?.(WIDE).matches);
