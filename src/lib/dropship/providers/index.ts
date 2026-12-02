/**
 * Unified Dropship Provider Registry & Multi-Vendor Catalog
 */

import { PRINTFUL_CATALOG } from "@/lib/printful/catalog";
import { EXTENDED_MULTIVENDOR_CATALOG } from "../catalog-3d-and-multivendor";
import { printfulProductToDropshipProduct } from "../placement-spec";
import type {
  DropshipProduct,
  DropshipProviderAdapter,
  DropshipProviderId,
} from "../types";
import { PrintfulAdapter } from "./printful-adapter";
import { GelatoAdapter, PrintifyAdapter } from "./printify-gelato-adapters";
import {
  CraftCloudAdapter,
  InHouseFabAdapter,
  Slant3DAdapter,
} from "./fab-3d-adapters";

const ADAPTERS: Record<DropshipProviderId, DropshipProviderAdapter> = {
  printful: new PrintfulAdapter(),
  printify: new PrintifyAdapter(),
  gelato: new GelatoAdapter(),
  slant3d: new Slant3DAdapter(),
  craftcloud: new CraftCloudAdapter(),
  in_house_fab: new InHouseFabAdapter(),
};

export function getDropshipAdapter(
  provider: DropshipProviderId
): DropshipProviderAdapter {
  return ADAPTERS[provider];
}

export function listDropshipProviders() {
  return Object.values(ADAPTERS).map((a) => ({
    id: a.id,
    name: a.name,
    supports3D: a.supports3D,
    configured: a.isConfigured(),
  }));
}

let _cachedCatalog: DropshipProduct[] | null = null;

/**
 * Full unified customizable catalog: all 13 verified Printful blanks +
 * Printify/Gelato multi-vendor blanks + Slant 3D / Craftcloud / In-House Fab 3D goods.
 */
export function getUnifiedDropshipCatalog(): DropshipProduct[] {
  if (!_cachedCatalog) {
    const printfulUnified = PRINTFUL_CATALOG.map(printfulProductToDropshipProduct);
    _cachedCatalog = [...printfulUnified, ...EXTENDED_MULTIVENDOR_CATALOG];
  }
  return _cachedCatalog;
}

export function findDropshipProduct(productId: string): DropshipProduct | undefined {
  return getUnifiedDropshipCatalog().find((p) => p.id === productId);
}
