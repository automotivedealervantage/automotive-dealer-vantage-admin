import NextLink from "next/link";
import type { ComponentProps } from "react";

/**
 * Link for the DMS and the employee app. Next.js normally loads every visible
 * link in the background; here each of those costs database reads (session
 * checks), so pages load only when they are opened.
 */
export default function Link(props: ComponentProps<typeof NextLink>) {
  return <NextLink prefetch={false} {...props} />;
}
