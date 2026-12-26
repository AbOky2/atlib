/**
 * Single source of truth for fees + price formatting.
 *
 * Naakul keeps the service fee; the delivery fee goes to the restaurant, which
 * delivers its own orders. That one depends on the distance between two
 * neighbourhoods and is read from the server (useDeliveryFees), never computed
 * here: a tariff can change without publishing the app.
 *
 * The server recomputes the total in create_order and refuses any other amount:
 * change SERVICE_FEE_XAF here only together with v_service_fee in SQL.
 */
export const SERVICE_FEE_XAF = 500;

/** Total the customer pays: subtotal + delivery + service (0 when the cart is empty). */
export const computeOrderTotal = (subtotal: number, deliveryFee: number) =>
    subtotal > 0 ? subtotal + deliveryFee + SERVICE_FEE_XAF : 0;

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
