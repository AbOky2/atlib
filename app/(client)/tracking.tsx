import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, ScrollView, Pressable, Animated, Platform, LayoutAnimation, UIManager, ActivityIndicator } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Check, ChevronDown, ChevronUp, ShoppingBag, Package, UtensilsCrossed, MapPin, LifeBuoy, Bike, ChefHat, Home, Clock, X, Smartphone, Phone, MessageSquare, Coins, type LucideIcon } from 'lucide-react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';

import { useAuthStore } from '../../src/store/authStore';
import { useCartStore } from '../../src/store/cartStore';
import { ORDER_ERRORS, updateOrderStatus, useUserOrders } from '../../src/data/orders';
import { cancellationMessage, selectTrackedOrder, statusIndex, statusMeta, STATUS_FLOW, STATUS_META, type OrderStatus } from '../../src/lib/orderStatus';
import { OrderRefreshError } from '../../src/components/OrderRefreshError';
import { reconcileOrderRow } from '../../src/lib/reconcile';
import type { CustomerOrder } from '../../src/data/types';
import { ScreenHeader, useHeaderOffset } from '../../src/components/ScreenHeader';
import { Button, Card, Divider, EmptyState, SummaryRow, TypeText, SCREEN_GUTTER, TOUCH_MIN } from '../../src/components/ui';
import { liveActivityRunning } from '../../src/lib/liveActivity';
import { arrivalTimeLabel } from '../../src/lib/eta';
import { changeToGive } from '../../src/lib/cash';
import { formatXaf } from '../../src/lib/pricing';
import { articlesLabel } from '../../src/lib/orderDisplay';
import { formatChadPhone } from '../../src/lib/phone';
import { COLORS } from '../../src/lib/palette';
import { openSupportChat, SUPPORT_ORDER_MESSAGE } from '../../src/lib/support';

if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
    UIManager.setLayoutAnimationEnabledExperimental(true);
}

/** One pictogram per step, shared with the history and the banner. */
export const STEP_ICON: Record<OrderStatus, LucideIcon> = {
    // A clock, not a receipt: that glyph carries a dollar sign.
    PENDING: Clock,
    ACCEPTED: Check,
    PREPARING: ChefHat,
    READY: Package,
    OUT_FOR_DELIVERY: Bike,
    DELIVERED: Home,
    CANCELLED: X,
};

/** Polling runs every 30–40 s: one missed read is not worth an alarm, several are. */
const STALE_ALERT_MS = 90_000;

/** Soft expanding ring used behind the live elements. */
function PulseRing({ size, color }: { size: number; color: string }) {
    const pulse = useRef(new Animated.Value(0)).current;
    useEffect(() => {
        const loop = Animated.loop(
            Animated.timing(pulse, { toValue: 1, duration: 1800, useNativeDriver: true }),
        );
        loop.start();
        return () => loop.stop();
    }, [pulse]);
    return (
        <Animated.View
            pointerEvents="none"
            style={{
                position: 'absolute',
                width: size,
                height: size,
                borderRadius: size / 2,
                backgroundColor: color,
                opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.35, 0] }),
                transform: [{ scale: pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.75] }) }],
            }}
        />
    );
}

/**
 * Status hero — the two answers a hungry customer opens this screen for: where
 * is my order, and when does it arrive. The arrival time is always written here:
 * it used to be left to the Dynamic Island, which a phone without one, an iPad,
 * or a customer who refused Live Activities never sees.
 */
