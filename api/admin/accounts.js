"use strict";

const {
    handleError,
    json,
    readBody,
    requireAdmin,
    supabaseRequest
} = require("../../lib/supabase");

module.exports = async function adminAccountsHandler(req, res) {
    if (!requireAdmin(req, res)) return;
    if (req.method !== "PATCH") {
        res.setHeader("Allow", "PATCH");
        return json(res, 405, { error: "Méthode non autorisée." });
    }

    try {
        const body = readBody(req);
        const id = String(body?.id || "");
        const decision = String(body?.decision || "");
        if (
            !/^[0-9a-f-]{36}$/i.test(id) ||
            !["approved", "rejected"].includes(decision)
        ) {
            return json(res, 400, { error: "Décision de compte invalide." });
        }

        const profiles = await supabaseRequest(
            `profiles?select=*&id=eq.${encodeURIComponent(id)}&type=eq.pattern&limit=1`
        );
        const profile = profiles[0];
        if (!profile || profile.pattern_status !== "pending") {
            return json(res, 409, { error: "Cette demande Pattern n’est plus en attente." });
        }

        if (decision === "rejected") {
            const updated = await supabaseRequest(
                `profiles?id=eq.${encodeURIComponent(id)}`,
                { method: "PATCH", body: { pattern_status: "rejected" } }
            );
            if (profile.requested_pattern_code) {
                await supabaseRequest(
                    `promo_codes?pattern_account_id=eq.${encodeURIComponent(id)}`,
                    { method: "PATCH", body: { active: false } }
                );
            }
            return json(res, 200, { account: updated[0] });
        }

        const code = String(profile.requested_pattern_code || "")
            .trim()
            .toUpperCase();
        const discount = Number(profile.requested_pattern_discount);
        if (
            !/^[A-Z0-9_-]{3,40}$/.test(code) ||
            !Number.isInteger(discount) ||
            discount < 0 ||
            discount > 1000
        ) {
            return json(res, 400, { error: "Code ou réduction Pattern invalide." });
        }
        const existingCodes = await supabaseRequest(
            `promo_codes?select=code&code=eq.${encodeURIComponent(code)}&limit=1`
        );
        if (existingCodes.length) {
            return json(res, 409, { error: "Ce code promotionnel est déjà utilisé." });
        }

        const updated = await supabaseRequest(
            `profiles?id=eq.${encodeURIComponent(id)}`,
            {
                method: "PATCH",
                body: {
                    pattern_status: "approved",
                    pattern_code: code,
                    approved_pattern_discount: discount
                }
            }
        );
        await supabaseRequest("promo_codes", {
            method: "POST",
            body: {
                code,
                pattern_account_id: id,
                discount_per_item: discount,
                active: true
            },
            prefer: "resolution=merge-duplicates,return=representation"
        });
        return json(res, 200, { account: updated[0] });
    } catch (error) {
        return handleError(res, error);
    }
};
