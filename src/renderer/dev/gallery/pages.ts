export const GALLERY_PAGES = [
  { id: 'tokens', title: 'Tokens' },
  { id: 'type', title: 'Type' },
  { id: 'icons', title: 'Icons and marks' },
  { id: 'controls', title: 'Controls' },
  { id: 'floating', title: 'Floating' },
  { id: 'material', title: 'Material' },
  { id: 'lists', title: 'Lists' },
  { id: 'shell', title: 'Shell' },
] as const;

export type GalleryPageId = (typeof GALLERY_PAGES)[number]['id'];
