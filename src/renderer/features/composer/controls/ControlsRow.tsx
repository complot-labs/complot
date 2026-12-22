import './foot.css';
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import type {
  ContextUsage,
  ProviderId,
  ProviderStatus,
  SessionControl,
} from '../../../../shared/sessions';
import { ProviderMark } from '../../../assets/marks/ProviderMark';
import { useStrings } from '../../../lib/i18n';
import { useSetting } from '../../../lib/settings';
import { Icon } from '../../../ui/Icon';
import { IconButton } from '../../../ui/IconButton';
import { type Side, Tooltip } from '../../../ui/Tooltip';
import { composerStrings } from '../strings';
import type { ProviderPick } from '../types';
import { AccessControl } from './AccessControl';
import { ModelControl } from './ModelControl';
import { OverflowMenu, PlusMenu, type PlusMenuProps } from './menus';
import {
  can,
  LAST_FITTED_LEVEL,
  nextLevel,
  type RowLevel,
  readContext,
  splitControls,
  startLevel,
  valueLabel,
  whyNot,
} from './model';
import { ContextWord, type ControlScope } from './parts';

export interface ControlsRowProps {
  readonly scope: ControlScope;
  readonly controls: readonly SessionControl[];
  readonly providers: readonly ProviderStatus[];
  readonly canSwitchProvider: boolean;
  readonly onProviderChange: ((pick: ProviderPick) => void) | undefined;
  readonly loadControls:
    | ((providerId: ProviderId) => Promise<readonly SessionControl[]>)
    | undefined;
  readonly onOpenProviderSettings: ((providerId: ProviderId) => void) | undefined;
  /** A begun conversation may move to another ready tool's model (a hand-off). */
  readonly onHandOff?: ((pick: ProviderPick) => void) | undefined;
  readonly context: ContextUsage | null | undefined;
  readonly plus: PlusMenuProps;
  /** Attach: the picker of pictures and videos at once, several at a time. */
  readonly onAttach: (() => void) | undefined;
  /** The right group: the microphone slot and Send, or whatever replaces them while recording. */
  readonly end: ReactNode;
  /** While recording, the microphone lane owns the whole right group of the field row. */
  readonly recording: boolean;
  /** No foot: the pill of a screen that has the model and access elsewhere. */
  readonly bare?: boolean;
  /** Drawn just before the model: the glyph that sends the same request to another tool too. */
  readonly addRun?: AddRun | undefined;
  /** Where the model's tooltip stands (`ModelControl`). */
  readonly modelTipSide?: Side;
}

/** One more tool for the same request: the model picker again, behind a glyph of its own. */
export interface AddRun {
  readonly label: string;
  /** The tools a run may use: ready and not at their plan's limit. */
  readonly tools: readonly ProviderStatus[];
  readonly onAdd: (pick: ProviderPick) => void;
}

/**
 * The pill's controls. A bare pill keeps one line: attach and add before the
 * text; the microphone and Send after it. A pill with a foot writes on a line
 * of its own and puts every control in one row under it (28 px, words and
 * glyphs, no boxes): attach and add, the access controls; then the model, its
 * effort, the context ring, the microphone and Send at the end. As the
 * composer narrows the row sheds, in order: the effort beside the model, the
 * words of the access controls, the model's name, and at last the access
 * controls themselves move into the overflow menu (docs/design.md §5.5 and §6).
 */
