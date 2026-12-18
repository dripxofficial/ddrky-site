"use strict";

const crypto = require("node:crypto");

const ADMIN_COOKIE = "__Host-ddrky-admin";
const USER_ACCESS_COOKIE = "__Host-ddrky-access";
const USER_REFRESH_COOKIE = "__Host-ddrky-refresh";
const ADMIN_SESSION_SECONDS = 8 * 60 * 60;

function json(res, status, body) {
    res.status(status).setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify(body));
}

function readBody(req) {
    if (req.body && typeof req.body === "object") return req.body;
    if (typeof req.body === "string") {
        try {
            return JSON.parse(req.body);
        } catch {
            return null;
        }
    }
    return null;
}

function requiredEnv(name) {
    const value = process.env[name];
    if (!value) throw new Error(`Missing required environment variable: ${name}`);
    return value;
}

function getSupabaseConfig() {
    return {
        url: requiredEnv("SUPABASE_URL").replace(/\/+$/, ""),
        serviceKey: requiredEnv("SUPABASE_SERVICE_ROLE_KEY")
    };
}

async function supabaseRequest(path, options) {
    const { url, serviceKey } = getSupabaseConfig();
    const response = await fetch(`${url}/rest/v1/${path}`, {
        method: options?.method || "GET",
        headers: {
            apikey: serviceKey,
            Authorization: `Bearer ${serviceKey}`,
            "Content-Type": "application/json",
            Prefer: options?.prefer || "return=representation",
            ...(options?.headers || {})
        },
        body: options?.body === undefined
            ? undefined
            : JSON.stringify(options.body)
    });

    const text = await response.text();
    let payload = null;
    if (text) {
        try {
            payload = JSON.parse(text);
        } catch {
            throw new Error("Supabase returned an unreadable response.");
        }
    }

    if (!response.ok) {
        const detail = payload?.message || payload?.error || `HTTP ${response.status}`;
        throw new Error(`Supabase request failed: ${detail}`);
    }

    return payload;
}

