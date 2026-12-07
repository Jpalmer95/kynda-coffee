"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useCartStore } from "@/hooks/useCart";
import type { CartItem } from "@/types";
import { useToast } from "@/components/ui/Toast";
import { formatPrice, calculateTax, calculateShipping } from "@/lib/utils";
import { LoyaltyRedemption } from "@/components/cart/LoyaltyRedemption";
import { ProductImage } from "@/components/shop/ProductImage";
import { Minus, Plus, Trash2, ShoppingBag, ArrowRight } from "lucide-react";

export default function CartPage() {
  const router = useRouter();
  const {
    items,
    subtotal_cents,
    updateQuantity,
    removeItem,
    clearCart,
    discount_cents,
    promo_code,
    applyPromo,
    removePromo,
    loyalty_points_used,
    loyalty_value_cents,
  } = useCartStore();

  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [promoCode, setPromoCode] = useState("");
  const [promoLoading, setPromoLoading] = useState(false);
  const [giftCardId, setGiftCardId] = useState<string | null>(null);
  const { toast } = useToast();

  const tax = calculateTax(subtotal_cents);
  const shipping = calculateShipping(subtotal_cents - (discount_cents ?? 0) - (loyalty_value_cents ?? 0));
  const totalValueAfterLoyalty = subtotal_cents - (discount_cents ?? 0) - (loyalty_value_cents ?? 0);
  const total = Math.max(0, totalValueAfterLoyalty + tax + shipping);
  const freeShippingRemaining = Math.max(0, 5000 - totalValueAfterLoyalty);

  async function handleApplyPromo() {
    if (!promoCode.trim()) return;
    setPromoLoading(true);
    try {
      const res = await fetch("/api/checkout/apply-promo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: promoCode.trim(),
          subtotal_cents,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast(data.error || "Invalid code", "error");
      } else {
        applyPromo(data.code, data.discount_cents);
        if (data.gift_card_id) {
          // Store gift card ID for checkout
          setGiftCardId(data.gift_card_id);
        }
        toast(
          data.type === "fixed_amount"
            ? `Gift card applied: $${(data.discount_cents / 100).toFixed(2)} off`
            : "Promo applied!",
          "success"
        );
      }
    } catch {
      toast("Failed to apply code", "error");
    } finally {
      setPromoLoading(false);
    }
  }

  async function handleCheckout() {
    if (!email || items.length === 0) return;
    setLoading(true);

    try {
      const res = await fetch("/api/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: items.map((i: CartItem) => ({
            product_id: i.product.id,
            quantity: i.quantity,
            variant: i.selectedVariant,
          })),
          customer_email: email,
          success_url: `${window.location.origin}/shop/checkout?success=true`,
          cancel_url: `${window.location.origin}/shop/cart`,
          promo_code: promo_code ?? undefined,
          gift_card_id: giftCardId ?? undefined,
          discount_cents: discount_cents ?? 0,
          loyalty_points_redeemed: loyalty_points_used || 0,
          loyalty_points_value_cents: loyalty_value_cents || 0,
        }),
      });

      const data = await res.json();
      if (data.url) {
        window.location.href = data.url;
      } else {
        // Guard: data.error may be a string or, from older API paths, an array
        // of validation objects. Never pass a non-string to toast (rendering an
        // object/array as a React child throws minified error #31).
        const message =
          typeof data.error === "string"
            ? data.error
            : "Checkout failed. Please try again.";
        toast(message, "error");
      }
    } catch (err) {
      toast("Checkout failed. Please check your connection.", "error");
    } finally {
      setLoading(false);
    }
  }

  function handleRemove(productId: string, productName: string) {
    removeItem(productId);
    toast(`Removed ${productName} from cart`, "info");
  }

  if (items.length === 0) {
    return (
      <section className="section-padding">
        <div className="container-max text-center">
          <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-latte/20">
            <ShoppingBag className="h-10 w-10 text-latte" aria-hidden="true" />
          </div>
          <h1 className="mt-6 font-heading text-2xl sm:text-3xl font-bold text-espresso">
            Your Cart is Empty
          </h1>
          <p className="mt-2 text-mocha">Browse our shop and add something you love.</p>
          <div className="mt-8 flex flex-col sm:flex-row items-center justify-center gap-3">
            <Link href="/shop" className="btn-primary w-full sm:w-auto">
              Continue Shopping
            </Link>
            <Link href="/shop/merch" className="btn-secondary w-full sm:w-auto">
              Shop Kynda Merch
            </Link>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="section-padding pb-28 sm:pb-16">
      <div className="container-max">
        <div className="flex items-center justify-between">
          <h1 className="font-heading text-2xl sm:text-3xl font-bold text-espresso">
            Your Cart ({items.reduce((sum, i) => sum + i.quantity, 0)})
          </h1>
          <button
            onClick={() => {
              clearCart();
              toast("Cart cleared", "info");
            }}
            className="text-sm text-mocha transition-colors hover:text-forest focus-visible:ring-2 focus-visible:ring-forest rounded px-2 py-1"
          >
            Clear all
          </button>
        </div>

        <div className="mt-6 sm:mt-8 grid gap-6 lg:grid-cols-3">
          {/* Cart Items */}
          <div className="lg:col-span-2 space-y-3 sm:space-y-4">
            {items.map((item) => (
              <div
                key={`${item.product.id}-${JSON.stringify(item.selectedVariant)}`}
                className="flex gap-3 rounded-xl border border-latte/20 bg-card p-3 sm:gap-4 sm:p-4"
              >
                <Link href={`/shop/product/${item.product.slug}`} className="flex-shrink-0">
                  <ProductImage product={item.product} className="h-20 w-20 rounded-lg sm:h-24 sm:w-24" sizes="96px" />
                </Link>

                <div className="flex flex-1 flex-col justify-between">
                  <div>
                    <Link href={`/shop/product/${item.product.slug}`} className="font-medium text-sm sm:text-base text-espresso hover:text-forest transition-colors">
                      {item.product.name}
                    </Link>
                    <div className="mt-0.5 text-xs sm:text-sm text-mocha space-y-0.5">
                      {item.selectedVariant?.size && <p>Size: {item.selectedVariant.size}</p>}
                      {item.selectedVariant?.grind && <p>Grind: {item.selectedVariant.grind.replace(/-/g, " ")}</p>}
                      {item.selectedVariant?.color && <p>Color: {item.selectedVariant.color}</p>}
                    </div>
                  </div>

                  <div className="mt-2 flex items-center justify-between">
                    <div className="flex items-center gap-1 sm:gap-2">
                      <button onClick={() => updateQuantity(item.product.id, item.quantity - 1)} className="flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-full border border-latte bg-card text-espresso transition-colors hover:bg-latte/20" aria-label="Decrease quantity">
                        <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <span className="w-7 text-center text-sm font-medium">{item.quantity}</span>
                      <button onClick={() => updateQuantity(item.product.id, item.quantity + 1)} className="flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-full border border-latte bg-card text-espresso transition-colors hover:bg-latte/20" aria-label="Increase quantity">
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-sm sm:text-base font-semibold text-espresso">
                        {formatPrice(item.product.price_cents * item.quantity)}
                      </span>
                      <button onClick={() => handleRemove(item.product.id, item.product.name)} className="rounded-lg p-1.5 text-mocha transition-colors hover:bg-bronze/10 hover:text-forest" aria-label="Remove item">
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ))}

            {/* Loyalty Redemption Section */}
            <div className="pt-4">
              <LoyaltyRedemption customerEmail={email} subtotalCents={subtotal_cents} />
            </div>
          </div>

          {/* Order Summary */}
          <div className="sticky top-24 rounded-xl border border-latte/20 bg-card p-6">
            <h2 className="font-heading text-xl font-semibold text-espresso">Order Summary</h2>

            <div className="mt-4 space-y-3 text-sm">
              <div className="flex justify-between">
                <span className="text-mocha">Subtotal</span>
                <span className="font-medium text-espresso">{formatPrice(subtotal_cents)}</span>
              </div>

              {(discount_cents ?? 0) > 0 && (
                <div className="flex justify-between text-sage">
                  <span className="font-medium">Discount ({promo_code})</span>
                  <span className="font-medium">-{formatPrice(discount_cents ?? 0)}</span>
                </div>
              )}

              {loyalty_points_used > 0 && (
                <div className="flex justify-between text-sage">
                  <span className="font-medium">Loyalty Points ({loyalty_points_used} pts)</span>
                  <span className="font-medium">-{formatPrice(loyalty_value_cents || 0)}</span>
                </div>
              )}

              <div className="flex justify-between">
                <span className="text-mocha">Tax (8.25%)</span>
                <span className="font-medium text-espresso">{formatPrice(tax)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-mocha">Shipping</span>
                <span className="font-medium text-espresso">{shipping === 0 ? "Free" : formatPrice(shipping)}</span>
              </div>

              <div className="border-t border-latte/20 pt-3 flex justify-between text-base font-semibold">
                <span className="text-espresso">Total</span>
                <span className="text-espresso">{formatPrice(total)}</span>
              </div>
            </div>

            <div className="mt-6 space-y-4">
              <input
                type="email"
                name="email"
                placeholder="Your email for receipt"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="input-field w-full"
                autoComplete="email"
                required
              />

              {/* Payment method hints */}
              <div className="rounded-lg border border-latte/20 bg-latte/5 p-3">
                <p className="text-xs text-mocha text-center">
                  On the next screen you can pay with{" "}
                  <span className="font-medium text-espresso">Apple Pay</span>,{" "}
                  <span className="font-medium text-espresso">Google Pay</span>,{" "}
                  <span className="font-medium text-espresso">Link</span>, or card.
                  Mobile users can also scan their card with the camera.
                </p>
              </div>

              {/* Promo */}
              {promo_code ? (
                <div className="flex justify-between rounded-lg border border-sage/30 bg-sage/10 px-3 py-2 text-sm">
                  <span className="font-medium text-sage">{promo_code}</span>
                  <button onClick={removePromo} className="text-xs underline text-sage">Remove</button>
                </div>
              ) : (
                <div className="flex gap-2">
                  <input
                    type="text"
                    placeholder="Promo or gift card code"
                    value={promoCode}
                    onChange={(e) => setPromoCode(e.target.value)}
                    className="input-field flex-1"
                  />
                  <button onClick={handleApplyPromo} disabled={promoLoading} className="btn-secondary px-4 text-sm">
                    Apply
                  </button>
                </div>
              )}

              <button
                onClick={handleCheckout}
                disabled={loading || !email}
                className="btn-primary w-full py-3 flex items-center justify-center gap-2 disabled:opacity-70"
              >
                Checkout <ArrowRight className="h-4 w-4" />
              </button>
              <p className="text-[10px] text-mocha text-center">You will be redirected to Stripe to complete payment</p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
