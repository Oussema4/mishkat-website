import Image from "next/image";
import Link from "@/components/ui/smart-link";
import { AddToCartButton } from "@/components/store/add-to-cart";
import { Price } from "@/components/ui/price";
import { StockBadge } from "@/components/ui/stock-badge";
import { fill } from "@/i18n/ar";
import { getDictionary, localePath, type Locale } from "@/i18n/config";
import { formatTND } from "@/lib/money";
import { PRODUCT_CUTOUTS } from "@/lib/product-cutouts";
import { buttonClass } from "@/components/ui/button";
import type { ProductWithImages } from "@/server/catalog";

/** `priority`: the first card on a page is usually its largest element, so load its image first. */
export function ProductCard({ product, priority = false, locale }: { product: ProductWithImages; priority?: boolean; locale: Locale }) {
  const t = getDictionary(locale);
  const image = product.images[0];
  const cutout = PRODUCT_CUTOUTS[product.slug];
  const href = localePath(locale, `/products/${product.slug}`);
  return (
    <article className="group flex flex-col">
      <Link href={href} className="block" tabIndex={-1} aria-hidden>
        <div className="relative isolate grid aspect-[4/5] place-items-center overflow-hidden rounded-2xl bg-ink-soft">
          {cutout ? (
            <>
              {/* the lamp's light behind the product, which keeps its own colours */}
              <span className="absolute inset-0 -z-10 bg-[radial-gradient(closest-side,rgb(212_164_64/0.3),transparent)]" />
              <Image
                src={cutout.src}
                alt=""
                width={cutout.width}
                height={cutout.height}
                sizes="(min-width: 1024px) 300px, (min-width: 640px) 38vw, 80vw"
                priority={priority}
                className="h-auto w-[78%] transition-transform duration-500 ease-out group-hover:scale-[1.04]"
              />
            </>
          ) : image ? (
            <Image
              src={image.url}
              alt=""
              fill
              sizes="(min-width: 1024px) 360px, (min-width: 640px) 45vw, 92vw"
              priority={priority}
              className="object-cover transition-transform duration-500 ease-out group-hover:scale-[1.03]"
            />
          ) : null}
        </div>
      </Link>
      <div className="mt-5 flex flex-1 flex-col">
        <div className="flex items-start justify-between gap-3">
          <h2 className="text-2xl">
            <Link href={href} className="hover:underline hover:decoration-gold hover:underline-offset-8">
              {product.name}
            </Link>
          </h2>
          <StockBadge stock={product.stock} className="mt-1.5 shrink-0" locale={locale} />
        </div>
        {product.tagline ? <p className="mt-1 font-medium text-paper">{product.tagline}</p> : null}
        <p className="mt-2 leading-7 text-muted">{product.shortDescription}</p>
        <div className="mt-4">
          <Price price={product.price} compareAt={product.compareAtPrice} locale={locale} />
          {product.bundles.length > 0 ? (
            <p className="mt-1 text-sm font-medium text-gold-deep tabular">
              {product.bundles.map((b) => fill(t.shop.offer, { boxes: t.boxes(b.quantity), price: formatTND(b.price, locale) })).join(" · ")}
            </p>
          ) : null}
        </div>
        <div className="mt-5 grid grid-cols-2 gap-2">
          <Link href={href} className={buttonClass("primary", "md")}>
            {t.shop.details}
          </Link>
          <AddToCartButton
            product={{
              id: product.id,
              slug: product.slug,
              name: product.name,
              price: product.price,
              stock: product.stock,
              image: image?.url ?? "",
              bundles: product.bundles,
              compareAt: product.compareAtPrice,
            }}
          />
        </div>
      </div>
    </article>
  );
}
