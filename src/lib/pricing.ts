/**
 * Single source of truth for fees + price formatting.
 *
 * Naakul charges a service fee and nothing else: each restaurant delivers its
 * own orders, so the app neither sets nor collects a delivery fee.
 *
 * The server recomputes the total in create_order and refuses any other amount:
 * change SERVICE_FEE_XAF here only together with v_service_fee in SQL.
 */
export const SERVICE_FEE_XAF = 500;

/** Total the customer pays: subtotal + service fee (0 when the cart is empty). */
export const computeOrderTotal = (subtotal: number) =>
    subtotal > 0 ? subtotal + SERVICE_FEE_XAF : 0;

/**
 * Consistent XAF formatting used across the app: « 3 500 F ».
 *
 * `fr-FR` groups thousands with a NARROW no-break space (U+202F). Manrope has no
 * glyph for it, so the price read « 3500 F » in every title while Inter showed
 * « 3 500 F » in the body — the same amount, two spellings. A regular no-break
 * space exists in both faces.
 */
export const formatXaf = (price: number | null | undefined) =>
    new Intl.NumberFormat('fr-FR').format(price ?? 0).replace(/[\u202f\u00a0 ]/g, '\u00a0') + '\u00a0F';
