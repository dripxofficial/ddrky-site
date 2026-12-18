"use strict";

const {
    handleError,
    json,
    requireAdmin,
    supabaseRequest
} = require("../../lib/supabase");

function mapOrder(order) {
    return {
        id: order.id,
        accountId: order.account_id,
        name: order.name,
        phone: order.phone,
        address: order.address,
        latitude: order.delivery_latitude,
        longitude: order.delivery_longitude,
        payment: order.payment,
        paymentMethod: order.payment,
        products: order.products,
        subtotal: order.subtotal,
        discount: order.discount,
        total: order.total,
        delivery_estimate_distance_km: order.delivery_estimate_distance_km,
        delivery_estimate_fee_fcfa: order.delivery_estimate_fee_fcfa,
        delivery_fee_fcfa: order.delivery_fee_fcfa,
        promoCode: order.promo_code,
        patternCommission: order.pattern_commission,
        status: order.status,
        paymentStatus: order.payment_status,
        paymentConfirmedAt: order.payment_confirmed_at,
        createdAt: order.created_at,
        date: new Date(order.created_at).toLocaleString("fr-FR")
    };
}

function mapProfile(profile) {
    return {
        id: profile.id,
        type: profile.type,
        name: profile.name,
        phone: profile.phone,
        email: profile.email,
        date: new Date(profile.created_at).toLocaleString("fr-FR"),
        patternStatus: profile.pattern_status,
        requestedPatternDiscount: profile.requested_pattern_discount,
        patternDiscount: profile.approved_pattern_discount,
        discount: profile.approved_pattern_discount,
        code: profile.pattern_code,
        requestedPatternCode: profile.requested_pattern_code
    };
}

module.exports = async function adminDataHandler(req, res) {
    if (req.method !== "GET") {
        res.setHeader("Allow", "GET");
        return json(res, 405, { error: "Méthode non autorisée." });
    }
    if (!requireAdmin(req, res)) return;

    try {
        const [products, orders, profiles, promoCodes, withdrawals, settings] =
            await Promise.all([
                supabaseRequest(
                    "products?select=*&order=created_at.desc&limit=500"
                ),
                supabaseRequest(
                    "orders?select=*&order=created_at.desc&limit=500"
                ),
                supabaseRequest(
                    "profiles?select=*&order=created_at.desc&limit=500"
                ),
                supabaseRequest(
                    "promo_codes?select=*&order=created_at.desc&limit=1000"
                ),
                supabaseRequest(
                    "pattern_withdrawals?select=*&order=created_at.desc&limit=500"
                ),
                supabaseRequest(
                    "app_settings?select=key,value&key=eq.pattern_commission_pool&limit=1"
                )
            ]);

        return json(res, 200, {
            products: products.map(product => ({
                id: product.id,
                name: product.name,
                category: product.category,
                price: product.price,
                image: product.image,
                sizes: product.sizes,
                colors: product.colors,
                createdAt: new Date(product.created_at).getTime(),
                updatedAt: new Date(product.updated_at).getTime()
            })),
            orders: orders.map(mapOrder),
            accounts: profiles.map(mapProfile),
            codes: promoCodes.map(code => ({
                code: code.code,
                patternAccountId: code.pattern_account_id,
                discount: code.discount_per_item,
                discountPerItem: code.discount_per_item,
                active: code.active
            })),
            withdrawals: withdrawals.map(withdrawal => ({
                id: withdrawal.id,
                patternAccountId: withdrawal.account_id,
                amount: withdrawal.amount,
                method: withdrawal.method,
                phone: withdrawal.phone,
                status: withdrawal.status,
                requestedAt: withdrawal.created_at,
                paidAt: withdrawal.updated_at
            })),
            commissionPool: Number(settings[0]?.value ?? 1000)
        });
    } catch (error) {
        return handleError(res, error);
    }
};
