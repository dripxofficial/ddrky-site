"use strict";

const crypto = require("node:crypto");
const {
    handleError,
    json,
    readBody,
    requireAdmin,
    supabaseRequest
} = require("../../lib/supabase");

function normalizeProduct(body) {
    const sizes = Array.isArray(body?.sizes)
        ? [...new Set(body.sizes.map(value => String(value).trim()).filter(Boolean))]
        : [];
    const colors = Array.isArray(body?.colors)
        ? [...new Set(body.colors.map(value => String(value).trim()).filter(Boolean))]
        : [];
    const price = Number(body?.price);
    const image = String(body?.image || "").trim();
    const imageIsSafe = image.length <= 2048 &&
        !/^(javascript|data|file):/i.test(image) &&
        !image.startsWith("//");
    if (
        typeof body?.name !== "string" ||
        !body.name.trim() ||
        body.name.trim().length > 120 ||
        !Number.isInteger(price) ||
        price < 1 ||
        price > 100000000 ||
        typeof body?.category !== "string" ||
        body.category.trim().length > 60 ||
        !image ||
        !imageIsSafe ||
        sizes.length < 1 ||
        sizes.length > 20 ||
        sizes.some(value => value.length > 40) ||
        colors.length < 1 ||
        colors.length > 20 ||
        colors.some(value => value.length > 40)
    ) {
        return null;
    }

    return {
        name: body.name.trim(),
        category: body.category.trim() || "tshirt",
        price,
        image,
        sizes,
        colors,
        active: body.active !== false,
        updated_at: new Date().toISOString()
    };
}

module.exports = async function adminProductsHandler(req, res) {
    if (!requireAdmin(req, res)) return;

    try {
        if (req.method === "POST") {
            const body = readBody(req);
            const product = normalizeProduct(body);
            if (!product) {
                return json(res, 400, { error: "Informations du produit invalides." });
            }
            product.id = `product-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
            const saved = await supabaseRequest("products", {
                method: "POST",
                body: product
            });
            return json(res, 201, { product: saved[0] });
        }

        if (req.method === "PUT") {
            const body = readBody(req);
            const id = String(body?.id || "");
            const product = normalizeProduct(body);
            if (!/^[A-Za-z0-9._-]{1,120}$/.test(id) || !product) {
                return json(res, 400, { error: "Informations du produit invalides." });
            }
            const saved = await supabaseRequest(
                `products?id=eq.${encodeURIComponent(id)}`,
                { method: "PATCH", body: product }
            );
            if (!saved.length) {
                return json(res, 404, { error: "Produit introuvable." });
            }
            return json(res, 200, { product: saved[0] });
        }

        if (req.method === "DELETE") {
            const id = String(req.query?.id || "");
            if (!/^[A-Za-z0-9._-]{1,120}$/.test(id)) {
                return json(res, 400, { error: "Identifiant de produit invalide." });
            }
            const deleted = await supabaseRequest(
                `products?id=eq.${encodeURIComponent(id)}`,
                { method: "DELETE" }
            );
            if (!deleted.length) {
                return json(res, 404, { error: "Produit introuvable." });
            }
            return json(res, 200, { deleted: true });
        }

        res.setHeader("Allow", "POST, PUT, DELETE");
        return json(res, 405, { error: "Méthode non autorisée." });
    } catch (error) {
        return handleError(res, error);
    }
};
