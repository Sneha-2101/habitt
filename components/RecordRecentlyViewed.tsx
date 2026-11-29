"use client";

import { useEffect } from "react";
import { recordRecentlyViewed } from "@/lib/recently-viewed";

export default function RecordRecentlyViewed({
  product,
}: {
  product: {
    id: string;
    name: string;
    slug: string;
    price: number;
    category: string;
    imageUrl?: string;
  };
}) {
  useEffect(() => {
    recordRecentlyViewed(product);
  }, [product]);

  return null;
}
