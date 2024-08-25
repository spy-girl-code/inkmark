import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDown, Search } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Skeleton, EmptyState } from '@/components/ui/misc';
import { Pagination } from '@/components/pagination';
import { useCategories, useStorefrontProducts } from '@/hooks/use-catalog';
import { cn, formatMoney } from '@/lib/utils';
import type { Product } from '@/lib/types';

const HERO_IMAGE =
  'https://images.unsplash.com/photo-1556821840-3a63f95609a7?auto=format&fit=crop&w=1800&h=1100&q=80';

function Hero() {
  return (
    <section className="relative min-h-[min(92vh,820px)] w-full overflow-hidden border-b-2 border-foreground">
      <img
        src={HERO_IMAGE}
        alt="Person wearing a graphic hoodie in soft studio light"
        className="absolute inset-0 size-full object-cover"
      />
      <div className="absolute inset-0 bg-gradient-to-r from-background via-background/88 to-transparent" />
      <div className="absolute inset-0 bg-gradient-to-t from-background via-transparent to-background/30" />
      <div className="absolute inset-0 halftone opacity-30 mix-blend-multiply" aria-hidden />

      <div className="container relative flex min-h-[min(92vh,820px)] flex-col justify-end pb-16 pt-28 md:justify-center md:pb-24 md:pt-20">
        <div className="max-w-2xl space-y-5">
          <p className="animate-rise font-display text-6xl leading-[0.9] tracking-wide text-foreground sm:text-7xl md:text-8xl lg:text-9xl">
            INK
            <span className="text-destructive">MARK</span>
          </p>
          <h1 className="animate-rise-delay max-w-lg font-display text-3xl leading-none tracking-wide text-foreground sm:text-4xl md:text-5xl">
            Graphic tees from the press floor.
          </h1>
          <p className="animate-rise-delay-2 max-w-md text-base text-muted-foreground md:text-lg">
            Limited screenprints on solid blanks — pick a fit, grab a size, wear it until the ink
            softens.
          </p>
          <div className="animate-rise-delay-2 flex flex-wrap items-center gap-3 pt-2">
            <Button asChild size="lg" variant="accent">
              <a href="#catalog">
                Shop the drop <ArrowDown className="size-4" />
              </a>
            </Button>
            <Button asChild variant="outline" size="lg">
              <Link to="/login">Track an order</Link>
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}

function CategoryChips({
  selected,
  onSelect,
}: {
  selected: string | undefined;
  onSelect: (id: string | undefined) => void;
}) {
  const { data: categories } = useCategories();
  const chip = (active: boolean) =>
    cn(
      'cursor-pointer border-2 px-4 py-2 text-xs font-bold uppercase tracking-wider transition-all duration-200',
      active
        ? 'border-foreground bg-foreground text-background'
        : 'border-border text-muted-foreground hover:border-foreground hover:text-foreground',
    );

  return (
    <div className="flex flex-wrap gap-2">
      <button type="button" className={chip(!selected)} onClick={() => onSelect(undefined)}>
        All tees
      </button>
      {categories?.map((category) => (
        <button
          key={category.id}
          type="button"
          className={chip(selected === category.id)}
          onClick={() => onSelect(category.id)}
        >
          {category.name}
        </button>
      ))}
    </div>
  );
}

function ProductCard({ product }: { product: Product }) {
  const image = product.images[0]?.url;
  const price = product.variants.length
    ? Math.min(...product.variants.map((variant) => variant.priceAmount))
    : 0;
  const fit = typeof product.attributes?.fit === 'string' ? product.attributes.fit : null;

  return (
    <Link to={`/products/${product.slug}`} className="group block space-y-3">
      <div className="relative aspect-[3/4] overflow-hidden border-2 border-foreground bg-secondary transition-all duration-300 group-hover:-translate-x-0.5 group-hover:-translate-y-0.5 group-hover:shadow-stamp">
        {image ? (
          <img
            src={image}
            alt={product.name}
            className="size-full object-cover transition-transform duration-500 group-hover:scale-105"
            loading="lazy"
          />
        ) : (
          <div className="size-full bg-gradient-to-br from-secondary to-background" />
        )}
        {fit && (
          <span className="absolute left-0 top-0 bg-accent px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-accent-foreground">
            {fit}
          </span>
        )}
        <div className="absolute inset-x-0 bottom-0 translate-y-1 bg-foreground/90 px-3 py-2 opacity-0 transition-all duration-300 group-hover:translate-y-0 group-hover:opacity-100">
          <span className="text-xs font-bold uppercase tracking-wider text-background">
            View tee
          </span>
        </div>
      </div>
      <div className="space-y-1 px-0.5">
        {product.brand && (
          <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
            {product.brand}
          </p>
        )}
        <p className="font-display text-2xl leading-none tracking-wide transition-colors group-hover:text-destructive">
          {product.name}
        </p>
        <p className="text-sm font-medium text-muted-foreground">from {formatMoney(price)}</p>
      </div>
    </Link>
  );
}

function ProductGridSkeleton() {
  return (
    <div className="grid grid-cols-2 gap-6 md:grid-cols-3 lg:grid-cols-4">
      {Array.from({ length: 8 }).map((_, index) => (
        <div key={index} className="space-y-3">
          <Skeleton className="aspect-[3/4] w-full rounded-none" />
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-4 w-1/3" />
        </div>
      ))}
    </div>
  );
}

export function HomePage() {
  const [search, setSearch] = useState('');
  const [categoryId, setCategoryId] = useState<string | undefined>();
  const [page, setPage] = useState(1);

  const { data, isLoading } = useStorefrontProducts({
    search: search || undefined,
    categoryId,
    page,
  });

  const products = data?.data ?? [];

  return (
    <div>
      <Hero />

      <div id="catalog" className="container space-y-10 py-14 md:py-16">
        <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.28em] text-destructive">Catalog</p>
            <h2 className="mt-2 font-display text-5xl tracking-wide md:text-6xl">What&apos;s on the rack</h2>
            <p className="mt-2 max-w-lg text-muted-foreground">
              Filter by collection or search by graphic, brand, or fit.
            </p>
          </div>
        </div>

        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <CategoryChips
            selected={categoryId}
            onSelect={(id) => {
              setCategoryId(id);
              setPage(1);
            }}
          />
          <div className="relative w-full md:max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
              placeholder="Search tees, brands…"
              className="border-2 border-foreground/20 pl-9 focus-visible:ring-accent"
            />
          </div>
        </div>

        {isLoading ? (
          <ProductGridSkeleton />
        ) : products.length === 0 ? (
          <EmptyState
            title="No tees found"
            description="Try another search, or clear the collection filter."
          />
        ) : (
          <>
            <div className="grid grid-cols-2 gap-6 md:grid-cols-3 lg:grid-cols-4">
              {products.map((product) => (
                <ProductCard key={product.id} product={product} />
              ))}
            </div>
            <Pagination
              page={data?.meta.page ?? 1}
              totalPages={data?.meta.totalPages ?? 1}
              onPageChange={setPage}
            />
          </>
        )}
      </div>
    </div>
  );
}
