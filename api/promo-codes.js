"use strict";

const { handleError, json, supabaseRequest } = require("../lib/supabase");

module.exports = async function promoCodeHandler(req, res) {
    if (req.method !== "GET") {
        res.setHeader("Allow", "GET");
        return json(res, 405, { error: "Méthode non autorisée." });
    }

    try {
        const code = String(req.query?.code || "").trim().toUpperCase();
        if (!/^[A-Z0-9-]{2,40}$/.test(code)) {
            return json(res, 400, { error: "Code promotionnel invalide." });
        }
        const rows = await supabaseRequest(
            `promo_codes?select=code,pattern_account_id,discount_per_item,active&code=eq.${encodeURIComponent(code)}&active=eq.true&limit=1`
        );
        if (!rows[0]) {
            return json(res, 404, { error: "Ce code promotionnel n’est pas actif." });
        }
        return json(res, 200, {
            promo: {
                code: rows[0].code,
                discount: rows[0].discount_per_item,
                patternAccountId: rows[0].pattern_account_id,
                active: rows[0].active
            }
        });
    } catch (error) {
        return handleError(res, error);
    }
};
