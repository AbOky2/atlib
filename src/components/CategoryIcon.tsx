import { SvgXml } from 'react-native-svg';

import { ALL_CATEGORY_ID } from '../lib/categories';
import { CUISINE_ART } from '../assets/cuisineArt';

/**
 * The cuisine glyph of the rail: one of our own drawings.
 * One drawing per category id; an unknown id falls back to « Tout ».
 */
export function CategoryIcon({ id, size = 44 }: { id: string; size?: number }) {
    const xml = CUISINE_ART[id] ?? CUISINE_ART[ALL_CATEGORY_ID];
    return <SvgXml xml={xml} width={size} height={size} />;
}
