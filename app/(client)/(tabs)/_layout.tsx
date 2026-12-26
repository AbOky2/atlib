import React from 'react';
import { Tabs, useRouter } from 'expo-router';
import { View, Text, Pressable } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { House, Search, ShoppingBag, User, type LucideIcon } from 'lucide-react-native';
import * as Haptics from 'expo-haptics';

import { useCartStore } from '../../../src/store/cartStore';
import { useAuthStore } from '../../../src/store/authStore';
import { TAB_BAR_HEIGHT, tabBarInset } from '../../../src/components/ui';
import { COLORS } from '../../../src/lib/palette';

/**
 * The three destinations you can switch BETWEEN. Everything else — cart,
 * restaurant, checkout, tracking… — is pushed on top by the parent Stack.
 *
 * That separation is the point. Those screens used to be declared here as
 * `Tabs.Screen href: null`, which made the navigator treat a checkout step as a
 * sibling tab: transitions animated left or right depending on declaration
 * order, every screen stayed mounted for the whole session, and `router.replace`
 * between two of them could leave the navigator with nothing to draw — the blank
 * screen. The structure now says what it means.
 */
const BADGE_SIZE = 18;

/** One destination: glyph over its name. A label removes the guess an icon leaves. */
function NavItem({
    Icon,
    active,
    onPress,
    label,
    badge,
}: {
    Icon: LucideIcon;
    active: boolean;
    onPress: () => void;
    label: string;
    badge?: number;
}) {
    return (
        <Pressable
            onPress={onPress}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            accessibilityLabel={badge ? `${label}, ${badge} article${badge > 1 ? 's' : ''}` : label}
            className="flex-1 items-center justify-center active:opacity-60"
            style={{ height: TAB_BAR_HEIGHT, gap: 4 }}
        >
            <View>
                <Icon color={active ? COLORS.ink : COLORS.inkFaint} size={24} strokeWidth={active ? 2.4 : 1.8} />
                {badge ? (
                    <View
                        className="absolute bg-accent rounded-full items-center justify-center border-2 border-white"
                        style={{ top: -6, left: 14, minWidth: BADGE_SIZE, height: BADGE_SIZE, paddingHorizontal: 3 }}
                    >
                        <Text className="text-ink text-eyebrow font-labelbold">{badge > 9 ? '9+' : badge}</Text>
                    </View>
                ) : null}
            </View>
            <Text numberOfLines={1} maxFontSizeMultiplier={1.2} className={`text-eyebrow ${active ? 'font-labelbold text-ink' : 'font-label text-ink-faint'}`}>{label}</Text>
        </Pressable>
    );
}

function CustomTabBar({ state, navigation }: any) {
    const insets = useSafeAreaInsets();
    const cartItemCount = useCartStore((s) => s.getTotalItems());
    const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
    const router = useRouter();

    const currentRoute = state.routes[state.index]?.name;
    const isHome = currentRoute === 'home';
    const isExplore = currentRoute === 'explore';
    const isProfile = currentRoute === 'profile';

    const goTab = (name: string, authRequired = false) => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        if (authRequired && !isAuthenticated) {
            router.push('/login');
            return;
        }
        navigation.navigate(name);
    };

    return (
        <View
            className="absolute left-0 right-0 bottom-0 bg-surface border-t border-hairline flex-row"
            style={{ paddingBottom: tabBarInset(insets.bottom) }}
            accessibilityRole="tablist"
        >
            <NavItem Icon={House} active={isHome} onPress={() => goTab('home')} label="Accueil" />
            <NavItem Icon={Search} active={isExplore} onPress={() => goTab('explore')} label="Explorer" />
            {/* The cart is a pushed screen, not a tab — hence router.push. */}
            <NavItem
                Icon={ShoppingBag}
                active={false}
                onPress={() => {
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                    router.push('/cart');
                }}
                label="Panier"
                badge={cartItemCount}
            />
            <NavItem Icon={User} active={isProfile} onPress={() => goTab('profile', true)} label="Profil" />
        </View>
    );
}

export default function TabsLayout() {
    return (
        <Tabs
            tabBar={(props) => <CustomTabBar {...props} />}
            screenOptions={{ headerShown: false, tabBarShowLabel: false, animation: 'shift' }}
        >
            <Tabs.Screen name="home" options={{ title: 'Accueil' }} />
            <Tabs.Screen name="explore" options={{ title: 'Explorer' }} />
            <Tabs.Screen name="profile" options={{ title: 'Profil' }} />
        </Tabs>
    );
}
