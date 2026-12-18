"use strict";

const {
    getUser,
    handleError,
    json,
    readBody,
    supabaseRequest
} = require("../lib/supabase");

module.exports = async function patternWithdrawalsHandler(req, res) {
    if (req.method !== "POST") {
        res.setHeader("Allow", "POST");
        return json(res, 405, { error: "Méthode non autorisée." });
    }

    try {
        const user = await getUser(req, res);
        if (!user) return json(res, 401, { error: "Connexion requise." });
        const body = readBody(req);
        const amount = Number(body?.amount);
        const phone = String(body?.phone || "").trim();
        const method = String(body?.method || "");
        if (
            !Number.isInteger(amount) ||
            amount < 1 ||
            amount > 2147483647 ||
            phone.length < 6 ||
            phone.length > 40 ||
            !["orange_money", "moov_money"].includes(method)
        ) {
            return json(res, 400, { error: "Informations de retrait invalides." });
        }

        const profiles = await supabaseRequest(
            `profiles?select=id,type,pattern_status,pattern_code&id=eq.${encodeURIComponent(user.id)}&limit=1`
        );
        const profile = profiles[0];
        if (
            !profile ||
            profile.type !== "pattern" ||
            profile.pattern_status !== "approved" ||
            !profile.pattern_code
        ) {
            return json(res, 403, { error: "Votre compte Pattern n’est pas actif." });
        }

        const [orders, withdrawals] = await Promise.all([
            supabaseRequest(
                `orders?select=pattern_commission&promo_code=eq.${encodeURIComponent(profile.pattern_code)}&payment_status=eq.confirmed`
            ),
            supabaseRequest(
                `pattern_withdrawals?select=amount,status&account_id=eq.${encodeURIComponent(user.id)}`
            )
        ]);
        const earned = orders.reduce(
            (total, order) => total + Math.max(0, Number(order.pattern_commission) || 0),
            0
        );
        const reserved = withdrawals.reduce(
            (total, withdrawal) =>
                total + (["pending", "paid"].includes(withdrawal.status)
                    ? Math.max(0, Number(withdrawal.amount) || 0)
                    : 0),
            0
        );
        if (amount > Math.max(0, earned - reserved)) {
            return json(res, 400, { error: "Le montant dépasse votre solde disponible." });
        }

        const saved = await supabaseRequest("pattern_withdrawals", {
            method: "POST",
            body: {
                account_id: user.id,
                amount,
                method,
                phone,
                status: "pending"
            }
        });
        return json(res, 201, { withdrawal: saved[0] });
    } catch (error) {
        return handleError(res, error);
    }
};
