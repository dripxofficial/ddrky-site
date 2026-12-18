"use strict";

const {
    getUser,
    handleError,
    json,
    supabaseRequest
} = require("../lib/supabase");

module.exports = async function accountDataHandler(req, res) {
    if (req.method !== "GET") {
        res.setHeader("Allow", "GET");
        return json(res, 405, { error: "Méthode non autorisée." });
    }

    try {
        const user = await getUser(req, res);
        if (!user) return json(res, 401, { error: "Connexion requise." });
        const profiles = await supabaseRequest(
            `profiles?select=*&id=eq.${encodeURIComponent(user.id)}&limit=1`
        );
        const profile = profiles[0];
        if (!profile) return json(res, 404, { error: "Profil introuvable." });

        const orderQuery = profile.type === "pattern" && profile.pattern_code
            ? `orders?select=id,products,promo_code,pattern_commission,payment_status,payment_confirmed_at,created_at&promo_code=eq.${encodeURIComponent(profile.pattern_code)}&order=created_at.desc&limit=500`
            : `orders?select=*&account_id=eq.${encodeURIComponent(user.id)}&order=created_at.desc&limit=500`;
        const [orders, codes, withdrawals, settings] = await Promise.all([
            supabaseRequest(orderQuery),
            supabaseRequest(
                `promo_codes?select=code,discount_per_item,active&pattern_account_id=eq.${encodeURIComponent(user.id)}`
            ),
            profile.type === "pattern"
                ? supabaseRequest(
                    `pattern_withdrawals?select=*&account_id=eq.${encodeURIComponent(user.id)}&order=created_at.desc`
                )
                : Promise.resolve([]),
            supabaseRequest(
                "app_settings?select=key,value&key=eq.pattern_commission_pool&limit=1"
            )
        ]);
        const commissionPool = Number(settings[0]?.value ?? 1000);
        return json(res, 200, {
            account: {
                id: profile.id,
                type: profile.type,
                name: profile.name,
                phone: profile.phone,
                email: profile.email,
                date: profile.created_at,
                patternStatus: profile.pattern_status,
                requestedPatternDiscount: profile.requested_pattern_discount,
                requestedPatternCode: profile.requested_pattern_code,
                patternDiscount: profile.approved_pattern_discount,
                code: profile.pattern_code,
                discount: profile.approved_pattern_discount
            },
            orders: orders.map(order => ({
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
            })),
            codes: codes.map(code => ({
                code: code.code,
                discount: code.discount_per_item,
                active: code.active,
                patternAccountId: profile.id
            })),
            withdrawals: withdrawals.map(withdrawal => ({
                id: withdrawal.id,
                patternAccountId: withdrawal.account_id,
                amount: withdrawal.amount,
                method: withdrawal.method,
                phone: withdrawal.phone,
                status: withdrawal.status,
                requestedAt: withdrawal.created_at,
                paidAt: withdrawal.status === "paid" ? withdrawal.updated_at : null
            })),
            commissionPool
        });
    } catch (error) {
        return handleError(res, error);
    }
};
