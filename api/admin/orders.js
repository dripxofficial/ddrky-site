"use strict";

const {
    handleError,
    json,
    readBody,
    requireAdmin,
    supabaseRequest
} = require("../../lib/supabase");

const DELIVERY_STATUSES = [
    "Commande confirmée",
    "En préparation",
    "Expédiée",
    "Livrée"
];

module.exports = async function adminOrdersHandler(req, res) {
    if (!requireAdmin(req, res)) return;

    try {
        if (req.method === "DELETE") {
            const id = String(req.query?.id || "");
            if (!id || id.length > 120) {
                return json(res, 400, { error: "Identifiant de commande invalide." });
            }
            const deleted = await supabaseRequest(
                `orders?id=eq.${encodeURIComponent(id)}`,
                { method: "DELETE" }
            );
            if (!deleted.length) {
                return json(res, 404, { error: "Commande introuvable." });
            }
            return json(res, 200, { deleted: true });
        }

        if (req.method !== "PATCH") {
            res.setHeader("Allow", "PATCH, DELETE");
            return json(res, 405, { error: "Méthode non autorisée." });
        }

        const body = readBody(req);
        const id = String(body?.id || "");
        const action = String(body?.action || "");
        if (!id || id.length > 120) {
            return json(res, 400, { error: "Identifiant de commande invalide." });
        }

        const currentRows = await supabaseRequest(
            `orders?select=*&id=eq.${encodeURIComponent(id)}&limit=1`
        );
        const order = currentRows[0];
        if (!order) return json(res, 404, { error: "Commande introuvable." });

        let changes;
        if (action === "set_delivery_fee") {
            const fee = Number(body.deliveryFee);
            if (
                !Number.isInteger(fee) ||
                fee < 0 ||
                fee > 2147483647 ||
                order.payment_status === "confirmed" ||
                order.payment_proof_id ||
                order.status === "Annulée"
            ) {
                return json(res, 400, { error: "Les frais ne peuvent pas être modifiés." });
            }
            changes = {
                delivery_fee_fcfa: fee,
                status: "En attente de paiement"
            };
        } else if (action === "confirm_payment") {
            if (
                order.payment_status === "confirmed" ||
                order.status === "Annulée" ||
                !Number.isInteger(order.delivery_fee_fcfa)
            ) {
                return json(res, 400, { error: "Cette commande ne peut pas être confirmée." });
            }
            changes = {
                payment_status: "confirmed",
                payment_confirmed_at: new Date().toISOString(),
                status: "En préparation"
            };
        } else if (action === "reject_payment") {
            if (order.payment_status === "confirmed" || order.status === "Annulée") {
                return json(res, 400, { error: "Cette commande ne peut pas être refusée." });
            }
            changes = {
                payment_status: "rejected",
                status: "Paiement à corriger"
            };
        } else if (action === "set_status") {
            const status = String(body.status || "");
            if (
                status === "Annulée" &&
                order.payment_status === "confirmed"
            ) {
                return json(res, 400, { error: "Une commande payée ne peut pas être annulée." });
            }
            if (
                status !== "Annulée" &&
                (!DELIVERY_STATUSES.includes(status) ||
                    order.payment_status !== "confirmed")
            ) {
                return json(res, 400, { error: "Statut de livraison invalide." });
            }
            changes = { status };
        } else {
            return json(res, 400, { error: "Action de commande invalide." });
        }

        const updated = await supabaseRequest(
            `orders?id=eq.${encodeURIComponent(id)}`,
            { method: "PATCH", body: changes }
        );
        if (!updated.length) {
            return json(res, 404, { error: "Commande introuvable." });
        }
        return json(res, 200, { order: updated[0] });
    } catch (error) {
        return handleError(res, error);
    }
};
