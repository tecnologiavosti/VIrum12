import type { ReactNode } from 'react';
import type { Chapter } from './types';

export function ChapterSection({ chapter, children }: { chapter: Chapter; children: ReactNode }) {
  return (
    <section
      id={chapter.id}
      data-chapter-id={chapter.id}
      className="scroll-mt-28 py-10 sm:py-14 lg:py-16 border-b border-border/70 last:border-0 min-w-0"
    >
      <p className="inline-flex items-center gap-3 font-sans text-[11px] font-semibold tracking-[0.3em] text-muted-foreground uppercase"><span className="h-px w-7 bg-foreground/40" aria-hidden="true" />{chapter.numeral}</p>
      <h2 className="mt-4 font-serif text-2xl sm:text-3xl lg:text-4xl xl:text-5xl text-foreground leading-tight tracking-tight uppercase break-words">{chapter.title}</h2>
      <p className="mt-3 max-w-2xl text-sm sm:text-base font-sans italic text-muted-foreground leading-relaxed">{chapter.kicker}</p>
      <div className="mt-8 sm:mt-10 space-y-6 min-w-0">{children}</div>
    </section>
  );
}