import React, { useEffect, useRef, useState } from 'react';
import { Text, Platform, View, Animated, AccessibilityInfo, Keyboard } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CheckCircle2, XCircle, Info } from 'lucide-react-native';
import { useCartStore } from '../store/cartStore';
import { shadowFloat } from '../lib/elevation';
import { COLORS } from '../lib/palette';
import { BOTTOM_BAR_CLEARANCE, SCREEN_GUTTER } from './ui';

const HIDDEN_SHIFT = 24;

const TOAST_ICON = {
    success: { Icon: CheckCircle2, color: COLORS.white },
    error: { Icon: XCircle, color: COLORS.dangerSoft },
    info: { Icon: Info, color: COLORS.accentSoft },
} as const;

/**
 * The app's single transient message. Announced to screen readers, never only shown.
 *
 * It rises from the bottom, just above the action bar or the tabs: at the top it
 * covered the back button and the title on every screen. An open keyboard lifts
 * it, so a form error is never hidden behind the keys.
 */
export default function Toast() {
    const toastMessage = useCartStore(state => state.toastMessage);
    const toastType = useCartStore(state => state.toastType);
    const insets = useSafeAreaInsets();

    const translateY = useRef(new Animated.Value(HIDDEN_SHIFT)).current;
    const opacity = useRef(new Animated.Value(0)).current;

    useEffect(() => {
        if (toastMessage) {
            AccessibilityInfo.announceForAccessibility(toastMessage);
            Animated.parallel([
                Animated.spring(translateY, { toValue: 0, useNativeDriver: true, damping: 15, stiffness: 150 }),
                Animated.timing(opacity, { toValue: 1, duration: 200, useNativeDriver: true }),
            ]).start();
        } else {
            Animated.parallel([
                Animated.spring(translateY, { toValue: HIDDEN_SHIFT, useNativeDriver: true, damping: 15, stiffness: 150 }),
                Animated.timing(opacity, { toValue: 0, duration: 200, useNativeDriver: true }),
            ]).start();
        }
    }, [toastMessage, translateY, opacity]);

    const [keyboard, setKeyboard] = useState(0);
    useEffect(() => {
        const shown = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', (e) => setKeyboard(e.endCoordinates.height));
        const hidden = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setKeyboard(0));
        return () => { shown.remove(); hidden.remove(); };
    }, []);
    // Android already shrinks the window above the keyboard.
    const bottom = keyboard > 0 ? (Platform.OS === 'ios' ? keyboard : 0) + 12 : insets.bottom + BOTTOM_BAR_CLEARANCE;

    const { Icon, color } = TOAST_ICON[toastType] ?? TOAST_ICON.success;

    // The store clears the message to dismiss; the pill keeps the last words
    // while it slides away instead of collapsing to a lone icon mid-flight.
    const lastMessage = useRef(toastMessage);
    if (toastMessage) lastMessage.current = toastMessage;

    return (
        <Animated.View
            pointerEvents="none"
            accessibilityLiveRegion="polite"
            style={{ position: 'absolute', bottom, left: SCREEN_GUTTER, right: SCREEN_GUTTER, zIndex: 9999, transform: [{ translateY }], opacity }}
        >
            <View
                className="flex-row items-center rounded-chip"
                style={[{ gap: 12 }, { backgroundColor: COLORS.ink, paddingHorizontal: 16, paddingVertical: 14 }, shadowFloat]}
            >
                <Icon color={color} size={18} strokeWidth={2} />
                <Text className="text-label font-labelbold text-on-dark" style={{ flexShrink: 1 }}>{lastMessage.current}</Text>
            </View>
        </Animated.View>
    );
}