function StatusHero({ status, reason, index, arrival }: { status: string; reason: string | null | undefined; index: number; arrival: string | null }) {
    const meta = statusMeta(status);
    const cancelled = status === 'CANCELLED';
    const delivered = status === 'DELIVERED';
    const color = delivered ? COLORS.success : COLORS.accent;

    return (
        <View className="pt-2 pb-6">
            <Text className="text-h1 font-display tracking-tight text-ink" accessibilityRole="header">
                {meta.headline}
            </Text>
            {arrival && !cancelled && !delivered ? (
                <TypeText variant="bodylg" className="mt-1">
                    Arrivée estimée vers <Text className="font-labelbold">{arrival}</Text>
                </TypeText>
            ) : null}
            {!cancelled ? (
                <View className="flex-row mt-4" style={{ gap: 4 }} accessible accessibilityRole="progressbar" accessibilityLabel={`Étape ${index + 1} sur ${STATUS_FLOW.length}`}>
                    {STATUS_FLOW.map((step, i) => (
                        <View key={step} className="flex-1 bg-fill-strong rounded-full overflow-hidden" style={{ height: 4 }}>
                            {i < index || delivered ? <View className="flex-1" style={{ backgroundColor: color }} /> : i === index ? <LiveSegment color={color} /> : null}
                        </View>
                    ))}
                </View>
            ) : null}
            <TypeText tone="secondary" className="mt-3">
                {cancelled
                    ? `${cancellationMessage(reason)}${reason === 'NO_RESPONSE' ? '' : ' Aucun montant ne vous sera demandé.'}`
                    : status === 'PENDING' ? `${meta.description} Sans réponse sous 20 minutes environ, elle est annulée sans frais.` : meta.description}
            </TypeText>
        </View>
    );
}

/** The step under way: its segment fills, again and again, until the next one. */
function LiveSegment({ color }: { color: string }) {
    const progress = useRef(new Animated.Value(0)).current;
    useEffect(() => {
        const loop = Animated.loop(Animated.sequence([
            Animated.timing(progress, { toValue: 1, duration: 1400, useNativeDriver: true }),
            Animated.timing(progress, { toValue: 0, duration: 500, delay: 300, useNativeDriver: true }),
        ]));
        loop.start();
        return () => loop.stop();
    }, [progress]);
    return <Animated.View className="flex-1" style={{ backgroundColor: color, opacity: progress.interpolate({ inputRange: [0, 1], outputRange: [0.35, 1] }) }} />;
}

/** Diameter of a step node. */
const NODE = 32;

/** One node of the vertical step tracker. */
function TimelineStep({
    status,
    state,
    last,
}: {
    status: OrderStatus;
    state: 'done' | 'current' | 'upcoming';
    last: boolean;
}) {
    const meta = STATUS_META[status];
    const Icon = STEP_ICON[status];
    const done = state === 'done';
    const current = state === 'current';

    return (
        <View className="flex-row" accessibilityLabel={`${meta.headline}, ${current ? 'étape en cours' : done ? 'terminée' : 'à venir'}`}>
            {/* Node + connector */}
            <View className="items-center" style={{ width: NODE }}>
                <View className="items-center justify-center" style={{ width: NODE, height: NODE }}>
                    {current && <PulseRing size={NODE} color={COLORS.accent} />}
                    <View
                        className="items-center justify-center rounded-full"
                        style={{
                            width: NODE,
                            height: NODE,
                            backgroundColor: done ? COLORS.ink : current ? COLORS.accent : COLORS.surface,
                            borderWidth: done || current ? 0 : 2,
                            borderColor: COLORS.hairline,
                        }}
                    >
                        {done ? (
                            <Check color={COLORS.white} size={14} strokeWidth={2.8} />
                        ) : (
                            <Icon color={current ? COLORS.white : COLORS.inkFaint} size={14} strokeWidth={2.2} />
                        )}
                    </View>
                </View>
                {!last && (
                    <View
                        className="flex-1"
                        style={{ width: 2, backgroundColor: done ? COLORS.ink : COLORS.hairline }}
                    />
                )}
            </View>

            {/* Copy */}
            <View className={`flex-1 pl-3 ${last ? '' : 'pb-5'}`} style={{ paddingTop: 5 }}>
                <Text className={`text-body tracking-tight ${current ? 'font-title text-ink' : done ? 'font-heading text-ink' : 'font-heading text-ink-faint'}`}>
                    {done && status === 'PENDING' ? 'Commande envoyée' : meta.headline}
                </Text>
            </View>
        </View>
    );
}

