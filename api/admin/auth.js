"use strict";

const {
    clearAdminSession,
    getCookie,
    handleError,
    json,
    readBody,
    safeEqual,
    setAdminSession,
    verifyAdminSession
} = require("../../lib/supabase");

const ADMIN_COOKIE = "__Host-ddrky-admin";

module.exports = async function adminAuthHandler(req, res) {
    try {
        if (req.method === "GET") {
            const authenticated = verifyAdminSession(getCookie(req, ADMIN_COOKIE));
            return json(res, 200, { authenticated });
        }

        if (req.method === "DELETE") {
            clearAdminSession(req, res);
            return json(res, 200, { authenticated: false });
        }

        if (req.method !== "POST") {
            res.setHeader("Allow", "GET, POST, DELETE");
            return json(res, 405, { error: "Méthode non autorisée." });
        }

        const body = readBody(req);
        const expectedUsername = process.env.ADMIN_USERNAME;
        const expectedPassword = process.env.ADMIN_PASSWORD;
        if (
            !expectedUsername ||
            !expectedPassword ||
            expectedPassword.length < 16 ||
            expectedPassword.length > 256
        ) {
            throw new Error("Configure ADMIN_USERNAME and a 16-256 character ADMIN_PASSWORD.");
        }
        if (
            !body ||
            !safeEqual(String(body.username || "").trim().toUpperCase(),
                expectedUsername.trim().toUpperCase()) ||
            !safeEqual(String(body.password || ""), expectedPassword)
        ) {
            return json(res, 401, { error: "Nom ou mot de passe incorrect." });
        }

        setAdminSession(req, res);
        return json(res, 200, { authenticated: true });
    } catch (error) {
        return handleError(res, error);
    }
};