export function ControlsRow({
  scope,
  controls,
  providers,
  canSwitchProvider,
  onProviderChange,
  loadControls,
  onOpenProviderSettings,
  onHandOff,
  context,
  plus,
  onAttach,
  end,
  recording,
  bare = false,
  addRun,
  modelTipSide,
}: ControlsRowProps) {
  const s = useStrings(composerStrings);
  const sets = splitControls(controls);
  const foot = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [level, setLevel] = useState<RowLevel>(0);

  // What the row says: when any word changes, it tries the roomiest form again.
  const words = [sets.model, sets.effort, ...sets.access]
    .map((control) => (control === null ? '' : valueLabel(control)))
    .join('|');

  useLayoutEffect(() => {
    // The row shares the pill's width with attach, the microphone and Send: where it starts is
    // read from the pill, what it sheds from the row itself.
    const element = foot.current?.closest<HTMLElement>('.composer-card') ?? foot.current;
    if (element === null) return;
    setWidth(element.clientWidth);
    const observer = new ResizeObserver(() => setWidth(element.clientWidth));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `words` is the trigger: new words may need more or less room
  useLayoutEffect(() => {
    if (width > 0) setLevel(startLevel(width));
  }, [width, words]);

  const reading = readContext(context);
  const { provider } = scope;
  const silent = !can(provider, 'approvals') ? whyNot(provider, 'approvals') : null;
  const inRow = level < 4 ? sets.access : [];
  const shed = level < 4 ? [] : sets.access;
  const hasModel = sets.model !== null || canSwitchProvider || onHandOff !== undefined;

  // Everything the room depends on. The row is drawn far more often than any of it changes (each
  // time the thread says something), and measuring has the browser lay the whole window out at
  // once, in the middle of the drawing.
  const type = [
    useSetting('appearance.textSize'),
    useSetting('appearance.font'),
    useSetting('appearance.fontFamily'),
  ].join(' ');
  const fit = [
    words,
    width,
    level,
    type,
    s.actsUnasked,
    provider.id,
    silent !== null,
    hasModel,
    reading !== null,
    recording,
    bare,
    sets.other.length,
    addRun?.tools.length ?? 0,
  ].join('|');

  // While the words do not fit, shed one more step. Runs before paint.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `fit` is all of what is measured
  useLayoutEffect(() => {
    const element = foot.current;
    if (element === null || width === 0 || level >= LAST_FITTED_LEVEL) return;
    // What is measured is the foot as this render drew it: step only from the level it was drawn at.
    if (element.scrollWidth > element.clientWidth + 0.5) {
      setLevel((current) => (current === level ? nextLevel(current) : current));
    }
  }, [fit]);

  const field = (
    <>
      <div className="composer-add">
        {onAttach !== undefined && (
          <IconButton
            label={s.attachImage}
            icon="paperclip"
            tooltipSide="top"
            data-control="attach"
            onClick={onAttach}
          />
        )}
        <PlusMenu {...plus} />
      </div>
      <div className="composer-right" data-recording={recording ? '' : undefined}>
        {end}
      </div>
    </>
  );

  if (bare) {
    return (
      <div className="composer-row" data-bare="">
        {field}
      </div>
    );
  }

  return (
    <div className="composer-row" data-level={level}>
      {field}
      <div ref={foot} className="composer-foot" data-level={level}>
        <div className="composer-left">
          {inRow.map((control, index) => (
            <AccessControl
              key={control.id}
              control={control}
              index={index}
              level={level}
              scope={scope}
              anchor={plus.anchor}
            />
          ))}
          {silent !== null && (
            <Tooltip label={s.noApprovals(provider.name, silent)} side="top">
              {/* Where the access controls keep their words, this one keeps its own. */}
              <span
                className={level < 2 ? 'composer-silent' : 'composer-glyph'}
                data-tone="warn"
                role="img"
                aria-label={s.noApprovals(provider.name, silent)}
                data-control="no-approvals"
              >
                <Icon name="shield-alert" size={14} />
                {level < 2 && <span>{s.actsUnasked}</span>}
              </span>
            </Tooltip>
          )}
          <OverflowMenu access={shed} other={sets.other} scope={scope} anchor={plus.anchor} />
        </div>
        <div className="composer-foot-end">
          {addRun !== undefined && addRun.tools.length > 0 && (
            <ModelControl
              sets={sets}
              level={level}
              scope={scope}
              providers={addRun.tools}
              canSwitchProvider
              onProviderChange={undefined}
              loadControls={loadControls}
              onOpenProviderSettings={undefined}
              anchor={plus.anchor}
              text="ui"
              adding={{ label: addRun.label, onAdd: addRun.onAdd }}
            />
          )}
          {hasModel ? (
            <ModelControl
              sets={sets}
              level={level}
              scope={scope}
              providers={providers}
              canSwitchProvider={canSwitchProvider}
              onProviderChange={onProviderChange}
              loadControls={loadControls}
              onOpenProviderSettings={onOpenProviderSettings}
              onHandOff={onHandOff}
              anchor={plus.anchor}
              text="ui"
              {...(modelTipSide === undefined ? {} : { tipSide: modelTipSide })}
            />
          ) : (
            // A tool with no model to choose and no other tool to switch to: its name, nothing to open.
            <span className="composer-tool">
              <ProviderMark id={provider.id} size={14} />
              {level < 3 && <span>{provider.name}</span>}
            </span>
          )}
          {level < 4 && <ContextWord reading={reading} />}
        </div>
      </div>
    </div>
  );
}
