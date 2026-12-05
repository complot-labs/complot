import type { ComponentType } from 'react';
import { createStore, useStore } from '../../lib/store';
import { GALLERY_PAGES, type GalleryPageId } from './pages';
import { Controls } from './pages/Controls';
import { Floating } from './pages/Floating';
import { Icons } from './pages/Icons';
import { Lists } from './pages/Lists';
import { Material } from './pages/Material';
import { ShellPage } from './pages/Shell';
import { Tokens } from './pages/Tokens';
import { Type } from './pages/Type';
import { STAGE, Toolbar } from './Toolbar';

const PAGES: Readonly<Record<GalleryPageId, ComponentType>> = {
  tokens: Tokens,
  type: Type,
  icons: Icons,
  controls: Controls,
  floating: Floating,
  material: Material,
  lists: Lists,
  shell: ShellPage,
};

/** The stage keeps its width from page to page. */
const stageWidth = createStore<number>(STAGE.max);

/**
 * The review surface of the design system (development only): one page per
 * group, every component in its states, and a toolbar that switches every
 * appearance setting live and narrows the stage.
 */
function GalleryFrame({ page }: { readonly page: GalleryPageId }) {
  const stage = useStore(stageWidth);
  const setStage = (width: number): void => stageWidth.set(width);
  const Current = PAGES[page];
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex flex-none flex-col gap-8 px-16 py-8 hairline-b">
        <nav aria-label="Gallery pages" className="ui-tablist flex-wrap">
          {GALLERY_PAGES.map(({ id, title }) => (
            <a
              key={id}
              href={`#/dev/gallery/${id}`}
              className="ui-tab"
              aria-current={id === page ? 'page' : undefined}
            >
              <span className="ui-label">{title}</span>
            </a>
          ))}
        </nav>
        <Toolbar stage={stage} onStageChange={setStage} />
      </header>
      <div data-gallery-scroll="" className="min-h-0 flex-1 scroll-y">
        <div
          className="@container mx-auto min-h-full"
          style={stage >= STAGE.max ? undefined : { maxWidth: stage }}
          data-stage={stage >= STAGE.max ? 'full' : stage}
        >
          <Current />
        </div>
      </div>
    </div>
  );
}

export function Gallery() {
  return <GalleryFrame page="tokens" />;
}
export const GalleryTokens = Gallery;
export function GalleryType() {
  return <GalleryFrame page="type" />;
}
export function GalleryIcons() {
  return <GalleryFrame page="icons" />;
}
export function GalleryControls() {
  return <GalleryFrame page="controls" />;
}
export function GalleryFloating() {
  return <GalleryFrame page="floating" />;
}
export function GalleryLists() {
  return <GalleryFrame page="lists" />;
}
export function GalleryMaterial() {
  return <GalleryFrame page="material" />;
}
export function GalleryShell() {
  return <GalleryFrame page="shell" />;
}
