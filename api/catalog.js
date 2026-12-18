"use strict";

const { handleError, json, supabaseRequest } = require("../lib/supabase");

module.exports = async function catalogHandler(req, res) {
    if (req.method !== "GET") {
        res.setHeader("Allow", "GET");
        return json(res, 405, { error: "Méthode non autorisée." });
    }

    try {
        const products = await supabaseRequest(
            "products?select=id,name,category,price,image,sizes,colors&active=eq.true&order=created_at.desc"
        );
        return json(res, 200, {
            products: products.map(product => ({
                id: product.id,
                slug: product.id,
                name: product.name,
                category: product.category,
                price_fcfa: product.price,
                image_url: product.image,
                product_variants: product.sizes.flatMap(size =>
                    product.colors.map(color => ({
                        id: `${product.id}-${size}-${color}`,
                        size,
                        color,
                        image_url: product.image
                    }))
                )
            }))
        });
    } catch (error) {
        return handleError(res, error);
    }
};
