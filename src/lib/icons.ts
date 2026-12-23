// The icons of the design system (docs/design-system.md, "Icons"): the content
// of an SVG with a viewBox of 24. Icon.astro and Icon.tsx draw them. Each one
// is an export of its own, so that a script gets only the icons that it uses.
// Never use one in CSS: the policy refuses each `data:` address.

export const book =
  '<path d="M12 6c-2-1.5-5-2-9-2v14c4 0 7 .5 9 2 2-1.5 5-2 9-2V4c-4 0-7 .5-9 2zm0 0v14"/>';
export const list =
  '<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>';
export const box = '<path d="M4 8l8-4 8 4v9l-8 4-8-4zM4 8l8 4 8-4M12 12v9"/>';
export const plus = '<path d="M12 5v14M5 12h14"/>';
export const check = '<path d="M5 12.5l4.5 4.5L19 7.5"/>';
export const cross = '<path d="M6 6l12 12M18 6L6 18"/>';
export const search =
  '<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/>';
export const grip = '<path d="M5 9h14M5 15h14"/>';
export const back = '<path d="M14 6l-6 6 6 6"/>';
export const up = '<path d="M12 19V5M6 11l6-6 6 6"/>';
export const down = '<path d="M12 5v14M6 13l6 6 6-6"/>';
export const chevron = '<path d="M6 9l6 6 6-6"/>';
export const bin = '<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/>';
export const checkCircle =
  '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l3 3 5-6"/>';
export const basket = '<path d="M3 10h18l-2 10H5zM7.5 10L11 4M16.5 10L13 4"/>';
