/**
 * How an order is named and counted, the same on both sides of the phone call.
 * The customer used to read eight characters and the kitchen five.
 */
export const orderReference = (id: string): string => `#${id.slice(0, 5).toUpperCase()}`;

/** Articles, not lines: two burgers and a chicken make three. */
export const countArticles = (lines: readonly { qty?: number | null }[] | null | undefined): number =>
    (lines ?? []).reduce((sum, line) => sum + (line.qty ?? 0), 0);

export const articlesLabel = (count: number): string => `${count} article${count > 1 ? 's' : ''}`;