function safeEqual(left, right) {
    const leftBuffer = Buffer.from(String(left));
    const rightBuffer = Buffer.from(String(right));
    return leftBuffer.length === rightBuffer.length &&
        crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

function getCookie(req, name) {
    const cookieHeader = req.headers.cookie || "";
    const cookie = cookieHeader.split(";").map(value => value.trim())
        .find(value => value.startsWith(`${name}=`));
    if (!cookie) return "";
    try {
        return decodeURIComponent(cookie.slice(name.length + 1));
    } catch {
        return "";
    }
}

function cookieOptions(req, maxAge) {
    const forwardedProto = req.headers["x-forwarded-proto"];
    const secure = process.env.NODE_ENV === "production" ||
        forwardedProto === "https";
    return `Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
}

function setCookies(res, cookies) {
    const existing = res.getHeader("Set-Cookie");
    const values = Array.isArray(existing)
        ? existing
        : existing
            ? [String(existing)]
            : [];
    res.setHeader("Set-Cookie", values.concat(cookies));
}

function signAdminSession(expiresAt) {
    const secret = requiredEnv("ADMIN_SESSION_SECRET");
    if (Buffer.byteLength(secret, "utf8") < 32) {
        throw new Error("ADMIN_SESSION_SECRET must contain at least 32 bytes.");
    }
    const payload = String(expiresAt);
    const signature = crypto.createHmac("sha256", secret)
        .update(payload)
        .digest("base64url");
    return `${payload}.${signature}`;
}

function verifyAdminSession(token) {
    const [expiresAt, signature, extra] = String(token || "").split(".");
    if (!expiresAt || !signature || extra !== undefined) return false;
    const expiration = Number(expiresAt);
    if (!Number.isSafeInteger(expiration) || expiration <= Date.now()) return false;

    const expected = signAdminSession(expiration);
    return safeEqual(signature, expected.split(".")[1]);
}

function startAdminSession(req, res) {
    const expiresAt = Date.now() + ADMIN_SESSION_SECONDS * 1000;
    const token = signAdminSession(expiresAt);
    setCookies(res, [
        `${ADMIN_COOKIE}=${encodeURIComponent(token)}; ${cookieOptions(
            req,
            ADMIN_SESSION_SECONDS
        )}`
    ]);
}

function clearAdminSession(req, res) {
    setCookies(res, [
        `${ADMIN_COOKIE}=; ${cookieOptions(req, 0)}`
    ]);
}

function requireAdmin(req, res) {
    if (!verifyAdminSession(getCookie(req, ADMIN_COOKIE))) {
        json(res, 401, { error: "Connexion administrateur requise." });
        return false;
    }
    return true;
}

function clearUserSession(req, res) {
    setCookies(res, [
        `${USER_ACCESS_COOKIE}=; ${cookieOptions(req, 0)}`,
        `${USER_REFRESH_COOKIE}=; ${cookieOptions(req, 0)}`
    ]);
}

function setUserSession(req, res, session) {
    const accessAge = Math.max(0, Number(session.expires_in) || 3600);
    const refreshAge = 60 * 60 * 24 * 30;
    setCookies(res, [
        `${USER_ACCESS_COOKIE}=${encodeURIComponent(session.access_token)}; ${cookieOptions(
            req,
            accessAge
        )}`,
        `${USER_REFRESH_COOKIE}=${encodeURIComponent(session.refresh_token)}; ${cookieOptions(
            req,
            refreshAge
        )}`
    ]);
}

async function authRequest(path, body, accessToken) {
    const { url } = getSupabaseConfig();
    const anonKey = requiredEnv("SUPABASE_ANON_KEY");
    const response = await fetch(`${url}/auth/v1/${path}`, {
        method: "POST",
        headers: {
            apikey: anonKey,
            Authorization: `Bearer ${accessToken || anonKey}`,
            "Content-Type": "application/json"
        },
        body: JSON.stringify(body || {})
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
        const error = new Error(
            payload?.msg || payload?.message || "Supabase Auth request failed."
        );
        error.status = response.status;
        throw error;
    }
    return payload;
}

async function getUser(req, res) {
    const { url } = getSupabaseConfig();
    const anonKey = requiredEnv("SUPABASE_ANON_KEY");
    let accessToken = getCookie(req, USER_ACCESS_COOKIE);
    const refreshToken = getCookie(req, USER_REFRESH_COOKIE);

    if (!accessToken && !refreshToken) return null;

    let response = await fetch(`${url}/auth/v1/user`, {
        headers: {
            apikey: anonKey,
            Authorization: `Bearer ${accessToken}`
        }
    });
    let user = await response.json().catch(() => null);

    if (!response.ok && refreshToken) {
        const refreshed = await authRequest("token?grant_type=refresh_token", {
            refresh_token: refreshToken
        });
        setUserSession(req, res, refreshed);
        accessToken = refreshed.access_token;
        response = await fetch(`${url}/auth/v1/user`, {
            headers: {
                apikey: anonKey,
                Authorization: `Bearer ${accessToken}`
            }
        });
        user = await response.json().catch(() => null);
    }

    req.ddrkyAccessToken = accessToken;
    return response.ok && user?.id ? user : null;
}

function handleError(res, error) {
    console.error("API error:", error);
    if (error?.status && error.status >= 400 && error.status < 500) {
        json(res, error.status, { error: error.message });
        return;
    }
    json(res, 500, { error: "Une erreur serveur est survenue. Réessayez plus tard." });
}

module.exports = {
    ADMIN_SESSION_SECONDS,
    authRequest,
    clearAdminSession,
    clearUserSession,
    getSupabaseConfig,
    getUser,
    getCookie,
    handleError,
    json,
    readBody,
    requireAdmin,
    safeEqual,
    setAdminSession: startAdminSession,
    setUserSession,
    supabaseRequest,
    verifyAdminSession
};
