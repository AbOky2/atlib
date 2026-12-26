import { View, Text } from 'react-native';

import { formatRating } from '../lib/format';

/** The rating as a quiet disc at the end of the name — read after it, never before. */
export function RatingBadge({ rating }: { rating: number | null | undefined }) {
    if (rating == null) return null;
    return (
        <View
            className="bg-fill-strong rounded-full items-center justify-center px-2"
            style={{ height: 28, minWidth: 36 }}
            accessible
            accessibilityLabel={`Note ${formatRating(rating)} sur 5`}
        >
            <Text className="text-caption font-labelbold text-ink">{formatRating(rating)}</Text>
        </View>
    );
}
