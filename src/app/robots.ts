import type { MetadataRoute } from "next";

/** The Super Admin panel is private: nothing may be indexed. */
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: "*", disallow: "/" } };
}
