import { type RefObject, useLayoutEffect, useRef, useState } from 'react';
import type { ContextUsage, SessionControl } from '../../../shared/sessions';
import { useStrings } from '../../lib/i18n';
import { ChevronControl } from '../../ui/ChevronControl';
import { Icon, type IconName } from '../../ui/Icon';
import { Tooltip } from '../../ui/Tooltip';
import { AccessControl } from './controls/AccessControl';
import { readContext } from './controls/model';
import { ContextWord, type ControlScope } from './controls/parts';
import { composerStrings } from './strings';

/** Where a begun conversation runs, as the quiet row under its box names it. */
export interface ComposerPlace {
  /** The project, and the folder the thread works in; `null`: a conversation without one. */
  readonly project: { readonly name: string; readonly folder: string } | null;
  /** The branch the thread works on, when it is known. */
  readonly branch: {
    readonly name: string;
    /** The thread's own worktree, not the project's folder. */
    readonly worktree: boolean;
  } | null;
  /** Opens the folder the thread works in. */
  readonly onOpenFolder?: () => void;
  /** Opens or closes the side panel, where the thread's surroundings are. */
  readonly onTogglePanel?: () => void;
  readonly panelOpen?: boolean;
}

export interface PlaceRowProps extends ComposerPlace {
  /** The tool's access controls, in its own words: used less than the line above, kept in reach. */
  readonly access: readonly SessionControl[];
  readonly scope: ControlScope | null;
  readonly context: ContextUsage | null | undefined;
  /** The box: the access menu opens clear of it, above it, never over its chips. */
  readonly anchor?: RefObject<Element | null>;
}

/** Below this width the access controls are their glyphs (docs/design.md §6, `xs`). */
const NARROW = 420;

/** The longest path a tooltip says on one line. */
const PATH_MAX = 38;

/** A path on one line: its beginning and its end, which say which folder it is. */
function oneLine(path: string): string {
  if (path.length <= PATH_MAX) return path;
  const tail = Math.ceil(PATH_MAX * 0.64);
  return `${path.slice(0, PATH_MAX - tail - 1)}…${path.slice(-tail)}`;
}

function useNarrow(element: RefObject<HTMLElement | null>): boolean {
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const node = element.current;
    if (node === null) return;
    const read = (): void => setNarrow(node.clientWidth > 0 && node.clientWidth < NARROW);
    read();
    const observer = new ResizeObserver(read);
    observer.observe(node);
    return () => observer.disconnect();
  }, [element]);
  return narrow;
}

/** A piece of the row with nothing to open: the same glyph and words, not a control. */
function Word({ icon, label }: { readonly icon: IconName; readonly label: string }) {
  return (
    <span className="composer-under-word">
      <Icon name={icon} size={14} />
      <span className="composer-under-label">{label}</span>
    </span>
  );
}

/**
 * The quiet row under the box of a begun conversation, outside the glass, in the second ink.
 * At the start, where the thread runs: the project (it opens the folder) and the branch (it opens
 * the side panel). This row is their one home on the screen; what the branch changed is said
 * beside the Git button. At the end, what is used less than the line above: the tool's access
 * controls; then, once it is worth knowing, how much of the tool's context the conversation takes,
 * in words (a ring is the plan's use, at the sidebar's foot, and nothing else).
 * Only what is real is drawn. Under it is the window's edge and over it the box, so a tooltip of
 * the row opens beside it, on the side where nothing is written.
 */
export function PlaceRow({
  project,
  branch,
  onOpenFolder,
  onTogglePanel,
  panelOpen = false,
  access,
  scope,
  context,
  anchor,
}: PlaceRowProps) {
  const s = useStrings(composerStrings);
  const row = useRef<HTMLDivElement>(null);
  const narrow = useNarrow(row);
  const reading = readContext(context);
  const branchGlyph: IconName = branch?.worktree === true ? 'git-fork' : 'git-branch';

  return (
    <div ref={row} className="composer-under">
      <div className="composer-under-place">
        {project !== null &&
          (onOpenFolder === undefined ? (
            <Word icon="folder" label={project.name} />
          ) : (
            <Tooltip label={oneLine(project.folder)} side="left">
              <ChevronControl
                size={24}
                icon="folder"
                label={project.name}
                chevron={false}
                aria-label={s.openFolder(project.name)}
                data-control="place-project"
                onClick={onOpenFolder}
              />
            </Tooltip>
          ))}
        {branch !== null &&
          (onTogglePanel === undefined ? (
            <Word icon={branchGlyph} label={branch.name} />
          ) : (
            <Tooltip label={panelOpen ? s.closePanel : s.openPanel} side="right">
              <ChevronControl
                size={24}
                icon={branchGlyph}
                label={branch.name}
                chevron={false}
                aria-pressed={panelOpen}
                data-control="place-branch"
                onClick={onTogglePanel}
              />
            </Tooltip>
          ))}
      </div>
      <div className="composer-under-end">
        {scope !== null &&
          access.map((control, index) => (
            <AccessControl
              key={control.id}
              control={control}
              index={index}
              level={narrow ? 2 : 0}
              scope={scope}
              tipSide="left"
              {...(anchor === undefined ? {} : { anchor, align: 'end' as const })}
            />
          ))}
        <ContextWord reading={reading} tipSide="right" />
      </div>
    </div>
  );
}
