"use client";

import { memo } from "react";
import type { MouseEvent } from "react";
import Link from "next/link";
import { formatPrice } from "@/lib/utils";
import type { Product } from "@/types";
import { ProductImage } from "./ProductImage";

interface ProductCardProps {
  product: Product;
  onQuickView?: (product: Product) => void;
}

function getCategoryLabel(category: string): string {
  const labels: Record<string, string> = {
    "coffee-beans": "Coffee Beans",
    "merch-apparel": "Apparel",
    "merch-mugs": "Mugs",
    "merch-glassware": "Glassware",
    "merch-accessories": "Accessories",
    "subscription": "Subscription",
    "gift-card": "Gift Card",
    "catering": "Catering",
  };
  return labels[category] ?? category;
}

export const ProductCard = memo(function ProductCard({ product, onQuickView }: ProductCardProps) {
  const categoryLabel = getCategoryLabel(product.category);

  // When a quick-view handler is provided (shop grid), the whole card opens the
  // modal — this is the primary, reliable add-to-cart path. The detail page is
  // still reachable via "Full Details" inside the modal. When no handler is
  // provided (e.g. category pages), fall back to navigating to the detail page.
  const handleCardActivate = (e: MouseEvent) => {
    if (onQuickView) {
      e.preventDefault();
      onQuickView(product);
    }
  };

  const linkHref = `/shop/product/${product.slug}`;

  return (
    <div className="group relative block overflow-hidden rounded-lg border border-latte/20 bg-card transition-all duration-300 hover:-translate-y-0.5 hover:scale-[1.02] hover:shadow-hover dark:border-white/10 dark:ring-1 dark:ring-forest/30">
      {/* Product Image */}
      <Link
        href={linkHref}
        onClick={handleCardActivate}
        className="block cursor-pointer"
        aria-label={`${product.name}, ${categoryLabel}, ${formatPrice(product.price_cents)}`}
      >
        <div className="relative aspect-square overflow-hidden">
          <ProductImage product={product} className="aspect-square" />
          {/* Hover overlay */}
          <div className="absolute inset-0 bg-espresso/0 transition-colors duration-300 group-hover:bg-espresso/10" aria-hidden="true" />
          {/* Featured badge */}
          {product.is_featured && (
            <div className="absolute left-2 top-2 rounded-full bg-forest px-2.5 py-1 text-[11px] font-medium text-surface-deep sm:left-3 sm:top-3 sm:text-xs">
              Featured
            </div>
          )}
          {/* Sale badge */}
          {product.compare_at_price_cents && product.compare_at_price_cents > product.price_cents && (
            <div className="absolute right-2 top-2 sm:right-3 sm:top-3 rounded-full bg-sage px-2.5 py-1 text-[11px] sm:text-xs font-medium text-white">
              Sale
            </div>
          )}
          {/* Out of stock badge — only when an explicit synced count is <= 0 */}
          {product.track_inventory && typeof product.inventory_count === "number" && product.inventory_count <= 0 && (
            <div className="absolute inset-x-0 bottom-0 bg-surface/80 py-2 text-center text-xs font-medium text-white backdrop-blur-sm">
              Out of Stock
            </div>
          )}
        </div>
      </Link>

      {/* Quick View button (desktop hover) */}
      {onQuickView && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            onQuickView(product);
          }}
          className="absolute inset-x-0 top-1/2 hidden -translate-y-1/2 items-center justify-center sm:flex sm:opacity-0 sm:group-hover:opacity-100 transition-opacity"
        >
          <span className="rounded-full bg-card/95 px-4 py-2 text-sm font-medium text-espresso shadow-lg hover:bg-card">
            Quick View
          </span>
        </button>
      )}

      {/* Product Info */}
      <Link href={linkHref} onClick={handleCardActivate} className="block p-4 sm:p-5 cursor-pointer">
        {/* Category tag */}
        <p className="text-[11px] sm:text-xs font-medium uppercase tracking-wider text-mocha/60">
          {categoryLabel}
        </p>

        <h3 className="mt-1 font-heading text-base sm:text-lg font-semibold text-espresso transition-colors duration-200 group-hover:text-forest line-clamp-1">
          {product.name}
        </h3>

        <p className="mt-1 line-clamp-2 text-xs sm:text-sm text-mocha">
          {product.description}
        </p>

        {/* Coffee-specific info */}
        {product.roast_level && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <span className="inline-block rounded-full bg-latte/30 px-2 py-0.5 text-[11px] sm:text-xs font-medium text-mocha capitalize">
              {product.roast_level} roast
            </span>
            {product.origin && (
              <span className="text-[11px] sm:text-xs text-mocha/60">{product.origin}</span>
            )}
          </div>
        )}

        {/* Tasting notes */}
        {product.tasting_notes && product.tasting_notes.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1">
            {product.tasting_notes.slice(0, 3).map((note) => (
              <span
                key={note}
                className="rounded-full bg-cream px-2 py-0.5 text-[11px] sm:text-xs text-mocha"
              >
                {note}
              </span>
            ))}
          </div>
        )}

        {/* Price */}
        <div className="mt-3 flex items-baseline gap-2">
          <span className="text-base sm:text-lg font-bold text-espresso">
            {formatPrice(product.price_cents)}
          </span>
          {product.compare_at_price_cents && (
            <span className="text-xs sm:text-sm text-mocha line-through">
              {formatPrice(product.compare_at_price_cents)}
            </span>
          )}
        </div>
      </Link>
    </div>
  );
});
