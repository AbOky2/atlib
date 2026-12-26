import React, { useRef, useState } from 'react';
import { View, Text, ScrollView, Pressable } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Banknote, ShieldCheck, Clock, MapPin, Pencil, MessageSquare, Phone, Coins } from 'lucide-react-native';
import { router } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { useQueryClient } from '@tanstack/react-query';

import { useCartStore } from '../../src/store/cartStore';
import { useAuthStore } from '../../src/store/authStore';
import { createOrder } from '../../src/data/orders';
import { refreshMenu, useDeliveryFees } from '../../src/data/catalogue';
import { ORDER_ERRORS, isMenuRefusal, orderErrorMessage } from '../../src/lib/orderErrors';
import { isTerminal } from '../../src/lib/orderStatus';
import { getEstimatedDeliveryTime } from '../../src/lib/localities';
import { ScreenHeader, useHeaderOffset } from '../../src/components/ScreenHeader';
import {
    Button, Card, Chip, Divider, SummaryRow, TypeText,
    BottomActionBar, BOTTOM_BAR_CLEARANCE, SCREEN_GUTTER } from '../../src/components/ui';
import { SERVICE_FEE_XAF, computeOrderTotal, formatXaf } from '../../src/lib/pricing';
import { formatChadPhone } from '../../src/lib/phone';
import { COLORS } from '../../src/lib/palette';
import { suggestedCashAmounts, changeToGive, currentCashChoice } from '../../src/lib/cash';
import { insertOrderRow } from '../../src/lib/reconcile';
import type { CustomerOrder } from '../../src/data/types';

/** Icon disc + text row inside a grouped card: 44 pt disc, 16 pt gap, 20 pt padding. */
const ROW_TEXT_INSET = 20 + 44 + 16;

