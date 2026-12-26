import React, { useEffect, useRef } from 'react';
import { Animated, View } from 'react-native';

import { CARD_GAP, CARD_PHOTO_RATIO } from './RestaurantCard';
import { RESTAURANT_ROW_HEIGHT } from './RestaurantRow';
import { SCREEN_GUTTER } from './ui';

/**
 * Loading placeholders drawn at the exact geometry of what replaces them.
 *
 * A spinner says « wait »; a skeleton says what is coming, and nothing jumps
 * when it arrives. One shared pulse per screen, on the native driver.
 */
function Pulse({ children, label }: { children: React.ReactNode; label: string }) {
    const opacity = useRef(new Animated.Value(1)).current;
    useEffect(() => {
        const loop = Animated.loop(Animated.sequence([
            Animated.timing(opacity, { toValue: 0.45, duration: 700, useNativeDriver: true }),
            Animated.timing(opacity, { toValue: 1, duration: 700, useNativeDriver: true }),
        ]));
        loop.start();
        return () => loop.stop();
    }, [opacity]);
    return <Animated.View style={{ opacity }} accessible accessibilityRole="progressbar" accessibilityLabel={label}>{children}</Animated.View>;
}

const Bar = ({ width, height = 14, top = 0 }: { width: number | `${number}%`; height?: number; top?: number }) => (
    <View className="bg-fill-strong rounded-full" style={{ width, height, marginTop: top }} />
);

export function RestaurantCardsSkeleton({ width }: { width: number }) {
    return (
        <Pulse label="Chargement des restaurants">
            {[0, 1].map((i) => (
                <View key={i} style={{ paddingHorizontal: SCREEN_GUTTER, marginBottom: CARD_GAP }}>
                    <View className="bg-fill-strong rounded-card" style={{ height: Math.round(width * CARD_PHOTO_RATIO) }} />
                    <Bar width="55%" height={18} top={16} />
                    <Bar width="75%" top={8} />
                </View>
            ))}
        </Pulse>
    );
}

export function RestaurantRowsSkeleton() {
    return (
        <Pulse label="Chargement des restaurants">
            {[0, 1, 2, 3].map((i) => (
                <View key={i} className="flex-row items-center" style={{ height: RESTAURANT_ROW_HEIGHT, gap: 16, paddingHorizontal: SCREEN_GUTTER }}>
                    <View className="w-20 h-20 bg-fill-strong rounded-chip" />
                    <View className="flex-1"><Bar width="65%" height={16} /><Bar width="85%" top={10} /></View>
                </View>
            ))}
        </Pulse>
    );
}

export function MenuSkeleton() {
    return (
        <Pulse label="Chargement de la carte">
            {[0, 1, 2].map((i) => (
                <View key={i} className="flex-row py-4" style={{ gap: 16 }}>
                    <View className="flex-1"><Bar width="70%" height={16} top={4} /><Bar width="30%" top={10} /><Bar width="95%" top={10} /></View>
                    <View className="bg-fill-strong rounded-chip" style={{ width: 112, height: 112 }} />
                </View>
            ))}
        </Pulse>
    );
}
