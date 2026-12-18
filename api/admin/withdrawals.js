"use strict";

const {
    handleError,
    json,
    readBody,
    requireAdmin,
    supabaseRequest
} = require("../../lib/supabase");

module.exports = async function adminWithdrawalsHandler(req, res) {
    if (!requireAdmin(req, res)) return;
    if (req.method !== "PATCH") {
        res.setHeader("Allow", "PATCH");
        return json(res, 405, { error: "Méthode non autorisée." });
    }

    try {
        const body = readBody(req);
        const id = String(body?.id || "");
        const status = String(body?.status || "");
        if (!/^[0-9a-f-]{36}$/i.test(id) || !["paid", "rejected"].includes(status)) {
            return json(res, 400, { error: "Mise à jour de retrait invalide." });
        }
        const updated = await supabaseRequest(
            `pattern_withdrawals?id=eq.${encodeURIComponent(id)}&status=eq.pending`,
            {
                method: "PATCH",
                body: {
                    status,
                    updated_at: new Date().toISOString()
                }
            }
        );
        if (!updated.length) {
            return json(res, 404, { error: "Demande de retrait introuvable ou déjà traitée." });
        }
        return json(res, 200, { withdrawal: updated[0] });
    } catch (error) {
        return handleError(res, error);
    }
};
