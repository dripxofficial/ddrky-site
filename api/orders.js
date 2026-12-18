"use strict";

const crypto = require("node:crypto");
const {
    getUser,
    handleError,
    json,
    readBody,
    supabaseRequest
} = require("../lib/supabase");

function isValidText(value, maxLength) {
    return typeof value === "string" &&
        value.trim().length > 0 &&
        value.trim().length <= maxLength;
}

function validCoordinate(value, minimum, maximum) {
    return value === null ||
        value === undefined ||
        value === "" ||
        (Number.isFinite(Number(value)) &&
            Number(value) >= minimum &&
            Number(value) <= maximum);
}

module.exports = async function ordersHandler(req, res) {
    if (req.method !== "POST") {
        res.setHeader("Allow", "POST");
        return json(res, 405, { error: "Méthode non autorisée." });
    }

    try {
        const body = readBody(req);
        if (
            !body ||
            !isValidText(body.name, 120) ||
            !isValidText(body.phone, 40) ||
            !isValidText(body.address, 500) ||
            !["Orange Money", "Moov Money"].includes(body.payment) ||
            !Array.isArray(body.items) ||
            body.items.length < 1 ||
            body.items.length > 30 ||
            !validCoordinate(body.latitude, -90, 90) ||
            !validCoordinate(body.longitude, -180, 180)
        ) {
            return json(res, 400, { error: "Informations de commande invalides." });
        }

        const requestedItems = body.items.map(item => ({
            productId: String(item?.productId || ""),
            size: String(item?.size || ""),
            color: String(item?.color || ""),
            quantity: Number(item?.quantity)
        }));
        if (requestedItems.some(item =>
            !/^[A-Za-z0-9._-]{1,120}$/.test(item.productId) ||
            !item.size ||
            item.size.length > 40 ||
            !item.color ||
            item.color.length > 40 ||
            !Number.isInteger(item.quantity) ||
            item.quantity < 1 ||
            item.quantity > 20
        )) {
            return json(res, 400, { error: "Un article ou une quantité est invalide." });
        }

        const productIds = [...new Set(requestedItems.map(item => item.productId))];
        const productFilter = productIds.map(id => `"${id}"`).join(",");
        const products = await supabaseRequest(
            `products?select=id,name,category,price,image,sizes,colors&active=eq.true&id=in.(${productFilter})`
        );
        const productById = new Map(products.map(product => [product.id, product]));
        const orderProducts = requestedItems.map(item => {
            const product = productById.get(item.productId);
            if (
                !product ||
                !product.sizes.includes(item.size) ||
                !product.colors.includes(item.color)
            ) {
                return null;
            }
            return {
                productId: product.id,
                variantId: `${product.id}-${item.size}-${item.color}`,
                name: product.name,
                size: item.size,
                color: item.color,
                quantity: item.quantity,
                price: product.price
            };
        });
        if (orderProducts.some(product => !product)) {
            return json(res, 400, {
                error: "Un article n’est plus disponible. Rechargez la boutique."
            });
        }

        const subtotal = orderProducts.reduce(
            (total, product) => total + product.price * product.quantity,
            0
        );
        if (!Number.isSafeInteger(subtotal) || subtotal > 2147483647) {
            return json(res, 400, { error: "Le montant de la commande est trop élevé." });
        }
        let discount = 0;
        let patternCommission = 0;
        const promoCode = String(body.promoCode || "").trim().toUpperCase();
        if (promoCode) {
            if (!/^[A-Z0-9-]{2,40}$/.test(promoCode)) {
                return json(res, 400, { error: "Code promotionnel invalide." });
            }
            const promos = await supabaseRequest(
                `promo_codes?select=code,pattern_account_id,discount_per_item,active&code=eq.${encodeURIComponent(promoCode)}&active=eq.true&limit=1`
            );
            const promo = promos[0];
            if (!promo) {
                return json(res, 400, { error: "Ce code promotionnel n’est pas actif." });
            }
            discount = Math.min(
                subtotal,
                promo.pattern_account_id
                    ? orderProducts.reduce(
                        (total, item) => total +
                            Math.min(item.price, promo.discount_per_item) * item.quantity,
                        0
                    )
                    : promo.discount_per_item
            );
            if (promo.pattern_account_id) {
                const settings = await supabaseRequest(
                    "app_settings?select=value&key=eq.pattern_commission_pool&limit=1"
                );
                const commissionPool = Number(settings[0]?.value ?? 1000);
                patternCommission = orderProducts.reduce(
                    (total, item) => total + item.quantity * (
                        commissionPool - Math.min(item.price, promo.discount_per_item)
                    ),
                    0
                );
            }
        }

        const account = await getUser(req, res);
        const now = new Date();
        const reference = `DDRKY-${now.getTime()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
        const hasDeliveryDistance =
            body.deliveryEstimateDistanceKm !== null &&
            body.deliveryEstimateDistanceKm !== undefined &&
            body.deliveryEstimateDistanceKm !== "";
        const hasDeliveryEstimate =
            body.deliveryEstimateFeeFcfa !== null &&
            body.deliveryEstimateFeeFcfa !== undefined &&
            body.deliveryEstimateFeeFcfa !== "";
        const deliveryDistance = Number(body.deliveryEstimateDistanceKm);
        const deliveryEstimate = Number(body.deliveryEstimateFeeFcfa);
        const order = {
            id: reference,
            account_id: account?.id || null,
            name: body.name.trim(),
            phone: body.phone.trim(),
            address: body.address.trim(),
            delivery_latitude: body.latitude === "" ? null : body.latitude ?? null,
            delivery_longitude: body.longitude === "" ? null : body.longitude ?? null,
            payment: body.payment,
            products: orderProducts,
            subtotal,
            discount,
            total: subtotal - discount,
            delivery_estimate_distance_km:
                hasDeliveryDistance &&
                    Number.isFinite(deliveryDistance) &&
                    deliveryDistance >= 0
                    ? deliveryDistance
                    : null,
            delivery_estimate_fee_fcfa:
                hasDeliveryEstimate &&
                    Number.isInteger(deliveryEstimate) &&
                    deliveryEstimate >= 0
                    ? deliveryEstimate
                    : null,
            pattern_commission: patternCommission,
            promo_code: promoCode || null
        };
        const saved = await supabaseRequest("orders", {
            method: "POST",
            body: order
        });
        if (!Array.isArray(saved) || !saved[0]) {
            throw new Error("Supabase did not return the saved order.");
        }

        return json(res, 201, {
            placed_reference: saved[0].id,
            placed_subtotal_fcfa: saved[0].subtotal,
            placed_discount_fcfa: saved[0].discount,
            placed_total_fcfa: saved[0].total
        });
    } catch (error) {
        return handleError(res, error);
    }
};
