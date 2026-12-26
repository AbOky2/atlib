import React, { useEffect, useRef } from 'react';
import { View, Text, Pressable, Animated, Easing, AccessibilityInfo, BackHandler } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Check } from 'lucide-react-native';
import * as Haptics from 'expo-haptics';

import { COLORS } from '../../src/lib/palette';

/**
 * The curtain between paying and tracking: one tick, one sentence, 1.4 s.
 *
 * It used to run three acts over 4.6 s. The customer has one question once the
 * order is gone — « what happens now? » — and only the tracking screen answers
 * it. Tap anywhere to go there at once.
 */
const DWELL_MS = 1400;

export default function OrderConfirmedScreen() {
    const { orderId } = useLocalSearchParams<{ orderId?: string }>();
    const disc = useRef(new Animated.Value(0)).current;
    const copy = useRef(new Animated.Value(0)).current;
    const doneRef = useRef(false);

    const goToTracking = () => {
        if (doneRef.current) return;
        doneRef.current = true;
        router.replace(orderId ? { pathname: '/tracking', params: { orderId } } : '/tracking');
    };

    useEffect(() => {
        AccessibilityInfo.announceForAccessibility('Commande envoyée. Le restaurant doit maintenant l’accepter.');
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        void AccessibilityInfo.isReduceMotionEnabled().catch(() => false).then((reduced) => {
            if (reduced) { disc.setValue(1); copy.setValue(1); return; }
            Animated.parallel([
                Animated.spring(disc, { toValue: 1, useNativeDriver: true, damping: 14, stiffness: 180 }),
                Animated.timing(copy, { toValue: 1, duration: 320, delay: 160, easing: Easing.out(Easing.quad), useNativeDriver: true }),
            ]).start();
        });
        const timer = setTimeout(goToTracking, DWELL_MS);
        // Android back must not resurface the checkout for an order already placed.
        const back = BackHandler.addEventListener('hardwareBackPress', () => { goToTracking(); return true; });
        return () => { clearTimeout(timer); back.remove(); };
        // Runs exactly once: animation values and the guard are stable refs.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    return (
        <Pressable
            className="flex-1 bg-surface items-center justify-center px-8"
            onPress={goToTracking}
            accessibilityRole="button"
            accessibilityLabel="Commande envoyée. Ouvrir le suivi"
        >
            <Animated.View
                className="rounded-full bg-success items-center justify-center"
                style={{ width: 96, height: 96, transform: [{ scale: disc }] }}
            >
                <Check color={COLORS.white} size={48} strokeWidth={3} />
            </Animated.View>
            <Animated.View className="items-center mt-6" style={{ opacity: copy }}>
                <Text className="text-h1 font-display tracking-tight text-ink text-center">Commande envoyée</Text>
                <View className="mt-2">
                    <Text className="text-body font-body text-ink-muted text-center">Le restaurant doit maintenant l’accepter.</Text>
                </View>
            </Animated.View>
        </Pressable>
    );
}
