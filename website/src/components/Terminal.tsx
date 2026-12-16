import { useState } from 'react';
import { DEMOS, type Demo } from '../demos';

/** Color a line of CLI output the way the terminal would. */
function lineClass(line: string): string {
  if (line.startsWith('═══')) return 'font-semibold text-(--site-accent)';
  if (line.startsWith('  +')) return 'text-(--site-add)';
  if (line.startsWith('  -') && line.endsWith('(not imported)')) return 'text-(--site-remove)';
  if (line.startsWith('✗') || line.startsWith('Use --force')) return 'text-(--site-remove)';
  if (line.startsWith('✓') || line.startsWith('✅')) return 'text-(--site-add)';
  if (line.startsWith('→')) return 'text-(--site-muted)';
  return 'text-(--site-text)';
}

function editLineClass(line: string): string {
  if (line.startsWith('+')) return 'bg-emerald-500/10 text-(--site-add)';
  if (line.startsWith('-')) return 'bg-rose-500/10 text-(--site-remove)';
  return 'text-(--site-muted)';
}

function DemoBody({ demo }: { demo: Demo }) {
  return (
    <div className="my-4 max-h-80 [@media(min-height:60rem)]:max-h-[30rem] overflow-auto px-4 font-mono text-xs leading-5">
      {demo.edit && (
        <div className="mb-4 overflow-hidden rounded-md border border-(--site-border)">
          <div className="border-b border-(--site-border) px-3 py-1.5 bg-(--site-surface) text-xs text-(--site-muted)">
            {demo.edit.file}
          </div>
          <pre className="py-1.5 whitespace-pre-wrap wrap-anywhere">
            {demo.edit.lines.map((line) => (
              <div key={line} className={`px-3 ${editLineClass(line)}`}>
                {line}
              </div>
            ))}
          </pre>
        </div>
      )}
      <pre className="whitespace-pre-wrap wrap-anywhere">
        <div>
          <span className="select-none text-(--site-accent)">$ </span>
          <span className="text-(--site-text)">{demo.command}</span>
        </div>
        {demo.output.split('\n').map((line, i) => (
          // Index keys: static output, and lines repeat
          <div key={i} className={lineClass(line)}>
            {line || ' '}
          </div>
        ))}
      </pre>
    </div>
  );
}

/** Tabbed, static terminal showing real serenity-now runs. */
export function Terminal() {
  const [activeId, setActiveId] = useState(DEMOS[0]?.id);
  const demo = DEMOS.find((d) => d.id === activeId) ?? DEMOS[0];
  if (!demo) return null;

  return (
    <div className="overflow-hidden rounded-xl border border-(--site-border) bg-(--site-code-bg) shadow-md dark:shadow-xl">
      <div className="flex items-center gap-2 border-b border-(--site-border) px-3 py-2">
        <span className="size-3 rounded-full bg-rose-500/80" />
        <span className="size-3 rounded-full bg-amber-400/80" />
        <span className="size-3 rounded-full bg-emerald-500/80" />
        <span
          className={`ml-auto rounded px-1.5 py-0.5 font-mono text-[11px] ${
            demo.exitCode === 0
              ? 'bg-emerald-500/15 text-(--site-add)'
              : 'bg-rose-500/15 text-(--site-remove)'
          }`}
        >
          exit {demo.exitCode}
        </span>
      </div>
      <div
        role="tablist"
        aria-label="Example runs"
        className="flex gap-1 overflow-x-auto border-b border-(--site-border) px-2 py-1.5"
      >
        {DEMOS.map((d) => (
          <button
            key={d.id}
            type="button"
            role="tab"
            aria-selected={d.id === demo.id}
            onClick={() => setActiveId(d.id)}
            className={`cursor-pointer whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium ${
              d.id === demo.id
                ? 'bg-(--site-surface) text-(--site-accent)'
                : 'text-(--site-muted) hover:text-(--site-text)'
            }`}
          >
            {d.label}
          </button>
        ))}
      </div>
      <DemoBody key={demo.id} demo={demo} />
    </div>
  );
}
