import { useSectionInternetImage } from '@/hooks/useSectionInternetImage';
import { useSectionImagesContext } from '@/contexts/SectionImagesContext';
import type { SectionId } from '@/lib/imageService';

const sectionCaptions: Record<string, string> = {
  resumo: 'Referência visual da identidade pessoal',
  estilo: 'Referência de estilo e presença masculina',
  corpo: 'Referência de proporção e silhueta',
  capsula: 'Referência de combinações e guarda-roupa',
  cores: 'Referência visual de cores',
  modelagens: 'Referência de caimento e modelagem',
  essenciais: 'Referência de peças essenciais',
};

export function ChapterHeroImage({
  section,
  variant = 'primary',
  aspect = 'aspect-[4/5]',
}: {
  section: SectionId;
  variant?: 'primary' | 'secondary';
  aspect?: string;
}) {
  const { diagnostic } = useSectionImagesContext();
  const { url, loading } = useSectionInternetImage(section, variant, diagnostic ?? null);

  if (!url && !loading) return null;

  const caption = sectionCaptions[String(section)] ?? 'Referência visual para o diagnóstico VIRUM';

  return (
    <figure className="my-8 break-inside-avoid" data-pdf-atomic="true">
      <div className={`overflow-hidden rounded-md border border-border bg-muted ${aspect}`}>
        {url ? (
          <img
            src={url}
            alt={caption}
            className="w-full h-full object-cover"
            loading="lazy"
          />
        ) : (
          <div className="w-full h-full animate-pulse bg-muted" />
        )}
      </div>
      {url && (
        <figcaption className="mt-2 text-xs leading-relaxed font-sans text-muted-foreground text-center">
          {caption}
        </figcaption>
      )}
    </figure>
  );
}
