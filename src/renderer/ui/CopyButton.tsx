import { useEffect, useRef, useState } from 'react';
import { useStrings } from '../lib/i18n';
import { MOTION } from '../styles/motion';
import { IconButton } from './IconButton';
import { uiStrings } from './strings';
import type { Side } from './Tooltip';

/** Writes to the clipboard; falls back to the selection command where the async API is refused. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const holder = document.createElement('textarea');
    holder.value = text;
    holder.setAttribute('readonly', '');
    holder.style.position = 'fixed';
    holder.style.opacity = '0';
    document.body.append(holder);
    const previous = document.activeElement;
    holder.select();
    let done = false;
    try {
      done = document.execCommand('copy');
    } catch {
      done = false;
    }
    holder.remove();
    if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
    return done;
  }
}

export interface CopyButtonProps {
  /** What to copy, or a function that produces it when pressed. */
  readonly text: string | (() => string);
  /** What the button copies, e.g. "Copy the path". Defaults to "Copy". */
  readonly label?: string;
  readonly size?: 24 | 28 | 32;
  readonly tooltipSide?: Side;
  readonly className?: string;
}

/** The glyph turns into a check for 1.5 s. That is the whole confirmation: no toast. */
export function CopyButton({ text, label, size = 28, tooltipSide, className }: CopyButtonProps) {
  const s = useStrings(uiStrings);
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = async (): Promise<void> => {
    if (!(await copyText(typeof text === 'function' ? text() : text))) return;
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), MOTION.copyConfirm);
  };

  return (
    <IconButton
      label={copied ? s.copied : (label ?? s.copy)}
      icon={copied ? 'check' : 'copy'}
      size={size}
      className={className}
      data-copied={copied ? '' : undefined}
      {...(tooltipSide === undefined ? {} : { tooltipSide })}
      onClick={() => void copy()}
    />
  );
}
