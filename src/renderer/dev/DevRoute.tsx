import { TitleBar } from '../features/shell/TitleBar';
import { devPages } from './pages';

/** Renders `#/dev/<id>` inside the real window chrome. */
export default function DevRoute({ id }: { readonly id: string }) {
  const page = Object.entries(devPages).find(([key]) => key === id)?.[1];
  return (
    <div className="flex h-full flex-col">
      <TitleBar />
      <main className="mx-(--card-gap) mb-(--card-gap) min-h-0 flex-1 overflow-y-auto rounded-xl bg-surface hairline">
        {page === undefined ? (
          <ul className="flex flex-col gap-4 p-24 text-ui">
            {Object.entries(devPages).map(([key, { title }]) => (
              <li key={key}>
                <a className="underline" href={`#/dev/${key}`}>
                  {title}
                </a>
              </li>
            ))}
          </ul>
        ) : (
          <page.Component />
        )}
      </main>
    </div>
  );
}
