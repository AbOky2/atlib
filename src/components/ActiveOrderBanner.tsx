import React from 'react';
import { View, Text, Pressable } from 'react-native';
import { useRouter, usePathname } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuthStore } from '../store/authStore';
import { useUserOrders } from '../data/orders';
import { findActiveOrder, statusMeta, type OrderStatus } from '../lib/orderStatus';
import { shadowFloat } from '../lib/elevation';
import { COLORS } from '../lib/palette';
import { SCREEN_GUTTER, TAB_BAR_HEIGHT, tabBarInset } from './ui';
import { arrivalTimeLabel } from '../lib/eta';
import { ChevronRight } from 'lucide-react-native';
import { STEP_ICON } from '../../app/(client)/tracking';

// Only the tab screens carry the bar this banner rests on and reserve its
// height (useBottomClearance). Anywhere else it floats over the last row or the
// screen's own action bar.
const SHOW_BANNER_ON = ['/home', '/explore', '/profile'];

const BANNER_HEIGHT = 68;
const BANNER_GAP = 12;

/**
 * Bottom padding a tab screen must reserve so its last row is never hidden by
 * the tab bar — nor by this banner when an order is live.
 */
export function useBottomClearance(): number {
    const insets = useSafeAreaInsets();
    const user = useAuthStore((state) => state.user);
    const { data: orders } = useUserOrders(user?.id);
    return tabBarInset(insets.bottom) + TAB_BAR_HEIGHT + 16 + (findActiveOrder(orders) ? BANNER_HEIGHT + BANNER_GAP : 0);
}

export function ActiveOrderBanner() {
    const router = useRouter();
    const pathname = usePathname();
    const insets = useSafeAreaInsets();
    const user = useAuthStore(state => state.user);
    // Reads the shared orders cache; GlobalOrderSync owns the single realtime
    // subscription + polling that keeps it fresh, so no subscription is needed here.
    const { data: orders } = useUserOrders(user?.id);

    const activeOrder = findActiveOrder(orders);

    if (!activeOrder) return null;
    if (!SHOW_BANNER_ON.includes(pathname)) return null;

    // Same words and pictogram as the tracking screen — one vocabulary.
    const meta = statusMeta(activeOrder.status);
    // No promise before the restaurant has said yes.
    const arrival = activeOrder.accepted_at && activeOrder.eta_minutes != null
        ? arrivalTimeLabel(activeOrder.accepted_at, activeOrder.eta_minutes) : null;
    const Icon = STEP_ICON[activeOrder.status as OrderStatus] ?? STEP_ICON.PENDING;

    return (
        <Pressable
            onPress={() => router.navigate('/tracking')}
            accessibilityRole="button"
            accessibilityLabel={`${meta.headline}. Ouvrir le suivi de commande`}
            style={[{ bottom: tabBarInset(insets.bottom) + TAB_BAR_HEIGHT + BANNER_GAP, height: BANNER_HEIGHT, left: SCREEN_GUTTER, right: SCREEN_GUTTER, gap: 12 }, shadowFloat]}
            className="absolute z-40 bg-ink rounded-card flex-row items-center px-3 active:opacity-90"
        >
            <View className="flex-row items-center flex-1" style={{ gap: 12 }}>
                <View className="w-11 h-11 rounded-full bg-accent items-center justify-center">
                    <Icon color={COLORS.ink} size={22} strokeWidth={2.2} />
                </View>
                <View className="flex-1">
                    <Text className="text-on-dark font-title text-body tracking-tight" numberOfLines={1}>{meta.headline}</Text>
                    <Text className="text-on-dark-muted font-body text-label" numberOfLines={1}>{arrival ? `Arrivée vers ${arrival}` : activeOrder.restaurant_name || 'Voir le suivi'}</Text>
                </View>
            </View>
            <ChevronRight color={COLORS.onDarkMuted} size={20} strokeWidth={2} />
        </Pressable>
    );
}
