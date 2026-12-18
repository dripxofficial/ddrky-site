"use strict";

const crypto = require("node:crypto");
const {
    authRequest,
    clearUserSession,
    getCookie,
    getSupabaseConfig,
    getUser,
    handleError,
    json,
    readBody,
    setUserSession,
    supabaseRequest
} = require("../lib/supabase");

function mapProfile(profile) {
    return {
        id: profile.id,
        type: profile.type,
        name: profile.name,
        phone: profile.phone,
        email: profile.email,
        date: new Date(profile.created_at).toLocaleString("fr-FR"),
        patternStatus: profile.pattern_status,
        requestedPatternDiscount: profile.requested_pattern_discount,
        patternDiscount: profile.approved_pattern_discount,
        requestedPatternCode: profile.requested_pattern_code,
        code: profile.pattern_code,
        discount: profile.approved_pattern_discount
    };
}

async function getProfile(userId) {
    const profiles = await supabaseRequest(
        `profiles?select=*&id=eq.${encodeURIComponent(userId)}&limit=1`
    );
    return profiles[0] || null;
}

module.exports = async function accountsHandler(req, res) {
    const action = String(req.query?.action || "");
    try {
        if (req.method === "GET" && action === "session") {
            const user = await getUser(req, res);
            if (!user) return json(res, 200, { authenticated: false });
            const profile = await getProfile(user.id);
            if (!profile) {
                return json(res, 404, { error: "Profil de compte introuvable." });
            }
            return json(res, 200, {
                authenticated: true,
                account: mapProfile(profile)
            });
        }

        if (req.method === "POST") {
            const body = readBody(req);
            if (!body) return json(res, 400, { error: "Requête invalide." });

            if (action === "register") {
                const name = String(body.name || "").trim();
                const phone = String(body.phone || "").trim();
                const email = String(body.email || "").trim().toLowerCase();
                const type = String(body.type || "");
                const password = String(body.password || "");
                const requestedDiscount = Number(body.requestedPatternDiscount);
                if (
                    !name || name.length > 120 ||
                    !phone || phone.length > 40 ||
                    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
                    !["client", "pattern"].includes(type) ||
                    password.length < 12 ||
                    password.length > 128 ||
                    (type === "pattern" &&
                        (!Number.isInteger(requestedDiscount) ||
                            requestedDiscount < 0 ||
                            requestedDiscount > 1000))
                ) {
                    return json(res, 400, {
                        error: "Vérifiez les informations et utilisez un mot de passe d’au moins 12 caractères."
                    });
                }

                const siteUrl = String(process.env.SITE_URL || "").replace(/\/+$/, "");
                if (!siteUrl) throw new Error("SITE_URL must be configured.");
                const result = await authRequest(
                    `signup?redirect_to=${encodeURIComponent(siteUrl)}`,
                    {
                        email,
                        password,
                        data: {
                            type,
                            name,
                            phone,
                            requested_pattern_code: type === "pattern"
                                ? `DDRKY-${crypto.randomBytes(8).toString("hex").toUpperCase()}`
                                : null,
                            requested_pattern_discount:
                                type === "pattern" ? requestedDiscount : null
                        }
                    }
                );
                if (result.session) {
                    setUserSession(req, res, result.session);
                    const profile = await getProfile(result.user.id);
                    return json(res, 201, {
                        authenticated: true,
                        account: profile ? mapProfile(profile) : null,
                        confirmationRequired: false
                    });
                }
                return json(res, 202, {
                    authenticated: false,
                    confirmationRequired: true,
                    message: "Vérifiez votre adresse e-mail pour activer le compte."
                });
            }

            if (action === "login") {
                const email = String(body.email || "").trim().toLowerCase();
                const password = String(body.password || "");
                const type = String(body.type || "");
                if (!email || !password || !["client", "pattern"].includes(type)) {
                    return json(res, 400, { error: "E-mail ou mot de passe manquant." });
                }
                const session = await authRequest("token?grant_type=password", {
                    email,
                    password
                });
                const profile = await getProfile(session.user.id);
                if (!profile || profile.type !== type) {
                    return json(res, 403, { error: "Ce compte DDRKY n’est pas configuré." });
                }
                if (
                    profile.type === "pattern" &&
                    profile.pattern_status === "rejected"
                ) {
                    return json(res, 403, {
                        error: "Votre demande Pattern a été refusée. Contactez DDRKY."
                    });
                }
                setUserSession(req, res, session);
                return json(res, 200, {
                    authenticated: true,
                    account: mapProfile(profile)
                });
            }

            if (action === "callback") {
                const accessToken = String(body.accessToken || "");
                const refreshToken = String(body.refreshToken || "");
                if (!accessToken || !refreshToken) {
                    return json(res, 400, { error: "Lien de confirmation invalide." });
                }
                const { url } = getSupabaseConfig();
                const response = await fetch(`${url}/auth/v1/user`, {
                    headers: {
                        apikey: process.env.SUPABASE_ANON_KEY,
                        Authorization: `Bearer ${accessToken}`
                    }
                });
                const user = await response.json().catch(() => null);
                if (!response.ok || !user?.id) {
                    return json(res, 401, { error: "Le lien de confirmation a expiré." });
                }
                setUserSession(req, res, {
                    access_token: accessToken,
                    refresh_token: refreshToken,
                    expires_in: 3600
                });
                const profile = await getProfile(user.id);
                return json(res, 200, {
                    authenticated: true,
                    account: profile ? mapProfile(profile) : null
                });
            }

            if (action === "logout") {
                const user = await getUser(req, res);
                let warning = "";
                if (user) {
                    try {
                        const { url } = getSupabaseConfig();
                        const response = await fetch(`${url}/auth/v1/logout`, {
                            method: "POST",
                            headers: {
                                apikey: process.env.SUPABASE_ANON_KEY,
                                Authorization: `Bearer ${req.ddrkyAccessToken ||
                                    getCookie(req, "__Host-ddrky-access")}`
                            }
                        });
                        if (!response.ok) warning = "La session Supabase n’a pas pu être révoquée.";
                    } catch (error) {
                        console.error("Supabase logout failed:", error);
                        warning = "La session Supabase n’a pas pu être révoquée.";
                    }
                }
                clearUserSession(req, res);
                return json(res, 200, { authenticated: false, warning });
            }

            if (action === "reset") {
                const email = String(body.email || "").trim().toLowerCase();
                if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
                    return json(res, 400, { error: "Adresse e-mail invalide." });
                }
                const siteUrl = String(process.env.SITE_URL || "").replace(/\/+$/, "");
                if (!siteUrl) throw new Error("SITE_URL must be configured.");
                await authRequest(
                    `recover?redirect_to=${encodeURIComponent(`${siteUrl}/#password-reset`)}`,
                    { email }
                );
                return json(res, 200, {
                    message: "Si ce compte existe, un e-mail de réinitialisation a été envoyé."
                });
            }

            if (action === "update-password") {
                const password = String(body.password || "");
                if (password.length < 12 || password.length > 128) {
                    return json(res, 400, {
                        error: "Le nouveau mot de passe doit contenir au moins 12 caractères."
                    });
                }
                const user = await getUser(req, res);
                if (!user) return json(res, 401, { error: "Session expirée." });
                const accessToken = req.ddrkyAccessToken ||
                    getCookie(req, "__Host-ddrky-access");
                const { url } = getSupabaseConfig();
                const response = await fetch(`${url}/auth/v1/user`, {
                    method: "PUT",
                    headers: {
                        apikey: process.env.SUPABASE_ANON_KEY,
                        Authorization: `Bearer ${accessToken}`,
                        "Content-Type": "application/json"
                    },
                    body: JSON.stringify({ password })
                });
                if (!response.ok) {
                    throw new Error("Impossible de mettre à jour le mot de passe.");
                }
                return json(res, 200, { updated: true });
            }

            if (action === "set-pattern-discount") {
                const discount = Number(body.discount);
                const user = await getUser(req, res);
                if (!user) return json(res, 401, { error: "Session expirée." });
                if (!Number.isInteger(discount) || discount < 0 || discount > 1000) {
                    return json(res, 400, { error: "Réduction invalide." });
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
                const promos = await supabaseRequest(
                    `promo_codes?select=code&pattern_account_id=eq.${encodeURIComponent(user.id)}&limit=1`
                );
                if (!promos[0]) {
                    return json(res, 404, { error: "Code promotionnel introuvable." });
                }
                await supabaseRequest(
                    `profiles?id=eq.${encodeURIComponent(user.id)}`,
                    { method: "PATCH", body: { approved_pattern_discount: discount } }
                );
                await supabaseRequest(
                    `promo_codes?pattern_account_id=eq.${encodeURIComponent(user.id)}`,
                    { method: "PATCH", body: { discount_per_item: discount, active: true } }
                );
                return json(res, 200, { discount });
            }

            return json(res, 400, { error: "Action de compte inconnue." });
        }

        if (req.method === "DELETE" && action === "session") {
            clearUserSession(req, res);
            return json(res, 200, { authenticated: false });
        }

        res.setHeader("Allow", "GET, POST, DELETE");
        return json(res, 405, { error: "Méthode non autorisée." });
    } catch (error) {
        return handleError(res, error);
    }
};
