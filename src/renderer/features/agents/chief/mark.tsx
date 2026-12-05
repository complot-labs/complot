/**
 * The mark that says an agent leads: three of the app's dots, the middle one
 * raised. Drawn in the current color, 12 px.
 */
export function LeadMark({ label }: { readonly label?: string }) {
  return (
    <svg
      className="ch-mark"
      width="12"
      height="12"
      viewBox="0 0 12 12"
      role={label === undefined ? undefined : 'img'}
      aria-label={label}
      aria-hidden={label === undefined ? true : undefined}
    >
      <circle cx="2.2" cy="8.4" r="1.7" />
      <circle cx="6" cy="3.6" r="1.7" />
      <circle cx="9.8" cy="8.4" r="1.7" />
    </svg>
  );
}