function InfoRow({ icon: Icon, label, value, muted = false }: { icon: LucideIcon; label: string; value: string; muted?: boolean }) {
    return (
        <View className="flex-row items-start" style={{ gap: 16 }}>
            <View className="w-10 h-10 rounded-full bg-fill items-center justify-center">
                <Icon color={COLORS.ink} size={18} strokeWidth={2} />
            </View>
            <View className="flex-1">
                <TypeText variant="eyebrow" tone="tertiary">{label}</TypeText>
                <TypeText variant={muted ? 'body' : 'bodylg'} tone={muted ? 'secondary' : 'primary'} className={`mt-1 ${muted ? '' : 'font-heading'}`} numberOfLines={3}>{value}</TypeText>
            </View>
        </View>
    );
}

export default function TrackingScreen() {
    const insets = useSafeAreaInsets();
    const headerOffset = useHeaderOffset();
    const queryClient = useQueryClient();
    const [isOrderDetailsExpanded, setIsOrderDetailsExpanded] = useState(false);
    const [mutating, setMutating] = useState(false);
    const mutationInFlight = useRef(false);
    const [activityRunning, setActivityRunning] = useState(false);
    const user = useAuthStore(state => state.user);
    const showToast = useCartStore(state => state.showToast);
    const showDialog = useCartStore(state => state.showDialog);

    const { data: orders, isLoading, isError, isFetching, dataUpdatedAt, refetch } = useUserOrders(user?.id);
    const { orderId } = useLocalSearchParams<{ orderId?: string }>();

    // If a specific order was opened (e.g. from history), show it; otherwise the
    // first active order (or the most recent).
    const activeOrder = selectTrackedOrder(orders, orderId);

    // An order opened by reference (confirmation, push) may not be in the cache
    // yet: read once more before ever answering « introuvable ».
    const missingId = user && orders && orderId !== undefined && !activeOrder ? orderId : null;
    const [checkedId, setCheckedId] = useState<string | null>(null);
    useEffect(() => {
        if (!missingId || checkedId === missingId) return;
        let cancelled = false;
        void refetch().finally(() => { if (!cancelled) setCheckedId(missingId); });
        return () => { cancelled = true; };
    }, [missingId, checkedId, refetch]);
    const searching = isLoading || (missingId !== null && checkedId !== missingId);

    const neighborhood = activeOrder?.delivery_zone || '';
    // Same computation the Live Activity uses, so the two can never disagree.
    const arrival = activeOrder?.eta_minutes != null ? arrivalTimeLabel(activeOrder.accepted_at ?? activeOrder.created_at, activeOrder.eta_minutes) : null;
    const index = activeOrder ? statusIndex(activeOrder.status) : 0;
    const cancelled = activeOrder?.status === 'CANCELLED';
    const delivered = activeOrder?.status === 'DELIVERED';
    const live = !!activeOrder && !cancelled && !delivered;
    const change = activeOrder ? changeToGive(activeOrder.total_xaf ?? 0, activeOrder.cash_paid_with_xaf) : null;

    // Re-check on every status change: the activity starts at confirmation and
    // ends when the order does.
    useEffect(() => {
        setActivityRunning(liveActivityRunning());
    }, [activeOrder?.status, activeOrder?.id]);

    // Let the timeline glide when the status advances (poll or realtime push).
    const prevIndex = useRef(index);
    useEffect(() => {
        if (prevIndex.current !== index) {
            LayoutAnimation.configureNext({
                duration: 420,
                update: { type: LayoutAnimation.Types.spring, springDamping: 0.85 },
            });
            if (index > prevIndex.current) {
                Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            }
            prevIndex.current = index;
        }
    }, [index]);

    const items = useMemo(
        () =>
            activeOrder?.order_items?.map((oi) => ({
                id: oi.id,
                name: oi.name || 'Article',
                note: oi.note,
                price: oi.price_xaf ?? 0,
                quantity: oi.qty ?? 1,
            })) ?? [],
        [activeOrder?.order_items],
    );

    const articleCount = items.reduce((sum, i) => sum + i.quantity, 0);
    const orderTotal = activeOrder ? (activeOrder.total_xaf ?? 0) : 0;
    // From the order itself, not from today's tariff: a past receipt must not change.
    const subtotal = activeOrder?.subtotal_xaf ?? items.reduce((sum, i) => sum + i.price * i.quantity, 0);
    const deliveryFee = activeOrder?.delivery_fee_xaf ?? 0;
    const serviceFee = orderTotal - subtotal - deliveryFee;

    /** Conditional transition owned by the customer: cancel while PENDING, or confirm reception. */
    const customerTransition = async (to: 'CANCELLED' | 'DELIVERED', from: 'PENDING' | 'OUT_FOR_DELIVERY', successMessage: string) => {
        if (!activeOrder?.id || mutationInFlight.current || !user) return;
        if (useAuthStore.getState().user?.id !== user.id) return;
        mutationInFlight.current = true;
        setMutating(true);
        try {
            const updated = await updateOrderStatus(activeOrder.id, to, from);
            if (useAuthStore.getState().user?.id !== user.id) return;
            queryClient.setQueryData<CustomerOrder[]>(['orders', user.id], old => reconcileOrderRow(old, updated));
            void queryClient.invalidateQueries({ queryKey: ['orders', user.id] });
            showToast(successMessage, 'success');
        } catch (error: any) {
            if (useAuthStore.getState().user?.id !== user.id) return;
            if (error?.message === ORDER_ERRORS.STATUS_CONFLICT) {
                // PostgREST answers « no row » both when the status moved and when a
                // policy refused the write. Re-read before choosing the sentence: a
                // status that has NOT moved is a refusal, not a race.
                const fresh = await refetch();
                const current = fresh.data?.find((o) => o.id === activeOrder.id)?.status;
                if (current === from) showToast('Modification refusée. Contactez l’assistance si cela persiste.', 'error');
                else showToast('La commande a changé entre-temps. Suivi actualisé.', 'info');
            } else {
                showToast('Action impossible pour le moment. Vérifiez votre connexion et réessayez.', 'error');
            }
        } finally {
            mutationInFlight.current = false;
            setMutating(false);
        }
    };

    const handleCancelOrder = () => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
        showDialog({
            title: 'Annuler la commande ?',
            message: 'Cette action est définitive. Le restaurant ne préparera pas votre commande.',
            confirmText: 'Oui, annuler',
            cancelText: 'Garder ma commande',
            destructive: true,
            onConfirm: () => { void customerTransition('CANCELLED', 'PENDING', 'Commande annulée.'); },
        });
    };

    const handleConfirmReception = () => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
        showDialog({
            title: 'Commande reçue ?',
            message: 'Confirmez seulement une fois le repas entre vos mains.',
            confirmText: 'Oui, je l’ai reçue',
            cancelText: 'Pas encore',
            onConfirm: () => { void customerTransition('DELIVERED', 'OUT_FOR_DELIVERY', 'Bon appétit !'); },
        });
    };

    if (!activeOrder) {
        const title = !user ? 'Connectez-vous' : searching ? 'Chargement du suivi…' : isError ? 'Suivi indisponible' : orderId !== undefined ? 'Commande introuvable' : 'Aucune commande';
        const message = !user ? 'Connectez-vous au compte utilisé pour cette commande.' : searching ? 'Nous récupérons votre commande.' : isError ? 'Vérifiez votre connexion puis réessayez.' : orderId !== undefined ? 'Cette commande n’est pas disponible dans ce compte.' : 'Votre prochaine commande apparaîtra ici, avec son suivi en direct.';
        return (
            <View className="flex-1 bg-background">
                <ScreenHeader title="Suivi" back="close" onBack={() => router.replace('/home')} />
                <View className="flex-1 items-center" style={{ paddingTop: headerOffset + 64 }}>
                    {searching ? <ActivityIndicator color={COLORS.ink} className="mb-6" /> : null}
                    <EmptyState
                        icon={Package}
                        title={title}
                        message={message}
                        action={
                            searching
                                ? undefined
                                : user && isError
                                ? <OrderRefreshError busy={isFetching} retry={() => { void refetch(); }} />
                                : <Button label={user ? 'Mes commandes' : 'Se connecter'} variant="secondary" onPress={() => router.replace(user ? '/orders' : '/login')} />
                        }
                    />
                </View>
            </View>
        );
    }

    const stepState = (i: number): 'done' | 'current' | 'upcoming' => {
        if (delivered) return i <= index ? 'done' : 'upcoming';
        if (i < index) return 'done';
        if (i === index) return 'current';
        return 'upcoming';
    };

    return (
        <View className="flex-1 bg-background">
            <ScreenHeader
                title="Suivi"
                back="close"
                onBack={() => router.replace('/home')}
                right={
                    <Pressable
                        onPress={() => {
                            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                            void openSupportChat(SUPPORT_ORDER_MESSAGE);
                        }}
                        accessibilityRole="button"
                        accessibilityLabel="Contacter l'assistance"
                        className="px-4 rounded-full bg-fill flex-row items-center active:scale-95"
                        style={{ gap: 8, height: TOUCH_MIN }}
                    >
                        <LifeBuoy color={COLORS.ink} size={18} strokeWidth={2} />
                        <Text className="text-label font-labelbold text-ink">Aide</Text>
                    </Pressable>
                }
            />

            <ScrollView
                className="flex-1"
                contentContainerStyle={{
                    paddingHorizontal: SCREEN_GUTTER,
                    paddingTop: headerOffset + 16,
                    paddingBottom: Math.max(insets.bottom, 24) + 24,
                }}
                showsVerticalScrollIndicator={false}
            >
                {isError && Date.now() - dataUpdatedAt > STALE_ALERT_MS ? <OrderRefreshError busy={isFetching} retry={() => { void refetch(); }} /> : null}
                <StatusHero status={activeOrder.status} reason={activeOrder.cancellation_reason} index={index} arrival={activeOrder.accepted_at ? arrival : null} />

                {/* Live Activity hint — shown ONLY when one is really running,
                    so the app never claims a lock-screen tracker it doesn't have. */}
                {live && Platform.OS === 'ios' && index >= 1 && activityRunning && (
                    <View className="flex-row items-center bg-fill rounded-card px-4 py-3 mb-6" style={{ gap: 12 }}>
                        <View className="w-9 h-9 rounded-full bg-ink items-center justify-center">
                            <Smartphone color={COLORS.white} size={16} strokeWidth={2} />
                        </View>
                        <Text className="flex-1 text-label font-body text-ink-muted">
                            Heure d’arrivée et progression en direct sur votre{' '}
                            <Text className="font-labelbold text-ink">écran verrouillé</Text> et la{' '}
                            <Text className="font-labelbold text-ink">Dynamic Island</Text>.
                        </Text>
                    </View>
                )}

                {/* Reception — the customer closes the loop if the kitchen forgets to. */}
                {activeOrder.status === 'OUT_FOR_DELIVERY' && (
                    <Button label="J’ai reçu ma commande" onPress={handleConfirmReception} loading={mutating} className="mb-6" />
                )}

                {/* Step tracker — gone once delivered: every tick is behind, the receipt matters. */}
                {!cancelled && activeOrder.status !== 'DELIVERED' && (
                    <Card className="p-4 mb-4">
                        <TypeText variant="h3" className="mb-4 font-title" accessibilityRole="header">Progression</TypeText>
                        {STATUS_FLOW.map((status, i) => (
                            <TimelineStep
                                key={status}
                                status={status}
                                state={stepState(i)}
                                last={i === STATUS_FLOW.length - 1}
                            />
                        ))}
                    </Card>
                )}

                {/* Route and delivery details */}
                <Card className="p-5 mb-6" style={{ gap: 16 }}>
                    <InfoRow icon={UtensilsCrossed} label="Restaurant" value={activeOrder.restaurant_name || 'Restaurant'} />
                    <Divider />
                    <InfoRow icon={MapPin} label="Livraison" value={activeOrder.delivery_address || neighborhood || 'Votre adresse'} />
                    {activeOrder.delivery_note ? <InfoRow icon={MessageSquare} label="Consigne" value={activeOrder.delivery_note} muted /> : null}
                    {activeOrder.customer_phone ? <InfoRow icon={Phone} label="Numéro à joindre" value={formatChadPhone(activeOrder.customer_phone)} muted /> : null}
                    {live ? (
                        <InfoRow
                            icon={Coins}
                            label="Paiement en espèces"
                            value={activeOrder.cash_paid_with_xaf
                                ? `Vous payez avec ${formatXaf(activeOrder.cash_paid_with_xaf)}${change && change > 0 ? ` · ${formatXaf(change)} à vous rendre` : ''}`
                                : 'Vous avez l’appoint'}
                            muted
                        />
                    ) : null}
                </Card>

                {/* Order summary */}
                {items.length > 0 && (
                    <Card className="overflow-hidden mb-6">
                        <Pressable
                            onPress={() => {
                                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                                setIsOrderDetailsExpanded(!isOrderDetailsExpanded);
                            }}
                            accessibilityRole="button"
                            accessibilityState={{ expanded: isOrderDetailsExpanded }}
                            accessibilityLabel={`Détails de la commande, ${articlesLabel(articleCount)}, total ${formatXaf(orderTotal)}`}
                            className="w-full px-5 py-5 flex-row justify-between items-center active:bg-fill"
                        >
                            <View className="flex-row items-center" style={{ gap: 12 }}>
                                <ShoppingBag color={COLORS.ink} size={20} strokeWidth={2} />
                                <Text className="font-labelbold text-body tracking-tight text-ink">
                                    Détails · {articlesLabel(articleCount)}
                                </Text>
                            </View>
                            <View className="flex-row items-center" style={{ gap: 12 }}>
                                <Text className="text-body font-title text-ink">{formatXaf(orderTotal)}</Text>
                                {isOrderDetailsExpanded
                                    ? <ChevronUp color={COLORS.inkFaint} size={20} strokeWidth={2} />
                                    : <ChevronDown color={COLORS.inkFaint} size={20} strokeWidth={2} />}
                            </View>
                        </Pressable>

                        {isOrderDetailsExpanded && (
                            <View className="px-5 pb-5 border-t border-hairline">
                                <View className="pt-4" style={{ gap: 12 }}>
                                    {items.map((item) => (
                                        <View key={item.id} className="flex-row justify-between items-start">
                                            <View className="flex-row items-start flex-1 pr-4" style={{ gap: 12 }}>
                                                <View className="w-7 h-7 bg-fill rounded-chip items-center justify-center">
                                                    <Text className="text-caption font-labelbold text-ink">{item.quantity}</Text>
                                                </View>
                                                <View className="flex-1">
                                                    <TypeText numberOfLines={2}>{item.name}</TypeText>
                                                    {item.note ? <TypeText variant="caption" tone="secondary">{item.note}</TypeText> : null}
                                                </View>
                                            </View>
                                            <Text className="text-body font-labelbold text-ink tracking-tight">
                                                {formatXaf(item.price * item.quantity)}
                                            </Text>
                                        </View>
                                    ))}
                                </View>
                                {/* The fees, or the lines above never add up to the total. */}
                                <View className="pt-4 mt-4 border-t border-hairline" style={{ gap: 12 }}>
                                    <SummaryRow label="Sous-total" value={formatXaf(subtotal)} />
                                    {/* Orders placed before the restaurants took over delivery. */}
                                    {deliveryFee > 0 ? <SummaryRow label="Frais de livraison" value={formatXaf(deliveryFee)} /> : null}
                                    {serviceFee > 0 ? <SummaryRow label="Frais de service" value={formatXaf(serviceFee)} /> : null}
                                    <SummaryRow label="Total" value={formatXaf(orderTotal)} emphasis />
                                </View>
                            </View>
                        )}
                    </Card>
                )}

                {/* Cancel — only while the restaurant hasn't accepted yet (PENDING). */}
                {activeOrder.status === 'PENDING' && (
                    <View className="mt-2 mb-4">
                        <Button label="Annuler la commande" variant="destructive" onPress={handleCancelOrder} loading={mutating} />
                        <TypeText variant="caption" tone="tertiary" className="text-center mt-3">
                            Possible tant que le restaurant n’a pas accepté.
                        </TypeText>
                    </View>
                )}

                {/* Terminal states — back home CTA */}
                {(delivered || cancelled) && (
                    <Button
                        label={delivered ? 'Commander à nouveau' : 'Retour à l’accueil'}
                        onPress={() => router.replace('/home')}
                        className="mb-4"
                    />
                )}
            </ScrollView>
        </View>
    );
}
