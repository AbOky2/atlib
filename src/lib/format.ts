/** « 4,8 » — French decimal comma, always one decimal so ratings align. */
export const formatRating = (rating: number): string => rating.toFixed(1).replace('.', ',');
