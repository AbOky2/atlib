import React from 'react';
import { View, Text, ScrollView, Pressable } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChevronRight, ShoppingBag, Utensils, Plus } from 'lucide-react-native';
import { router } from 'expo-router';

import { useCartStore } from '../../src/store/cartStore';
import { RemoteImage } from '../../src/components/RemoteImage';
import { useAddressStore } from '../../src/store/addressStore';
import { useDeliveryFees, useDeliveryPriceLabel } from '../../src/data/catalogue';
import { useAuthStore } from '../../src/store/authStore';
import { ScreenHeader, useHeaderOffset } from '../../src/components/ScreenHeader';
import {
    Button, Card, Divider, EmptyState, SummaryRow, TypeText, QuantityStepper,
    BottomActionBar, BOTTOM_BAR_CLEARANCE, SCREEN_GUTTER, TOUCH_MIN } from '../../src/components/ui';
import { COLORS } from '../../src/lib/palette';
import { SERVICE_FEE_XAF, computeOrderTotal, formatXaf } from '../../src/lib/pricing';

export default function CartScreen() {
    const insets = useSafeAreaInsets();
    const headerOffset = useHeaderOffset();

    const items = useCartStore(state => state.items);
    const cartTotal = useCartStore(state => state.getTotalPrice());
    const cartItemsCount = useCartStore(state => state.getTotalItems());
    const updateQuantity = useCartStore(state => state.updateQuantity);
    const isAuthenticated = useAuthStore(state => state.isAuthenticated);
    const currentRestaurantName = useCartStore(state => state.currentRestaurantName);
    const currentRestaurantId = useCartStore(state => state.currentRestaurantId);

    const zone = useAddressStore(state => state.currentAddress?.locality);
    const deliveryFee = useDeliveryFees(zone).data?.[currentRestaurantId ?? ''];
    const deliveryPrice = useDeliveryPriceLabel(zone)(currentRestaurantId);
    const finalTotal = computeOrderTotal(cartTotal, deliveryFee ?? 0);

    return (
        <View className="flex-1 bg-background">
            <ScreenHeader
                title="Mon panier"
                back="close"
                onBack={() => router.back()}
                right={cartItemsCount === 0 ? undefined : (
                    <TypeText variant="label" tone="secondary">
                        {cartItemsCount} article{cartItemsCount > 1 ? 's' : ''}
                    </TypeText>
                )}
            />

            <ScrollView
                className="flex-1"
                contentContainerStyle={{
                    paddingHorizontal: SCREEN_GUTTER,
                    paddingTop: headerOffset + 16,
                    paddingBottom: cartItemsCount > 0 ? insets.bottom + BOTTOM_BAR_CLEARANCE : Math.max(insets.bottom, 24) + 24,
                }}
                showsVerticalScrollIndicator={false}
            >
                {cartItemsCount === 0 ? (
                    <EmptyState
                        icon={ShoppingBag}
                        title="Votre panier est vide"
                        message="Choisissez un restaurant et ajoutez vos plats préférés."
                        action={<Button label="Parcourir les restaurants" onPress={() => router.back()} />}
                        className="py-16"
                    />
                ) : (
                    <>
                        {/* Restaurant group — a compact header that leads back to the menu. */}
                        <Pressable
                            onPress={() => currentRestaurantId && router.navigate({ pathname: '/restaurant', params: { id: currentRestaurantId } })}
                            accessibilityRole="button"
                            accessibilityLabel={`Retourner à la carte de ${currentRestaurantName || 'ce restaurant'}`}
                            className="flex-row items-center justify-between mb-5 active:opacity-70"
                            style={{ minHeight: TOUCH_MIN }}
                        >
                            <View className="flex-1 pr-3">
                                <TypeText variant="h3" numberOfLines={1}>{currentRestaurantName || 'Restaurant'}</TypeText>
                                <Text className="text-label font-body text-ink-muted mt-1">Livré par le restaurant</Text>
                            </View>
                            <ChevronRight color={COLORS.inkFaint} size={20} strokeWidth={2} />
                        </Pressable>

                        <View className="mb-6" style={{ gap: 24 }}>
                            {items.map((item) => (
                                <View key={item.lineId} className="flex-row items-start" style={{ gap: 16 }}>
                                    <View className="w-20 h-20 rounded-chip overflow-hidden bg-fill-strong items-center justify-center">
                                        {item.image_url ? (
                                            <RemoteImage uri={item.image_url} displayWidth={80} className="w-full h-full" />
                                        ) : (
                                            <Utensils color={COLORS.inkFaint} size={26} strokeWidth={1.8} />
                                        )}
                                    </View>

                                    <View className="flex-1 justify-center">
                                        <View className="flex-row items-start justify-between" style={{ gap: 12 }}>
                                            <TypeText variant="bodylg" numberOfLines={3} className="flex-1 font-heading">{item.name}</TypeText>
                                            <Text className="text-bodylg font-labelbold text-ink">{formatXaf(item.price * item.quantity)}</Text>
                                        </View>

                                        {item.note?.trim() ? (
                                            <TypeText variant="label" tone="secondary" className="mt-1" numberOfLines={2}>{item.note}</TypeText>
                                        ) : null}
                                        <View className="flex-row items-center justify-between mt-3">
                                            <QuantityStepper value={item.quantity} min={0} onChange={(next) => updateQuantity(item.lineId, next)} />
                                            {/* The unit price only says something new from two on. */}
                                            {item.quantity > 1 ? <TypeText variant="label" tone="tertiary">{formatXaf(item.price)} l’unité</TypeText> : null}
                                        </View>
                                    </View>
                                </View>
                            ))}
                        </View>

                        <Button
                            label="Ajouter des articles"
                            variant="secondary"
                            size="control"
                            leading={<Plus color={COLORS.ink} size={18} strokeWidth={2.2} />}
                            onPress={() => currentRestaurantId && router.navigate({ pathname: '/restaurant', params: { id: currentRestaurantId } })}
                            className="mb-6"
                        />

                        <Card className="p-4">
                            <View className="" style={{ gap: 12 }}>
                                <SummaryRow label="Sous-total" value={formatXaf(cartTotal)} />
                                <SummaryRow label="Frais de livraison" value={deliveryPrice ?? 'À confirmer'} />
                                <SummaryRow label="Frais de service" value={formatXaf(SERVICE_FEE_XAF)} />
                            </View>
                            <Divider className="my-4" />
                            <SummaryRow label={deliveryFee != null ? 'Total' : 'Total hors livraison'} value={formatXaf(finalTotal)} emphasis />
                            <TypeText variant="caption" tone="tertiary" className="mt-2">Paiement en espèces à la livraison</TypeText>
                        </Card>
                    </>
                )}
            </ScrollView>

            {cartItemsCount > 0 && (
                <BottomActionBar>
                    <Button
                        label="Continuer"
                        onPress={() => router.push(isAuthenticated ? '/checkout-address' : '/login')}
                        trailing={
                            <Text className="text-bodylg font-title text-white tracking-tight">{formatXaf(finalTotal)}</Text>
                        }
                        accessibilityLabel={`Continuer, total ${deliveryFee != null ? '' : 'hors livraison '}${formatXaf(finalTotal)}`}
                    />
                </BottomActionBar>
            )}
        </View>
    );
}