export default function PaymentMethodScreen() {
    const insets = useSafeAreaInsets();
    const headerOffset = useHeaderOffset();
    const [isSubmitting, setIsSubmitting] = useState(false);
    const queryClient = useQueryClient();

    // Hard re-entrancy guard — state updates are async, refs are not.
    const inFlightRef = useRef(false);

    const user = useAuthStore(state => state.user);
    const items = useCartStore(state => state.items);
    const cartTotal = useCartStore(state => state.getTotalPrice());
    const clearCart = useCartStore(state => state.clearCart);
    const showToast = useCartStore(state => state.showToast);
    const showDialog = useCartStore(state => state.showDialog);
    const currentRestaurantName = useCartStore(state => state.currentRestaurantName);
    const deliveryAddress = useCartStore(state => state.deliveryAddress);
    // null = exact change ("j'ai l'appoint"), a number = the note handed over.
    const declaredCash = useCartStore(state => state.cashPaidWith);
    const setCashPaidWith = useCartStore(state => state.setCashPaidWith);

    // No price, no order: the server would refuse a total it did not compute.
    const { data: deliveryFees, isFetching: loadingFee, refetch: refetchFee } = useDeliveryFees(deliveryAddress?.locality);
    const deliveryFee = deliveryFees?.[items[0]?.restaurantId ?? ''];
    const finalTotal = computeOrderTotal(cartTotal, deliveryFee ?? 0);
    const eta = deliveryAddress ? getEstimatedDeliveryTime(deliveryAddress.locality) : null;
    const cashPaidWith = currentCashChoice(finalTotal, declaredCash);
    const cashOptions = deliveryFee != null ? suggestedCashAmounts(finalTotal) : [];
    const change = changeToGive(finalTotal, cashPaidWith);

    /** The basket the server refused no longer matches the menu: realign, then explain. */
    const handleMenuRefusal = async (code: string, restaurantId: string) => {
        try {
            const dishes = await refreshMenu(queryClient, restaurantId);
            useCartStore.getState().reconcileWithMenu(restaurantId, dishes);
        } catch { /* The next visit to the restaurant refetches anyway. */ }
        showToast(orderErrorMessage(code), 'error');
        if (code === ORDER_ERRORS.RESTAURANT_CLOSED) router.dismissAll();
        else router.dismissTo('/cart');
    };

    const handleConfirmOrder = async () => {
        if (inFlightRef.current) return;
        if (!user) {
            showToast('Veuillez vous connecter pour commander.', 'error');
            router.push('/login');
            return;
        }
        if (items.length === 0) return;
        // The address AND the contact number are captured on the previous screen —
        // without either, the restaurant cannot deliver. Send the user back.
        if (!deliveryAddress || !deliveryAddress.phone) {
            router.replace('/checkout-address');
            return;
        }

        if (deliveryFee == null) {
            const { data } = await refetchFee();
            if (data?.[items[0].restaurantId] == null) showToast('Prix de livraison indisponible. Vérifiez votre connexion puis réessayez.', 'error');
            return;
        }

        inFlightRef.current = true;
        setIsSubmitting(true);
        const restaurantId = items[0].restaurantId;
        try {
            const formattedAddress = `${deliveryAddress.locality} — ${deliveryAddress.description}`;
            const fingerprint = JSON.stringify({ user: user.id, items, deliveryAddress, cashPaidWith });
            const submit = () => createOrder({
                customer_id: user.id,
                customer_name: user.user_metadata?.full_name || 'Client',
                customer_phone: deliveryAddress.phone!,
                restaurant_id: restaurantId,
                restaurant_name: items[0].restaurantName || 'Restaurant',
                delivery_address: formattedAddress,
                delivery_zone: deliveryAddress.locality,
                delivery_note: deliveryAddress.note || undefined,
                subtotal_xaf: cartTotal,
                delivery_fee_xaf: deliveryFee,
                delivery_pricing: 'zone',
                total_xaf: finalTotal,
                payment_method: 'cash',
                // null means "exact change"; the restaurant then owes nothing back.
                cash_paid_with_xaf: cashPaidWith,
                eta_minutes: eta,
                client_request_id: useCartStore.getState().getCheckoutRequestId(fingerprint),
                items: items.map(item => ({
                    dish_id: item.id,
                    name: item.name,
                    qty: item.quantity,
                    price_xaf: item.price,
                    note: item.note,
                    options: item.options,
                })),
            });

            let createdOrder = await submit();
            // A key that survived past its order's delivery must never "confirm" that
            // old order again: start a fresh attempt and submit for real.
            if (isTerminal(createdOrder.status)) {
                useCartStore.getState().resetCheckoutAttempt();
                createdOrder = await submit();
            }

            // A response from the previous account must not clear a new cart
            // or navigate the next user to this customer's confirmation.
            if (useAuthStore.getState().user?.id !== user.id) return;
            // The server's answer is enough to show the order: write it to the cache
            // now and refresh in the background. Waiting for that refresh kept the
            // button spinning, and its failure turned a placed order into an error.
            const placed: CustomerOrder = {
                ...createdOrder,
                restaurants: null,
                order_items: items.map((item, i) => ({
                    id: `${createdOrder.id}:${i}`,
                    order_id: createdOrder.id,
                    dish_id: item.id,
                    name: item.name,
                    qty: item.quantity,
                    price_xaf: item.price,
                    note: item.note ?? null,
                    created_at: createdOrder.created_at,
                })),
            };
            queryClient.setQueryData<CustomerOrder[]>(['orders', user.id], (old) => insertOrderRow(old, placed));
            void queryClient.invalidateQueries({ queryKey: ['orders', user.id] });
            // GlobalOrderSync starts the activity at PENDING, awaiting acceptance.

            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            // Back navigation can leave this request running while a new cart
            // is edited. Only clear the exact cart that was submitted.
            const currentCart = useCartStore.getState();
            if (currentCart.items === items && currentCart.deliveryAddress === deliveryAddress) clearCart();
            // The checkout screens are done: going back from the confirmation must
            // land on Home, never on a payment screen for an order already placed.
            router.dismissAll();
            router.push({ pathname: '/order-confirmed', params: { orderId: createdOrder.id } });
        } catch (error: any) {
            if (useAuthStore.getState().user?.id !== user.id) return;
            const code: string = error?.message ?? '';
            if (code === ORDER_ERRORS.ACTIVE_ORDER_EXISTS) {
                showDialog({
                    title: 'Commande en cours',
                    message: orderErrorMessage(code),
                    confirmText: 'Voir ma commande',
                    cancelText: 'Fermer',
                    onConfirm: () => { router.dismissAll(); router.push('/tracking'); },
                });
            } else if (isMenuRefusal(code)) {
                await handleMenuRefusal(code, restaurantId);
            } else if (code === ORDER_ERRORS.FORBIDDEN) {
                showToast(orderErrorMessage(code), 'error');
                router.push('/login');
            } else if (code === ORDER_ERRORS.INVALID_ZONE || code === ORDER_ERRORS.INVALID_CHECKOUT) {
                showToast(orderErrorMessage(code), 'error');
                router.replace('/checkout-address');
            } else {
                if (!(code in ORDER_ERRORS)) console.error('Error creating order:', error);
                void queryClient.invalidateQueries({ queryKey: ['orders', user.id] });
                showToast(orderErrorMessage(code), 'error');
            }
        } finally {
            inFlightRef.current = false;
            setIsSubmitting(false);
        }
    };

    return (
        <View className="flex-1 bg-background">
            <ScreenHeader title="Récapitulatif" back="arrow" onBack={() => router.back()} />

            <ScrollView
                className="flex-1"
                contentContainerStyle={{
                    paddingTop: headerOffset + 16,
                    paddingBottom: insets.bottom + BOTTOM_BAR_CLEARANCE,
                }}
                showsVerticalScrollIndicator={false}
            >
                <View style={{ paddingHorizontal: SCREEN_GUTTER }} className="pb-8">
                    {/* Delivery block */}
                    <TypeText variant="h3" className="mb-3 font-title" accessibilityRole="header">Livraison</TypeText>
                    <Card className="mb-8 overflow-hidden">
                        <Pressable
                            onPress={() => {
                                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                                router.back();
                            }}
                            accessibilityRole="button"
                            accessibilityLabel="Modifier l'adresse de livraison"
                            className="p-5 flex-row items-start active:bg-fill" style={{ gap: 16 }}
                        >
                            <View className="w-11 h-11 rounded-full items-center justify-center bg-fill">
                                <MapPin color={COLORS.ink} size={20} strokeWidth={2} />
                            </View>
                            <View className="flex-1">
                                <TypeText variant="bodylg" className="font-heading">{deliveryAddress?.locality ?? 'Adresse à confirmer'}</TypeText>
                                {deliveryAddress?.description ? (
                                    <TypeText tone="secondary" className="mt-1" numberOfLines={2}>
                                        {deliveryAddress.description}
                                    </TypeText>
                                ) : null}
                            </View>
                            <Pencil color={COLORS.inkFaint} size={16} strokeWidth={2} style={{ marginTop: 4 }} />
                        </Pressable>

                        {deliveryAddress?.phone ? (
                            <View className="pb-3 flex-row items-center" style={{ gap: 8, paddingLeft: ROW_TEXT_INSET, paddingRight: 20 }}>
                                <Phone color={COLORS.inkFaint} size={14} strokeWidth={2} />
                                <TypeText variant="caption" tone="tertiary" className="flex-1" numberOfLines={1}>
                                    {formatChadPhone(deliveryAddress.phone)}
                                </TypeText>
                            </View>
                        ) : null}

                        {deliveryAddress?.note ? (
                            <View className="pb-4 flex-row items-center" style={{ gap: 8, paddingLeft: ROW_TEXT_INSET, paddingRight: 20 }}>
                                <MessageSquare color={COLORS.inkFaint} size={14} strokeWidth={2} />
                                <TypeText variant="caption" tone="tertiary" className="flex-1" numberOfLines={2}>
                                    {deliveryAddress.note}
                                </TypeText>
                            </View>
                        ) : null}

                        {eta ? (
                            <View className="flex-row items-center px-5 py-3 border-t border-hairline bg-fill" style={{ gap: 8 }}>
                                <Clock color={COLORS.ink} size={16} strokeWidth={2} />
                                <TypeText variant="label" tone="secondary" className="flex-1">Délai estimé après acceptation</TypeText>
                                <TypeText variant="label" className="font-labelbold">~{eta} min</TypeText>
                            </View>
                        ) : null}
                    </Card>

                    {/* Payment */}
                    <TypeText variant="h3" className="mb-3 font-title" accessibilityRole="header">Paiement</TypeText>
                    <Card className="mb-8 overflow-hidden">
                        <View
                            accessible
                            accessibilityLabel="Espèces à la livraison, seul mode de paiement"
                            className="p-5 flex-row items-center" style={{ gap: 16 }}
                        >
                            <View className="w-11 h-11 rounded-full items-center justify-center bg-fill">
                                <Banknote color={COLORS.ink} size={20} strokeWidth={2} />
                            </View>
                            <View className="flex-1">
                                <TypeText variant="bodylg" className="font-heading">Espèces à la livraison</TypeText>
                                <TypeText variant="caption" tone="tertiary" className="mt-1">
                                    Réglez directement à la réception.
                                </TypeText>
                            </View>
                        </View>
                    </Card>

                    {/* Change — the question that saves the doorstep conversation.
                        Kept prominent because it is a real local advantage, not a
                        settings detail. */}
                    <TypeText variant="h3" className="mb-3 font-title" accessibilityRole="header">Avec quel billet paierez-vous ?</TypeText>
                    <Card className="mb-8 p-5">
                        <TypeText tone="secondary" className="mb-4">
                            Cela aide le restaurant à préparer votre monnaie.
                        </TypeText>

                        <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                            <Chip
                                label="J'ai l'appoint"
                                selected={cashPaidWith === null}
                                onPress={() => setCashPaidWith(null)}
                            />
                            {cashOptions.map((amount) => (
                                <Chip
                                    key={amount}
                                    label={formatXaf(amount)}
                                    selected={cashPaidWith === amount}
                                    onPress={() => setCashPaidWith(amount)}
                                />
                            ))}
                        </View>

                        {change != null && change > 0 ? (
                            <>
                                <Divider className="my-4" />
                                <View className="flex-row items-center" style={{ gap: 12 }}>
                                    <Coins color={COLORS.accentDark} size={18} strokeWidth={2} />
                                    <TypeText tone="secondary" className="flex-1">
                                        Le restaurant vous rendra
                                    </TypeText>
                                    <TypeText variant="bodylg" className="font-title">{formatXaf(change)}</TypeText>
                                </View>
                            </>
                        ) : null}
                    </Card>

                    {/* Order summary */}
                    <TypeText variant="h3" className="mb-3 font-title" accessibilityRole="header">{currentRestaurantName ?? 'Votre commande'}</TypeText>
                    <Card className="p-5 mb-6">
                        <View className="" style={{ gap: 12 }}>
                            {items.map(item => (
                                <View key={item.lineId} className="flex-row justify-between items-center">
                                    <View className="flex-row items-center flex-1 pr-4" style={{ gap: 12 }}>
                                        <View className="w-7 h-7 bg-fill rounded-chip items-center justify-center">
                                            <Text className="text-caption font-labelbold text-ink">{item.quantity}</Text>
                                        </View>
                                        <View className="flex-1">
                                            <TypeText numberOfLines={2}>{item.name}</TypeText>
                                            {item.note ? <TypeText variant="caption" tone="secondary">{item.note}</TypeText> : null}
                                        </View>
                                    </View>
                                    <TypeText className="font-labelbold">{formatXaf(item.price * item.quantity)}</TypeText>
                                </View>
                            ))}
                        </View>

                        <Divider className="my-4" />

                        <View className="" style={{ gap: 12 }}>
                            <SummaryRow label="Sous-total" value={formatXaf(cartTotal)} />
                            <SummaryRow label={`Livraison · ${deliveryAddress?.locality ?? ''}`} value={deliveryFee != null ? formatXaf(deliveryFee) : 'À confirmer'} />
                            <SummaryRow label="Frais de service" value={formatXaf(SERVICE_FEE_XAF)} />
                        </View>

                        <Divider className="my-4" />

                        <SummaryRow label={deliveryFee != null ? 'Total' : 'Total hors livraison'} value={formatXaf(finalTotal)} emphasis />
                    </Card>

                    {/* Trust note */}
                    <View className="flex-row items-start px-1" style={{ gap: 12 }}>
                        <ShieldCheck color={COLORS.inkMuted} size={16} strokeWidth={2} style={{ marginTop: 2 }} />
                        <TypeText variant="caption" tone="secondary" className="flex-1">
                            Rien n’est prélevé en ligne. Le restaurant doit accepter votre commande avant de la préparer ; vous réglez à la réception.
                        </TypeText>
                    </View>
                </View>
            </ScrollView>

            <BottomActionBar>
                <Button
                    label={deliveryFee != null ? 'Commander' : 'Actualiser le prix'}
                    onPress={handleConfirmOrder}
                    loading={isSubmitting || (deliveryFee == null && loadingFee)}
                    trailing={deliveryFee != null ? <Text className="text-bodylg font-title text-white tracking-tight">{formatXaf(finalTotal)}</Text> : undefined}
                    accessibilityLabel={deliveryFee != null ? `Commander, envoyer au restaurant, total ${formatXaf(finalTotal)}` : 'Actualiser le prix de livraison'}
                />
            </BottomActionBar>
        </View>
    );
}
