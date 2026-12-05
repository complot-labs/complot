import type { ComponentProps, CSSProperties } from 'react';
import { cx } from './cx';

export interface TextareaProps extends ComponentProps<'textarea'> {
  readonly invalid?: boolean;
  /** Any CSS length. It grows with its content up to this, then scrolls. Default 40vh. */
  readonly maxHeight?: string;
}

/** One line tall when empty; grows with what is typed (no script: `field-sizing`). */
export function Textarea({ invalid, maxHeight, className, style, ...rest }: TextareaProps) {
  return (
    <textarea
      rows={1}
      spellCheck={false}
      aria-invalid={invalid || undefined}
      {...rest}
      data-invalid={invalid ? '' : undefined}
      className={cx('ui-textarea', className)}
      style={
        maxHeight === undefined
          ? style
          : ({ '--textarea-max': maxHeight, ...style } as CSSProperties)
      }
    />
  );
}
