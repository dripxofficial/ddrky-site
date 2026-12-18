"use strict";

const { handleError, json, supabaseRequest } = require("../lib/supabase");

function getVariantImage(productImage, color) {
    const imageName = String(productImage || "")
        .split(/[\\/]/)
        .pop()
        .split(/[?#]/)[0]
        .toLowerCase();
    if (!["tee-noir.jpeg", "tee-blanc.jpeg"].includes(imageName)) {
        return productImage;
    }

    const normalizedColor = String(color)
        .trim()
        .toLocaleLowerCase("fr")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "");
    if (normalizedColor === "noir") return "tee-noir.jpeg";
    if (normalizedColor === "blanc") return "tee-blanc.jpeg";
    return productImage;
}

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
                        image_url: getVariantImage(product.image, color)
                    }))
                )
            }))
        });
    } catch (error) {
        return handleError(res, error);
    }
};
