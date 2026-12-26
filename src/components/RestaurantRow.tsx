import React from 'react';
import { View, Text, Pressable } from 'react-native';

import { RemoteImage } from './RemoteImage';
import { ClosedBadge } from './ClosedBadge';
import { RatingBadge } from './RatingBadge';
import { formatRating } from '../lib/format';
import { isAcceptingOrders } from '../lib/availability';
import { SCREEN_GUTTER } from './ui';
import { formatXaf } from '../lib/pricing';

/** 80 pt thumbnail + 16 pt above and below. */
export const RESTAURANT_ROW_HEIGHT = 112;

interface RowRestaurant {
    id: string;
    name: string;
    genre: string | null;
    image_url: string | null;
    rating: number | null;
    is_accepting_orders?: boolean | null;
}

/**
 * THE restaurant list item — home, explore and favourites all draw this one.
 *
 * Fixed height so lists can be virtualised and told exactly how tall a row is.
 * The last line gives the delivery price, then the estimate for the customer's
 * address when one is known (a real number, from the locality table) — never an
 * invented per-restaurant delay.
 */
export function RestaurantRow({
    restaurant,
    estimate,
    deliveryFee,
    trailing,
    onPress,
    onPressIn,
}: {
    restaurant: RowRestaurant;
    /** « ~20 min », computed from the selected address; null when unknown. */
    estimate?: string | null;
    /** For the customer's neighbourhood; absent until an address is chosen. */
    deliveryFee?: number | null;
    /** Optional 44 pt control at the end of the row (favourites use it). */
    trailing?: React.ReactNode;
    onPress: () => void;
    onPressIn?: () => void;
}) {
    const open = isAcceptingOrders(restaurant);

    return (
        <Pressable
            onPress={onPress}
            onPressIn={onPressIn}
            accessibilityRole="button"
            accessibilityLabel={`${restaurant.name}, ${restaurant.genre ?? 'restaurant'}${open ? '' : ', fermé'}`}
            className="flex-row items-center active:opacity-70"
            style={{ gap: 16, height: RESTAURANT_ROW_HEIGHT, paddingHorizontal: SCREEN_GUTTER }}
        >
            <View className="w-20 h-20 rounded-chip overflow-hidden bg-fill-strong" style={{ opacity: open ? 1 : 0.45 }}>
                <RemoteImage uri={restaurant.image_url} displayWidth={80} className="w-full h-full" />
            </View>

            <View className="flex-1 justify-center">
                <View className="flex-row items-center" style={{ gap: 8 }}>
                    <Text numberOfLines={1} className="text-bodylg font-heading tracking-tight text-ink flex-shrink">
                        {restaurant.name}
                    </Text>
                    {!open && <ClosedBadge tone="onSurface" />}
                </View>

                <Text numberOfLines={1} className="text-label text-ink-muted font-body mt-1">
                    {/* A row that carries an action keeps the name whole: the rating joins the text. */}
                    {[trailing && restaurant.rating != null ? `★ ${formatRating(restaurant.rating)}` : null, restaurant.genre].filter(Boolean).join(' · ')}
                </Text>

                <Text numberOfLines={1} className="text-label text-ink-muted font-body">
                    {[deliveryFee != null ? `Livraison ${formatXaf(deliveryFee)}` : null, estimate].filter(Boolean).join(' · ') || 'Livré par le restaurant'}
                </Text>
            </View>
            {trailing ?? <RatingBadge rating={restaurant.rating} />}
        </Pressable>
    );
}
