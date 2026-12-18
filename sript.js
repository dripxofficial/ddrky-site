
/* =========================================
   DDRKY — SCRIPT PRINCIPAL
   FROM DARKNESS TO GREATNESS
========================================= */

"use strict";

/* =========================================
   1. OUTILS GÉNÉRAUX
========================================= */

const $ = selector => document.querySelector(selector);
const $$ = selector => document.querySelectorAll(selector);

async function apiRequest(path, { method = "GET", body } = {}) {
    const response = await fetch(path, {
        method,
        credentials: "same-origin",
        headers: body === undefined ? {} : { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body)
    });
    const responseText = await response.text();
    let result;
    try {
        result = responseText ? JSON.parse(responseText) : {};
    } catch {
        throw new Error("Le serveur a renvoyé une réponse invalide.");
    }
    if (!response.ok) {
        throw new Error(result.error || "La requête n’a pas abouti.");
    }
    return result;
}

function getStorage(key, fallback = []) {
    try {
        const value = JSON.parse(localStorage.getItem(key));
        return value ?? fallback;
    } catch (error) {
        console.error("Erreur de lecture :", error);
        return fallback;
    }
}

function saveStorage(key, value) {
    try {
        localStorage.setItem(key, JSON.stringify(value));
    } catch (error) {
        console.error("Erreur de sauvegarde :", error);
        alert("Impossible d'enregistrer les données sur cet appareil.");
    }
}

function openPaymentProofDatabase() {
    return new Promise((resolve, reject) => {
        if (!window.indexedDB) {
            reject(new Error("Le stockage local des captures n'est pas disponible."));
            return;
        }

        const request = window.indexedDB.open("ddrky-demo", 1);
        request.onupgradeneeded = () => {
            if (!request.result.objectStoreNames.contains("payment-proofs")) {
                request.result.createObjectStore("payment-proofs");
            }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(
            request.error || new Error("Impossible d'ouvrir le stockage des captures.")
        );
    });
}

function getPaymentProof(orderId) {
    return openPaymentProofDatabase().then(database => new Promise((resolve, reject) => {
        const transaction = database.transaction("payment-proofs", "readonly");
        const request = transaction.objectStore("payment-proofs").get(orderId);
        request.onsuccess = () => {
            database.close();
            resolve(request.result || null);
        };
        request.onerror = () => {
            database.close();
            reject(request.error || new Error("Impossible de lire la capture."));
        };
    }));
}

function deletePaymentProof(orderId) {
    return openPaymentProofDatabase().then(database => new Promise((resolve, reject) => {
        const transaction = database.transaction("payment-proofs", "readwrite");
        transaction.objectStore("payment-proofs").delete(orderId);
        transaction.oncomplete = () => {
            database.close();
            resolve();
        };
        transaction.onerror = () => {
            database.close();
            reject(transaction.error || new Error("Impossible de supprimer la capture."));
        };
        transaction.onabort = () => {
            database.close();
            reject(transaction.error || new Error("La suppression de la capture a été interrompue."));
        };
    }));
}

function openPaymentProof(orderId) {
    const proofWindow = window.open("about:blank", "_blank");
    if (!proofWindow) {
        alert("Autorisez l'ouverture d'un nouvel onglet pour consulter la capture.");
        return;
    }

    proofWindow.opener = null;
    getPaymentProof(orderId).then(proof => {
        if (!proof) {
            proofWindow.close();
            alert("La capture de paiement est introuvable sur cet appareil.");
            return;
        }
        const url = URL.createObjectURL(proof);
        proofWindow.location.href = url;
        window.setTimeout(() => URL.revokeObjectURL(url), 60000);
    }).catch(error => {
        proofWindow.close();
        alert("Impossible d'ouvrir la capture : " + error.message);
    });
}

function formatPrice(price) {
    return Number(price || 0).toLocaleString("fr-FR") + " FCFA";
}

const patternDiscountPool = 1000;

function getPromoDiscount(promo, items, subtotal) {
    if (!promo) return 0;

    const discount = Number(promo.discount) || 0;
    if (!promo.patternAccountId) {
        return Math.min(subtotal, Math.max(0, discount));
    }

    const discountPerUnit = Math.min(patternDiscountPool, Math.max(0, discount));
    return Math.min(subtotal, items.reduce(
        (total, item) => total + Math.min(
            Number(item.price) || 0,
            discountPerUnit
        ) * Math.max(0, Number(item.quantity) || 0),
        0
    ));
}

function getPatternCommission(products, discountPerItem) {
    const discount = Math.min(
        patternDiscountPool,
        Math.max(0, Number(discountPerItem) || 0)
    );
    return products.reduce((total, item) => {
        const quantity = Math.max(0, Number(item.quantity) || 0);
        const appliedDiscount = Math.min(
            Math.max(0, Number(item.price) || 0),
            discount
        );
        return total + quantity * (patternDiscountPool - appliedDiscount);
    }, 0);
}

function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, character => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#039;"
    })[character]);
}

const adminSessionKey = "ddrky_admin_authenticated";
let remoteAdminAuthenticated = false;
let remoteCatalogLoaded = false;
let remotePromo = null;
const remoteAccountSessions = { client: null, pattern: null };

function isLocalDemoEnvironment() {
    return window.location.protocol === "file:" ||
        ["localhost", "127.0.0.1"].includes(window.location.hostname);
}

function isAdminAuthenticated() {
    return isLocalDemoEnvironment()
        ? sessionStorage.getItem(adminSessionKey) === "true"
        : remoteAdminAuthenticated;
}

function requireAdminAccess() {
    if (isAdminAuthenticated()) return true;

    alert("Connectez-vous pour accéder à l'administration.");
    return false;
}

function renderAdminDashboard() {
    renderAdminMetrics();
    renderAdminProducts();
    renderAdminOrders();
    renderAdminClients();
    renderAdminPatterns();
}

function getOrderDate(order) {
    const timestamp = order.paymentConfirmedAt || order.createdAt;
    if (timestamp) {
        const date = new Date(timestamp);
        if (!Number.isNaN(date.getTime())) return date;
    }

    const match = String(order.date || "").match(
        /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/
    );
    if (match) {
        return new Date(
            Number(match[3]),
            Number(match[2]) - 1,
            Number(match[1]),
            Number(match[4] || 0),
            Number(match[5] || 0),
            Number(match[6] || 0)
        );
    }

    const date = new Date(order.date);
    return Number.isNaN(date.getTime()) ? null : date;
}

function isPaidOrder(order) {
    if (order.paymentStatus) {
        return order.paymentStatus === "confirmed" &&
            order.status !== "Annulée";
    }

    return order.status !== "Annulée" && [
        "Commande confirmée",
        "En préparation",
        "Expédiée",
        "Livrée"
    ].includes(order.status);
}

function renderAdminMetrics() {
    const itemsMetric = $("#admin-monthly-items");
    const revenueMetric = $("#admin-monthly-revenue");
    const pendingMetric = $("#admin-pending-orders");
    const productsMetric = $("#admin-product-count");
    const orangeOrdersMetric = $("#admin-orange-orders");
    const moovOrdersMetric = $("#admin-moov-orders");
    const deliveryOrdersMetric = $("#admin-delivery-orders");
    const orderCountMetric = $("#admin-monthly-orders");
    const productCostMetric = $("#admin-product-cost");
    const pendingPaymentMetric = $("#admin-pending-payments");
    const paidShareMetric = $("#admin-paid-share");
    const pendingShareMetric = $("#admin-pending-share");
    if (!itemsMetric || !revenueMetric || !pendingMetric || !productsMetric) return;

    const now = new Date();
    const orders = getStorage("ddrky_orders", []);
    const paidOrdersThisMonth = orders.filter(order => {
        if (!isPaidOrder(order)) return false;
        const date = getOrderDate(order);
        return date &&
            date.getFullYear() === now.getFullYear() &&
            date.getMonth() === now.getMonth();
    });
    const soldItems = paidOrdersThisMonth.reduce(
        (total, order) => total + (order.products || []).reduce(
            (orderTotal, item) => orderTotal + Math.max(0, Number(item.quantity) || 0),
            0
        ),
        0
    );
    const revenue = paidOrdersThisMonth.reduce(
        (total, order) => total + Math.max(0, Number(order.total) || 0),
        0
    );

    itemsMetric.textContent = String(soldItems);
    revenueMetric.textContent = formatPrice(revenue);
    if (orderCountMetric) orderCountMetric.textContent = String(orders.length);
    if (productCostMetric) productCostMetric.textContent = formatPrice(revenue);
    pendingMetric.textContent = String(
        orders.filter(order =>
            !isPaidOrder(order) && order.status !== "Annulée"
        ).length
    );
    productsMetric.textContent = String(
        getCatalogProducts().length +
        (localCatalogPreview && getCatalogProducts().length === 0 ? 1 : 0)
    );

    if (orangeOrdersMetric) {
        orangeOrdersMetric.textContent = String(orders.filter(order =>
            String(order.paymentMethod || "").toLowerCase().includes("orange")
        ).length);
    }
    if (moovOrdersMetric) {
        moovOrdersMetric.textContent = String(orders.filter(order =>
            String(order.paymentMethod || "").toLowerCase().includes("moov")
        ).length);
    }
    if (deliveryOrdersMetric) {
        deliveryOrdersMetric.textContent = String(orders.filter(order =>
            order.status !== "Annulée" &&
            ["Frais de livraison à confirmer", "Paiement confirmé", "En préparation"].includes(order.status)
        ).length);
    }
    const pendingCount = orders.filter(order =>
        !isPaidOrder(order) && order.status !== "Annulée"
    ).length;
    if (pendingPaymentMetric) pendingPaymentMetric.textContent = String(pendingCount);
    if (paidShareMetric || pendingShareMetric) {
        const total = orders.length;
        const paid = total - pendingCount;
        const paidPercent = total ? Math.round((paid / total) * 100) : 0;
        if (paidShareMetric) paidShareMetric.textContent = paidPercent + "%";
        if (pendingShareMetric) pendingShareMetric.textContent = (100 - paidPercent) + "%";
    }

    const monthBuckets = [];
    for (let offset = 3; offset >= 0; offset -= 1) {
        const date = new Date(now.getFullYear(), now.getMonth() - offset, 1);
        const monthOrders = orders.filter(order => {
            const orderDate = getOrderDate(order);
            return orderDate &&
                orderDate.getFullYear() === date.getFullYear() &&
                orderDate.getMonth() === date.getMonth();
        });
        monthBuckets.push({
            orders: monthOrders.length,
            sales: monthOrders.reduce((total, order) =>
                total + (order.products || []).reduce(
                    (sum, item) => sum + Math.max(0, Number(item.quantity) || 0),
                    0
                ), 0),
        });
    }

    function chartPoints(values) {
        const max = Math.max(1, ...values);
        return values.map((value, index) => {
            const x = 18 + index * (260 / 3);
            const y = 118 - (value / max) * 76;
            return `${Math.round(x)},${Math.round(y)}`;
        }).join(" ");
    }

    const salesLine = $("#admin-sales-line");
    const orderLine = $("#admin-order-line");
    if (salesLine) salesLine.setAttribute("points", chartPoints(monthBuckets.map(bucket => bucket.sales)));
    if (orderLine) orderLine.setAttribute("points", chartPoints(monthBuckets.map(bucket => bucket.orders)));
    const lineLabels = $("#admin-line-labels");
    if (lineLabels) {
        lineLabels.innerHTML = monthBuckets.map((bucket, index) => {
            const date = new Date(now.getFullYear(), now.getMonth() - (3 - index), 1);
            return `<span>${new Intl.DateTimeFormat("fr-FR", { month: "short" }).format(date)}</span>`;
        }).join("");
    }

    const barChart = $("#admin-bar-chart");
    if (barChart) {
        const productCounts = [0, 0, 0, 0, 0];
        const catalog = getCatalogProducts();
        catalog.forEach((product, index) => {
            productCounts[index % 5] += 1;
        });
        const maxCount = Math.max(1, ...productCounts);
        barChart.innerHTML = productCounts.map((count, index) => {
            const height = Math.max(12, Math.round((count / maxCount) * 92));
            return `<div><i style="height:${height}%"></i><i style="height:${Math.max(8, height - 18)}%"></i><span>${index + 1}</span></div>`;
        }).join("");
    }

    const paymentDonut = $("#admin-payment-donut");
    if (paymentDonut) {
        const orangeCount = orders.filter(order =>
            String(order.paymentMethod || "").toLowerCase().includes("orange")
        ).length;
        const moovCount = orders.filter(order =>
            String(order.paymentMethod || "").toLowerCase().includes("moov")
        ).length;
        const total = Math.max(1, orders.length);
        const orangeEnd = Math.round((orangeCount / total) * 100);
        const moovEnd = orangeEnd + Math.round((moovCount / total) * 100);
        paymentDonut.style.background =
            `conic-gradient(#5878ec 0 ${orangeEnd}%, #81d0dc ${orangeEnd}% ${moovEnd}%, #e9ebef ${moovEnd}% 100%)`;
        const center = paymentDonut.querySelector(".admin-donut-center");
        if (center) center.textContent = String(orders.length);
    }

    const scatterChart = $(".admin-scatter-chart");
    if (scatterChart) {
        const values = monthBuckets.map(bucket => bucket.orders);
        const max = Math.max(1, ...values);
        scatterChart.innerHTML = values.map((value, monthIndex) =>
            `<span class="dot" style="left:${12 + monthIndex * 24}%;bottom:${Math.round((value / max) * 72 + 8)}%;background:${monthIndex % 2 ? "#5878ec" : "#81d0dc"}"></span>`
        ).join("") +
            values.map((value, monthIndex) =>
                `<span class="dot" style="left:${18 + monthIndex * 21}%;bottom:${Math.round(((value + monthIndex) / Math.max(max + 3, 1)) * 64 + 18)}%;background:${monthIndex % 2 ? "#81d0dc" : "#5878ec"}"></span>`
            ).join("");
    }
}

function updateAdminAccess() {
    const loginPanel = $("#admin-login-panel");
    const adminContent = $("#admin-content");
    const authenticated = isAdminAuthenticated();

    if (loginPanel) loginPanel.hidden = authenticated;
    if (adminContent) adminContent.hidden = !authenticated;
}

async function loginAdmin(event) {
    event?.preventDefault();
    const username = $("#admin-login-name")?.value.trim().toUpperCase();
    const code = $("#admin-login-code")?.value.trim().toUpperCase();
    if (isLocalDemoEnvironment()) {
        if (username !== "DDRKY" || code !== "FDTG") {
            alert("Nom ou code d’accès incorrect.");
            return;
        }
        sessionStorage.setItem(adminSessionKey, "true");
    } else {
        try {
            await apiRequest("/api/admin/auth", {
                method: "POST",
                body: {
                    username,
                    password: $("#admin-login-code")?.value || ""
                }
            });
            remoteAdminAuthenticated = true;
            await loadRemoteAdminData();
        } catch (error) {
            alert("Connexion ADMIN impossible : " + error.message);
            return;
        }
    }
    updateAdminAccess();
    renderAdminDashboard();
}

async function logoutAdmin() {
    if (!isLocalDemoEnvironment()) {
        try {
            await apiRequest("/api/admin/auth", { method: "DELETE" });
        } catch (error) {
            alert("La session serveur n’a pas pu être fermée : " + error.message);
            return;
        }
        remoteAdminAuthenticated = false;
        [
            "ddrky_products",
            "ddrky_orders",
            "ddrky_accounts",
            "ddrky_codes",
            "ddrky_pattern_withdrawals"
        ].forEach(key => localStorage.removeItem(key));
    }
    sessionStorage.removeItem(adminSessionKey);
    updateAdminAccess();
}

async function restoreAdminSession() {
    if (isLocalDemoEnvironment()) return;
    try {
        const result = await apiRequest("/api/admin/auth");
        remoteAdminAuthenticated = result.authenticated === true;
        if (remoteAdminAuthenticated) await loadRemoteAdminData();
        updateAdminAccess();
        if (remoteAdminAuthenticated) renderAdminDashboard();
    } catch (error) {
        remoteAdminAuthenticated = false;
        updateAdminAccess();
        console.error("Impossible de restaurer la session ADMIN:", error);
    }
}

async function loadRemoteAdminData() {
    const data = await apiRequest("/api/admin/data");
    const keys = {
        products: "ddrky_products",
        orders: "ddrky_orders",
        accounts: "ddrky_accounts",
        codes: "ddrky_codes",
        withdrawals: "ddrky_pattern_withdrawals"
    };
    Object.keys(keys).forEach(key => {
        const value = Array.isArray(data[key]) ? data[key] : [];
        saveStorage(keys[key], value);
    });
    if (Number.isFinite(data.commissionPool)) {
        saveStorage("ddrky_commission_pool", data.commissionPool);
    }
    adminProducts = Array.isArray(data.products) ? data.products : [];
    return data;
}

/* =========================================
   2. NAVIGATION
========================================= */

const mainSectionIds = [
    "accueil",
    "boutique",
    "vision"
];

const mainPageIds = [...mainSectionIds, "articles-recents"];

const secondaryPageIds = [
    "panier",
    "commande",
    "espace-client",
    "espace-mannequin",
    "espace-admin",
    "inscription-client",
    "inscription-pattern"
];

function showPage(pageId) {
    const target = document.getElementById(pageId);

    if (!target) {
        alert("Cette page n'est pas encore disponible.");
        closeMenu();
        return;
    }

    document.body.classList.toggle(
        "secondary-mode",
        secondaryPageIds.includes(pageId)
    );

    if (pageId === "espace-admin") updateAdminAccess();

    [...mainPageIds, ...secondaryPageIds].forEach(id => {
        const page = document.getElementById(id);

        if (page) {
            page.hidden = id !== pageId;
        }
    });

    if (pageId === "espace-mannequin") {
        renderPatternDashboard();
    }
    if (pageId === "espace-client") {
        renderClientDashboard();
    }
    setActiveNavigation("");
    updateSecondaryNavigation(pageId);

    closeMenu();

    window.scrollTo({
        top: 0,
        behavior: "smooth"
    });
}

function showMainPage(pageId) {
    if (!mainPageIds.includes(pageId)) return;

    document.body.classList.remove("secondary-mode");
    const activeSectionId = pageId === "articles-recents"
        ? "accueil"
        : pageId;

    [...mainPageIds, ...secondaryPageIds].forEach(id => {
        const page = document.getElementById(id);

        if (page) {
            const isActiveSection = id === activeSectionId;
            const isHomeContent = activeSectionId === "accueil" &&
                id === "articles-recents";
            page.hidden = !isActiveSection && !isHomeContent;
        }
    });

    setActiveNavigation(pageId);
    updateSecondaryNavigation("");
    closeMenu();

    const target = document.getElementById(pageId);

    if (target) {
        target.scrollIntoView({
            behavior: "smooth",
            block: "start"
        });
    }
}

function showPageFromHash(force = false) {
    const pageId = window.location.hash.slice(1);

    if (pageId === "atelier-ddrky") {
        if (force || $("#espace-admin")?.hidden) showPage("espace-admin");
        return;
    }

    if (mainPageIds.includes(pageId)) {
        const activeMainPageId = mainSectionIds.find(id =>
            !document.getElementById(id)?.hidden
        );
        const targetPageId = pageId === "articles-recents"
            ? "accueil"
            : pageId;

        if (force || activeMainPageId !== targetPageId) {
            showMainPage(pageId);
        }
        return;
    }

    if (secondaryPageIds.includes(pageId)) {
        if (force || document.getElementById(pageId)?.hidden) {
            showPage(pageId);
        }
        return;
    }

    if (!pageId && (force || $("#accueil")?.hidden)) {
        showMainPage("accueil");
    }
}

function setActiveNavigation(pageId) {
    const activePage = pageId === "articles-recents" ? "accueil" : pageId;

    $$(".navigation a[data-page]").forEach(link => {
        const isActive = Boolean(activePage) && link.dataset.page === activePage;
        link.classList.toggle("active", isActive);

        if (isActive) {
            link.setAttribute("aria-current", "page");
        } else {
            link.removeAttribute("aria-current");
        }
    });
}

function updateSecondaryNavigation(pageId) {
    const navigation = $("#secondary-space-nav");
    if (!navigation) return;

    const activePage = pageId === "inscription-client"
        ? "espace-client"
        : pageId === "inscription-pattern"
            ? "espace-mannequin"
            : pageId;
    navigation.hidden =
        pageId === "espace-admin" ||
        !secondaryPageIds.includes(pageId);

    navigation.querySelectorAll("[data-secondary-page]").forEach(link => {
        const isActive = Boolean(activePage) &&
            link.dataset.secondaryPage === activePage;

        if (isActive) {
            link.setAttribute("aria-current", "page");
        } else {
            link.removeAttribute("aria-current");
        }
    });
}

/* =========================================
   3. MENU DÉROULANT
========================================= */

function toggleMenu() {
    const menu = $("#menu-dropdown");

    if (!menu) return;

    const opening = menu.hidden;

    menu.hidden = !opening;
    menu.classList.toggle("show", opening);
}

function closeMenu() {
    const menu = $("#menu-dropdown");

    if (!menu) return;

    menu.hidden = true;
    menu.classList.remove("show");
}

document.addEventListener("click", event => {
    const menu = $("#menu-dropdown");
    const button = $(".menu-button");

    if (
        menu &&
        !menu.contains(event.target) &&
        button &&
        !button.contains(event.target)
    ) {
        closeMenu();
    }
});

/* =========================================
   4. BARRE DE RECHERCHE
========================================= */

function toggleSearch() {
    const search = $("#search-area");

    if (!search) return;

    search.classList.toggle("show");

    if (search.classList.contains("show")) {
        $("#site-search")?.focus();
    }
}

function searchProducts() {
    const input = $("#site-search");
    const catalogInput = $("#catalog-search");

    if (!input) return;

    const query = input.value.trim().toLowerCase();
    const pageId = ["accueil", "boutique", "vision"].includes(query)
        ? query
        : "";

    if (pageId) {
        if (pageId === "boutique" && catalogInput) {
            catalogInput.value = "";
        }

        showMainPage(pageId);

        if (pageId === "boutique") {
            filterProducts();
        }
        return;
    }

    if (catalogInput) {
        catalogInput.value = query;
    }

    showMainPage("boutique");
    filterProducts();
}

/* =========================================
   5. FILTRAGE DES PRODUITS
========================================= */

function filterProducts() {
    const search = ($("#catalog-search")?.value || "")
        .toLowerCase()
        .trim();

    const category = $("#category-filter")?.value || "";
    const maxPrice = Number($("#price-filter")?.value || 0);
    const size = ($("#size-filter")?.value || "").toLowerCase();
    const color = ($("#color-filter")?.value || "").toLowerCase();

    const products = $$("#product-catalog .shop-product");
    let visibleProducts = 0;

    products.forEach(product => {
        const name = (product.dataset.name || "").toLowerCase();
        const productCategory = product.dataset.category || "";
        const price = Number(product.dataset.price || 0);
        const sizes = (product.dataset.sizes || "")
            .split(",").map(value => value.trim().toLowerCase()).filter(Boolean);
        const colors = (product.dataset.colors || "")
            .split(",").map(value => value.trim().toLowerCase()).filter(Boolean);
        const matchesSearch = name.includes(search);
        const matchesCategory =
            !category || productCategory === category;
        const matchesPrice =
            !maxPrice || price <= maxPrice;
        const matchesSize = !size || sizes.includes(size);
        const matchesColor = !color || colors.includes(color);
        product.hidden = !(
            matchesSearch &&
            matchesCategory &&
            matchesPrice &&
            matchesSize &&
            matchesColor
        );
        if (!product.hidden) visibleProducts += 1;
    });

    const emptyMessage = $("#no-products-message");
    if (emptyMessage) emptyMessage.hidden = visibleProducts > 0;
}

function renderCatalogFilters() {
    const sizes = new Map();
    const colors = new Map();

    $$("#product-catalog .shop-product").forEach(product => {
        (product.dataset.sizes || "").split(",").forEach(value => {
            const label = value.trim();
            if (label) sizes.set(label.toLowerCase(), label);
        });
        (product.dataset.colors || "").split(",").forEach(value => {
            const label = value.trim();
            if (label) colors.set(label.toLowerCase(), label);
        });
    });

    [
        ["#size-filter", sizes, "Toutes les tailles"],
        ["#color-filter", colors, "Toutes les couleurs"]
    ].forEach(([selector, values, label]) => {
        const select = $(selector);
        if (!select) return;

        const selected = select.value;
        select.replaceChildren(new Option(label, ""));
        [...values.entries()]
            .sort((left, right) => left[1].localeCompare(right[1], "fr"))
            .forEach(([value, text]) => select.add(new Option(text, value)));
        select.value = values.has(selected) ? selected : "";
    });
}

/* =========================================
   6. COULEUR DU PRODUIT
========================================= */

let selectedColor = "noir";

function selectColor(color) {
    if (!["noir", "blanc"].includes(color)) return;

    selectedColor = color;

    const image = $("#product-image");

    if (image) {
        image.src = color === "noir"
            ? "tee-noir.jpeg"
            : "tee-blanc.jpeg";
    }

    $$(".color-button").forEach(button => {
        button.classList.remove("active");
    });

    const selectedButton = color === "noir"
        ? $(".color-button.black")
        : $(".color-button.white");

    selectedButton?.classList.add("active");
}

/* =========================================
   7. PANIER
========================================= */

let cart = getStorage("ddrky_cart", []);

if (!Array.isArray(cart)) {
    cart = [];
}

function saveCart() {
    saveStorage("ddrky_cart", cart);
    renderCart();
}

function addProductToCart() {
    const size = $("#product-size")?.value;
    const quantity = Number($("#product-quantity")?.value || 1);

    if (!size) {
        alert("Veuillez choisir votre taille.");
        return;
    }

    if (!Number.isInteger(quantity) || quantity < 1) {
        alert("Veuillez choisir une quantité valide.");
        return;
    }

    const product = {
        productId: "ambition",
        id: "ambition-" + selectedColor + "-" + size,
        name: "T-shirt AMBITION",
        color: selectedColor,
        size: size,
        price: 5000,
        quantity: quantity,
        image: selectedColor === "noir"
            ? "tee-noir.jpeg"
            : "tee-blanc.jpeg"
    };

    const existing = cart.find(item => item.id === product.id);
    if (existing) {
        existing.quantity += quantity;
    } else {
        cart.push(product);
    }

    saveCart();

    alert("T-shirt ajouté au panier !");
}

function removeFromCart(id) {
    cart = cart.filter(item => item.id !== id);
    saveCart();
}

function changeCartQuantity(id, quantity) {
    const item = cart.find(product => product.id === id);

    if (!item) return;

    quantity = Number(quantity);

    if (!Number.isInteger(quantity) || quantity < 1) {
        removeFromCart(id);
        return;
    }

    item.quantity = quantity;
    saveCart();
}

function renderCart() {
    const container = $("#cart-items");
    const totalContainer = $("#cart-total");
    const counter = $("#cart-count");

    const totalQuantity = cart.reduce(
        (sum, item) => sum + Number(item.quantity || 0),
        0
    );

    const totalPrice = cart.reduce(
        (sum, item) =>
            sum + Number(item.price || 0) *
            Number(item.quantity || 0),
        0
    );

    if (counter) {
        counter.textContent = totalQuantity;
    }

    if (container) {
        if (cart.length === 0) {
            container.innerHTML =
                "<p>Votre panier est actuellement vide.</p>";
        } else {
            container.innerHTML = cart.map(item => `
                <div class="cart-line">
                    <img
                        src="${escapeHTML(item.image)}"
                        alt="${escapeHTML(item.name)}"
                        style="width:65px;height:65px;object-fit:contain;"
                    >

                    <div>
                        <strong>${escapeHTML(item.name)}</strong>
                        <p>Couleur : ${escapeHTML(item.color)}</p>
                        <p>Taille : ${escapeHTML(item.size)}</p>
                        <p>Prix : ${formatPrice(item.price)}</p>

                        <label>
                            Quantité :
                            <input
                                type="number"
                                min="1"
                                value="${Number(item.quantity)}"
                                onchange="changeCartQuantity('${escapeHTML(item.id)}', this.value)"
                                style="width:65px;padding:5px;"
                            >
                        </label>

                        <button
                            type="button"
                            onclick="removeFromCart('${escapeHTML(item.id)}')"
                        >
                            SUPPRIMER
                        </button>
                    </div>
                </div>
                <hr>
            `).join("");
        }
    }

    if (totalContainer) {
        totalContainer.innerHTML =
            `<h3>Total : ${formatPrice(totalPrice)}</h3>`;
    }

    renderCheckoutSummary();
}

/* =========================================
   8. FINALISATION DE COMMANDE
========================================= */

function goToCheckout() {
    if (cart.length === 0) {
        alert("Votre panier est vide.");
        return;
    }

    $("#order-form").hidden = false;
    $("#order-confirmation").hidden = true;
    renderCheckoutSummary();
    showPage("commande");
}

function renderCheckoutSummary() {
    const itemsContainer = $("#order-summary-items");
    const deliveryContainer = $("#order-summary-delivery");
    const totalContainer = $("#order-summary-total");

    if (!itemsContainer || !totalContainer) return;

    const subtotal = cart.reduce(
        (sum, item) => sum + Number(item.price || 0) * Number(item.quantity || 0),
        0
    );
    itemsContainer.innerHTML = cart.length
        ? cart.map(item => `
            <p>${escapeHTML(item.name)} — ${escapeHTML(item.size || "")}
                — ${Number(item.quantity)} × ${formatPrice(item.price)}</p>
        `).join("")
        : "<p>Votre panier est vide.</p>";
    const promo = localCatalogPreview && appliedPromoCode
        ? getStorage("ddrky_codes", []).find(code =>
            code.active &&
            String(code.code).toUpperCase() === appliedPromoCode
        )
        : appliedPromoCode
            ? remotePromo
            : null;
    const discount = getPromoDiscount(promo, cart, subtotal);
    const merchandiseTotal = subtotal - discount;
    const estimatedFee = deliveryEstimate?.deliveryFeeFcfa || 0;

    if (deliveryContainer) {
        deliveryContainer.textContent = deliveryEstimate
            ? "Livraison estimée (" +
                formatDeliveryDistance(deliveryEstimate.distanceKm) +
                " km) : " + formatPrice(deliveryEstimate.deliveryFeeFcfa)
            : "Livraison estimée : en attente de position";
    }

    totalContainer.textContent =
        (deliveryEstimate ? "Total estimé : " : "Total articles : ") +
        formatPrice(merchandiseTotal + estimatedFee) +
        (discount > 0 ? ` · Réduction : ${formatPrice(discount)}` : "");
}

let appliedPromoCode = "";
let deliveryEstimate = null;
const deliveryStoreLocation = {
    latitude: 12.423314936798649,
    longitude: -1.5252724161572846
};
const deliveryRateFcfaPerKm = 100;
const earthRadiusKm = 6371.0088;

function formatDeliveryDistance(distanceKm) {
    return new Intl.NumberFormat("fr-FR", {
        maximumFractionDigits: 2
    }).format(distanceKm);
}

function estimateDeliveryDistanceKm(fromLatitude, fromLongitude, toLatitude, toLongitude) {
    const radians = degrees => degrees * Math.PI / 180;
    const latitudeDelta = radians(toLatitude - fromLatitude);
    const longitudeDelta = radians(toLongitude - fromLongitude);
    const fromLatitudeRadians = radians(fromLatitude);
    const toLatitudeRadians = radians(toLatitude);
    const haversine =
        Math.sin(latitudeDelta / 2) ** 2 +
        Math.cos(fromLatitudeRadians) *
            Math.cos(toLatitudeRadians) *
            Math.sin(longitudeDelta / 2) ** 2;
    const boundedHaversine = Math.min(1, Math.max(0, haversine));

    return 2 * earthRadiusKm * Math.atan2(
        Math.sqrt(boundedHaversine),
        Math.sqrt(1 - boundedHaversine)
    );
}

async function applyPromoCode() {
    const input = $("#order-promo-code");
    const status = $("#promo-status");
    const code = input?.value.trim().toUpperCase() || "";

    if (!code) {
        appliedPromoCode = "";
        remotePromo = null;
        if (status) status.textContent = "Veuillez saisir un code promotionnel.";
        renderCheckoutSummary();
        return;
    }

    if (localCatalogPreview) {
        remotePromo = null;
        const promo = getStorage("ddrky_codes", []).find(item =>
            item.active && String(item.code).toUpperCase() === code
        );
        if (!promo) {
            appliedPromoCode = "";
            if (status) status.textContent = "Ce code promotionnel n’est pas actif.";
            renderCheckoutSummary();
            return;
        }

        appliedPromoCode = code;
        const subtotal = cart.reduce(
            (total, item) =>
                total + Number(item.price || 0) * Number(item.quantity || 0),
            0
        );
        const discount = getPromoDiscount(promo, cart, subtotal);
        if (status) status.textContent = `Code appliqué : −${formatPrice(discount)}.`;
        renderCheckoutSummary();
        return;
    }

    try {
        const result = await apiRequest(
            `/api/promo-codes?code=${encodeURIComponent(code)}`
        );
        remotePromo = result.promo;
        appliedPromoCode = code;
        const subtotal = cart.reduce(
            (total, item) =>
                total + Number(item.price || 0) * Number(item.quantity || 0),
            0
        );
        const discount = getPromoDiscount(remotePromo, cart, subtotal);
        if (status) status.textContent = `Code appliqué : −${formatPrice(discount)}.`;
        renderCheckoutSummary();
    } catch (error) {
        appliedPromoCode = "";
        remotePromo = null;
        if (status) status.textContent = error.message;
        renderCheckoutSummary();
    }
}

function getCustomerLocation() {
    const status = $("#location-status");
    const estimateStatus = $("#delivery-estimate-status");
    const latitudeInput = $("#customer-latitude");
    const longitudeInput = $("#customer-longitude");

    deliveryEstimate = null;
    if (latitudeInput) latitudeInput.value = "";
    if (longitudeInput) longitudeInput.value = "";
    if (estimateStatus) {
        estimateStatus.textContent = "En attente de votre position.";
    }
    renderCheckoutSummary();

    if (!navigator.geolocation) {
        if (status) {
            status.textContent =
                "La géolocalisation n'est pas disponible.";
        }
        if (estimateStatus) {
            estimateStatus.textContent =
                "La position ne peut pas être récupérée sur cet appareil.";
        }
        return;
    }

    if (status) {
        status.textContent = "Récupération de votre position...";
    }

    navigator.geolocation.getCurrentPosition(
        position => {
            const latitude = $("#customer-latitude");
            const longitude = $("#customer-longitude");

            if (latitude) {
                latitude.value = position.coords.latitude;
            }

            if (longitude) {
                longitude.value = position.coords.longitude;
            }

            if (status) {
                status.textContent =
                    "Votre localisation a été récupérée.";
            }

            updateDeliveryEstimate(
                position.coords.latitude,
                position.coords.longitude
            );
        },

        error => {
            const messages = {
                1: "Vous avez refusé l'accès à votre position.",
                2: "Votre position est indisponible.",
                3: "La demande de localisation a expiré."
            };

            if (status) {
                status.textContent =
                    messages[error.code] ||
                    "Impossible de récupérer votre position.";
            }
            if (estimateStatus) {
                estimateStatus.textContent =
                    "Aucune estimation sans position partagée.";
            }
        },

        {
            enableHighAccuracy: true,
            timeout: 15000
        }
    );
}

function updateDeliveryEstimate(latitude, longitude) {
    const status = $("#delivery-estimate-status");
    const customerLatitude = Number(latitude);
    const customerLongitude = Number(longitude);

    if (
        !Number.isFinite(customerLatitude) ||
        customerLatitude < -90 ||
        customerLatitude > 90 ||
        !Number.isFinite(customerLongitude) ||
        customerLongitude < -180 ||
        customerLongitude > 180
    ) {
        deliveryEstimate = null;
        if (status) status.textContent = "La position reçue n’est pas valide.";
        renderCheckoutSummary();
        return;
    }

    const exactDistanceKm = estimateDeliveryDistanceKm(
        deliveryStoreLocation.latitude,
        deliveryStoreLocation.longitude,
        customerLatitude,
        customerLongitude
    );
    const distanceKm = Number(exactDistanceKm.toFixed(2));
    const deliveryFeeFcfa = Math.round(
        exactDistanceKm * deliveryRateFcfaPerKm
    );

    deliveryEstimate = { distanceKm, deliveryFeeFcfa };
    if (status) {
        status.textContent =
            "Distance directe estimée (à vol d’oiseau) : " +
            formatDeliveryDistance(distanceKm) +
            " km · Livraison : " + formatPrice(deliveryFeeFcfa) +
            ". Montant final confirmé sur WhatsApp.";
    }

    renderCheckoutSummary();
}

/* =========================================
   9. ENREGISTREMENT DES COMMANDES
========================================= */

async function submitOrder(event) {
    event.preventDefault();

    if (cart.length === 0) {
        alert("Votre panier est vide.");
        return;
    }

    const form = $("#order-form");

    if (!form || !form.reportValidity()) return;

    const name = $("#customer-name")?.value.trim() || "";
    const phone = $("#customer-phone")?.value.trim() || "";
    const address = $("#customer-address")?.value.trim() || "";
    const payment = $('input[name="payment"]:checked')?.value;
    const latitude = $("#customer-latitude")?.value || "";
    const longitude = $("#customer-longitude")?.value || "";

    if (!payment) {
        alert("Veuillez choisir un moyen de paiement.");
        return;
    }

    const items = cart.map(item => {
        const product = sharedProducts.find(candidate =>
            candidate.id === item.productId ||
            candidate.slug === item.productId
        );
        const variant = product?.product_variants.find(candidate =>
            candidate.id === item.variantId ||
            (candidate.size === item.size && candidate.color === item.color)
        );
        if (!product || !variant) return null;

        return {
            variant_id: variant.id,
            quantity: Number(item.quantity),
            product,
            variant
        };
    });

    if (
        items.some(item =>
            !item ||
            !Number.isInteger(item.quantity) ||
            item.quantity < 1
        )
    ) {
        alert("Un article du panier n’est plus disponible. Rechargez la boutique et vérifiez votre panier.");
        return;
    }

    const submitButton = form.querySelector('button[type="submit"]');
    const status = $("#order-submit-status");
    const previousButtonText = submitButton?.textContent || "";
    if (submitButton) {
        submitButton.disabled = true;
        submitButton.textContent = "ENREGISTREMENT...";
    }
    if (status) {
        status.hidden = true;
        status.textContent = "";
    }

    let result;
    if (localCatalogPreview) {
        const promoCode = $("#order-promo-code")?.value.trim().toUpperCase() || "";
        const promo = promoCode
            ? getStorage("ddrky_codes", []).find(code =>
                code.active &&
                String(code.code).toUpperCase() === promoCode
            )
            : null;

        if (promoCode && !promo) {
            if (status) {
                status.textContent = "Ce code promotionnel n’est pas actif.";
                status.hidden = false;
            }
            if (submitButton) {
                submitButton.disabled = false;
                submitButton.textContent = previousButtonText;
            }
            return;
        }

        const subtotal = items.reduce(
            (total, item) =>
                total + Number(item.product.price_fcfa) * item.quantity,
            0
        );
        const discount = getPromoDiscount(
            promo,
            items.map(item => ({
                price: Number(item.product.price_fcfa),
                quantity: item.quantity
            })),
            subtotal
        );
        const total = subtotal - discount;
        const createdAt = new Date();
        const reference = `DDRKY-${createdAt.getTime()}`;
        const localOrder = {
            id: reference,
            clientAccountId: getSessionAccount("client")?.id || null,
            name,
            phone,
            address,
            delivery_latitude: latitude !== "" ? Number(latitude) : null,
            delivery_longitude: longitude !== "" ? Number(longitude) : null,
            payment,
            paymentMethod: payment,
            products: items.map(item => ({
                productId: item.product.id,
                variantId: item.variant.id,
                name: item.product.name,
                size: item.variant.size,
                color: item.variant.color,
                quantity: item.quantity,
                price: Number(item.product.price_fcfa)
            })),
            subtotal,
            discount,
            total,
            delivery_estimate_distance_km: deliveryEstimate?.distanceKm ?? null,
            delivery_estimate_fee_fcfa: deliveryEstimate?.deliveryFeeFcfa ?? null,
            delivery_fee_fcfa: null,
            promoCode: promo?.code || null,
            patternAccountId: promo?.patternAccountId || null,
            status: "Frais de livraison à confirmer",
            paymentStatus: "pending",
            date: createdAt.toLocaleString("fr-FR"),
            createdAt: createdAt.toISOString()
        };
        const storedOrders = getStorage("ddrky_orders", []);
        const orders = Array.isArray(storedOrders) ? storedOrders : [];
        orders.unshift(localOrder);
        saveStorage("ddrky_orders", orders);
        result = {
            placed_reference: reference,
            placed_subtotal_fcfa: subtotal,
            placed_discount_fcfa: discount,
            placed_total_fcfa: total
        };
    } else if (remoteCatalogLoaded) {
        try {
            const promoCode = $("#order-promo-code")?.value.trim().toUpperCase() || "";
            result = await apiRequest("/api/orders", {
                method: "POST",
                body: {
                    name,
                    phone,
                    address,
                    payment,
                    latitude,
                    longitude,
                    promoCode,
                    deliveryEstimateDistanceKm: deliveryEstimate?.distanceKm ?? null,
                    deliveryEstimateFeeFcfa: deliveryEstimate?.deliveryFeeFcfa ?? null,
                    items: items.map(item => ({
                        productId: String(item.product.id),
                        size: item.variant.size,
                        color: item.variant.color,
                        quantity: item.quantity
                    }))
                }
            });
        } catch (error) {
            if (status) {
                status.textContent = "Commande non enregistrée : " + error.message;
                status.hidden = false;
            }
            if (submitButton) {
                submitButton.disabled = false;
                submitButton.textContent = previousButtonText;
            }
            return;
        }
    } else {
        if (status) {
            status.textContent =
                "La démo fonctionne uniquement depuis un fichier local ou localhost.";
            status.hidden = false;
        }
        if (submitButton) {
            submitButton.disabled = false;
            submitButton.textContent = previousButtonText;
        }
        return;
    }

    const order = {
        id: result.placed_reference,
        name,
        phone,
        address,
        delivery_latitude: latitude !== "" ? Number(latitude) : null,
        delivery_longitude: longitude !== "" ? Number(longitude) : null,
        payment,
        products: items.map(item => ({
            name: item.product.name,
            size: item.variant.size,
            color: item.variant.color,
            quantity: item.quantity
        })),
        subtotal: Number(result.placed_subtotal_fcfa),
        discount: Number(result.placed_discount_fcfa),
        total: Number(result.placed_total_fcfa),
        delivery_estimate_distance_km: deliveryEstimate?.distanceKm ?? null,
        delivery_estimate_fee_fcfa: deliveryEstimate?.deliveryFeeFcfa ?? null
    };

    const orderTotal = $("#order-confirmation-total");
    if (orderTotal) {
        orderTotal.textContent =
            "Montant des articles après réduction : " + formatPrice(order.total);
    }

    cart = [];
    appliedPromoCode = "";
    remotePromo = null;
    saveCart();
    form.reset();
    $("#order-confirmation-reference").textContent = order.id;
    $("#order-confirmation-whatsapp").href = getWhatsAppOrderUrl(order);
    const estimateConfirmation = $("#order-confirmation-estimate");
    const hasEstimate =
        Number.isFinite(order.delivery_estimate_distance_km) &&
        Number.isInteger(order.delivery_estimate_fee_fcfa);
    if (estimateConfirmation) {
        estimateConfirmation.hidden = !hasEstimate;
        if (hasEstimate) {
            estimateConfirmation.textContent =
                "Estimation : " +
                formatDeliveryDistance(order.delivery_estimate_distance_km) +
                " km · " + formatPrice(order.delivery_estimate_fee_fcfa) +
                ". Frais définitifs à confirmer sur WhatsApp.";
        }
    }
    deliveryEstimate = null;
    $("#order-confirmation").hidden = false;
    form.hidden = true;
}

/* =========================================
   10. ADMINISTRATION : PRODUITS
========================================= */

let adminProducts = getStorage("ddrky_products", []);
let editingProductId = "";
let sharedProducts = [];
let localCatalogPreview = false;

if (!Array.isArray(adminProducts)) {
    adminProducts = [];
}

function getCatalogProducts() {
    return adminProducts.filter(product => product && product.id);
}

function renderCatalogProducts() {
    const container = $("#product-catalog");

    if (!container) return;

    container.replaceChildren();
    const status = $("#product-catalog-status");
    const products = sharedProducts.filter(product =>
        product &&
        product.id &&
        Array.isArray(product.product_variants) &&
        product.product_variants.some(variant =>
            variant && variant.id && variant.size && variant.color
        )
    );

    products.forEach(product => {
        const variants = product.product_variants.filter(variant =>
            variant && variant.id && variant.size && variant.color
        );
        const sizes = [...new Set(variants.map(variant => variant.size))];
        const colors = [...new Set(variants.map(variant => variant.color))];
        const productId = String(product.id);
        const initialVariant = variants.find(variant =>
            variant.size === sizes[0] && variant.color === colors[0]
        ) || variants[0];
        const image = getSharedProductImage(product, initialVariant);
        const card = document.createElement("article");

        card.className = "shop-product product-card";
        card.dataset.sharedProduct = "true";
        card.dataset.productId = productId;
        card.dataset.name = product.name || "";
        card.dataset.category = product.category || "";
        card.dataset.price = String(product.price_fcfa || 0);
        card.dataset.sizes = sizes.join(",");
        card.dataset.colors = colors.join(",");
        const purchaseControls = `
            <label for="catalog-color-${escapeHTML(productId)}">Couleur</label>
            <select class="extra-select" id="catalog-color-${escapeHTML(productId)}">
                ${colors.map(color => `<option value="${escapeHTML(color)}">${escapeHTML(color)}</option>`).join("")}
            </select>
            <label for="catalog-size-${escapeHTML(productId)}">Taille</label>
            <select class="extra-select" id="catalog-size-${escapeHTML(productId)}">
                ${sizes.map(size => `<option value="${escapeHTML(size)}">${escapeHTML(size)}</option>`).join("")}
            </select>
            <label for="catalog-quantity-${escapeHTML(productId)}">Quantité</label>
            <input class="extra-input" type="number" min="1" value="1"
                   id="catalog-quantity-${escapeHTML(productId)}">
            <button type="button" class="add-to-cart-button"
                    onclick="addSharedProductToCart('${escapeHTML(productId)}')">
                AJOUTER AU PANIER
            </button>
        `;
        card.innerHTML = `
            <div class="shop-product-image">
                <img src="${escapeHTML(image)}" alt="${escapeHTML(product.name)}">
            </div>
            <h3>${escapeHTML(product.name)}</h3>
            <p class="product-price">${formatPrice(product.price_fcfa)}</p>
            ${purchaseControls}
        `;
        container.appendChild(card);

        const [colorSelect, sizeSelect] = card.querySelectorAll("select");
        const productImage = card.querySelector(".shop-product-image img");
        const updateProductImage = () => {
            const selectedVariant = variants.find(variant =>
                variant.color === colorSelect.value &&
                variant.size === sizeSelect.value
            ) || variants.find(variant =>
                variant.color === colorSelect.value
            );
            if (!productImage || !selectedVariant) return;

            productImage.src = getSharedProductImage(product, selectedVariant);
            productImage.alt = `${product.name} — ${selectedVariant.color}`;
        };
        colorSelect.addEventListener("change", updateProductImage);
        sizeSelect.addEventListener("change", updateProductImage);
    });

    if (status) {
        status.hidden = sharedProducts.length > 0 && !localCatalogPreview;
        status.textContent = localCatalogPreview
            ? "Catalogue local — panier et commandes enregistrés sur cet appareil."
            : sharedProducts.length > 0
                ? ""
                : "Aucun article n’est actuellement publié.";
    }

    renderCatalogFilters();
    filterProducts();
    renderRecentProducts();
}

function getSharedProductImage(product, variant) {
    const value = variant?.image_url || product.image_url;
    if (typeof value !== "string" || !value.trim() || value.startsWith("//")) {
        return "tee-blanc.jpeg";
    }

    try {
        const image = new URL(value, window.location.href);
        if (image.protocol === "https:" || image.origin === window.location.origin) {
            return image.href;
        }
    } catch (error) {
        console.error("Invalid catalog image URL:", error);
    }

    return "tee-blanc.jpeg";
}

function getLocalTshirtVariantImage(product, color) {
    const image = typeof product.image === "string" ? product.image : "";
    const imageName = image
        .split(/[\\/]/)
        .pop()
        .split(/[?#]/)[0]
        .toLowerCase();
    if (!["tee-noir.jpeg", "tee-blanc.jpeg"].includes(imageName)) {
        return image;
    }

    const normalizedColor = String(color)
        .trim()
        .toLocaleLowerCase("fr")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "");
    if (normalizedColor === "noir") return "tee-noir.jpeg";
    if (normalizedColor === "blanc") return "tee-blanc.jpeg";
    return image;
}

function loadLocalPreviewCatalog() {
    if (!isLocalDemoEnvironment()) return false;

    const storedProducts = getCatalogProducts();
    const products = storedProducts.length > 0
        ? storedProducts.map(product => ({
            id: product.id,
            slug: product.id,
            name: product.name,
            description: "",
            category: product.category || "tshirt",
            price_fcfa: Number(product.price) || 0,
            image_url: product.image,
            product_variants: (product.sizes || []).flatMap(size =>
                (product.colors || []).map(color => ({
                    id: `${product.id}-${size}-${color}`,
                    size,
                    color,
                    image_url: getLocalTshirtVariantImage(product, color)
                }))
            )
        }))
        : [{
            id: "ambition-local-preview",
            slug: "ambition",
            name: "T-shirt AMBITION",
            description: "T-shirt DDRKY — From Darkness To Greatness.",
            category: "tshirt",
            price_fcfa: 5000,
            image_url: "tee-noir.jpeg",
            product_variants: ["L", "XL", "XXL"].flatMap(size =>
                ["noir", "blanc"].map(color => ({
                    id: `ambition-local-preview-${size}-${color}`,
                    size,
                    color,
                    image_url: color === "noir" ? "tee-noir.jpeg" : "tee-blanc.jpeg"
                }))
            )
        }];

    sharedProducts = products;
    localCatalogPreview = true;
    renderCatalogProducts();
    return true;
}

async function loadSharedCatalog() {
    if (loadLocalPreviewCatalog()) return;

    const status = $("#product-catalog-status");
    if (status) {
        status.hidden = false;
        status.textContent = "Chargement des articles...";
    }
    try {
        const result = await apiRequest("/api/catalog");
        sharedProducts = result.products;
        remoteCatalogLoaded = true;
        if (status) status.hidden = true;
        renderCatalogProducts();
    } catch (error) {
        if (status) {
            status.hidden = false;
            status.textContent = "Impossible de charger la boutique : " + error.message;
        }
    }
}

function renderRecentProducts() {
    const container = $("#recent-product-list");

    if (!container) return;

    container.replaceChildren();
    const recentProducts = sharedProducts.slice(0, 3);

    recentProducts.forEach(product => {
        const card = document.createElement("article");
        card.className = "recent-product";
        card.dataset.recentSharedProduct = "true";
        card.innerHTML = `
            <a href="#boutique"
               class="recent-product-image"
               onclick="showMainPage('boutique')">
                <img src="${escapeHTML(getSharedProductImage(
                    product,
                    product.product_variants?.[0]
                ))}"
                     alt="${escapeHTML(product.name)}">
            </a>
            <div class="recent-product-info">
                <h3>${escapeHTML(product.name)}</h3>
                <p class="product-price">${formatPrice(product.price_fcfa)}</p>
                <a href="#boutique"
                   class="product-link"
                   onclick="showMainPage('boutique')">
                    VOIR DANS LA BOUTIQUE
                </a>
            </div>
        `;
        container.appendChild(card);
    });
}

function addSharedProductToCart(productId) {
    const product = sharedProducts.find(item => item.id === productId);
    if (!product) {
        alert("Cet article n’est plus disponible.");
        return;
    }

    const size = document.getElementById("catalog-size-" + productId)?.value || "";
    const color = document.getElementById("catalog-color-" + productId)?.value || "";
    const quantity = Number(
        document.getElementById("catalog-quantity-" + productId)?.value
    );
    const variant = product.product_variants.find(item =>
        item.size === size && item.color === color
    );

    if (!variant) {
        alert("Cette combinaison de taille et couleur n’est pas disponible.");
        return;
    }

    if (!Number.isInteger(quantity) || quantity < 1) {
        alert("Choisissez une quantité entière supérieure ou égale à 1.");
        return;
    }

    const item = {
        productId: product.id,
        variantId: variant.id,
        id: variant.id,
        name: product.name,
        color: variant.color,
        size: variant.size,
        price: Number(product.price_fcfa),
        quantity,
        image: getSharedProductImage(product, variant)
    };
    const existing = cart.find(cartItem => cartItem.variantId === variant.id);

    if (existing) {
        existing.quantity += quantity;
    } else {
        cart.push(item);
    }

    saveCart();
    alert("Article ajouté au panier !");
}

function addCatalogProduct(productId) {
    const product = getCatalogProducts().find(item => item.id === productId);

    if (!product) {
        alert("Ce produit n'est plus disponible.");
        return;
    }

    const size = document.getElementById("catalog-size-" + productId)?.value || "";
    const color = document.getElementById("catalog-color-" + productId)?.value || "";
    const quantity = Number(document.getElementById("catalog-quantity-" + productId)?.value);
    const id = productId + "-" + color + "-" + size;
    const existing = cart.find(item => item.id === id);

    if (!Number.isInteger(quantity) || quantity < 1) {
        alert("Veuillez choisir une quantité valide.");
        return;
    }

    const item = {
        productId,
        id,
        name: product.name,
        color,
        size,
        price: Number(product.price),
        quantity,
        image: product.image
    };

    if (existing) existing.quantity += quantity;
    else cart.push(item);

    saveCart();
    alert("Produit ajouté au panier !");
}

async function saveAdminProduct(event) {
    if (!requireAdminAccess()) return;

    event.preventDefault();

    const form = $("#admin-product-form");

    if (!form || !form.reportValidity()) return;

    const name = $("#admin-product-name")?.value.trim() || "";
    const price = Number($("#admin-product-price")?.value);
    const category = $("#admin-product-category")?.value || "";
    const image = $("#admin-product-image")?.value.trim() || "";
    const sizes = ($("#admin-product-sizes")?.value || "")
        .split(",").map(value => value.trim()).filter(Boolean);
    const colors = ($("#admin-product-colors")?.value || "")
        .split(",").map(value => value.trim()).filter(Boolean);
    if (
        !name || !image || !Number.isInteger(price) || price <= 0 ||
        !sizes.length || !colors.length
    ) {
        alert("Veuillez remplir correctement tous les champs.");
        return;
    }

    const previousProduct = adminProducts.find(item =>
        item.id === editingProductId
    );
    const now = Date.now();
    const product = {
        id: editingProductId || "product-" + Date.now(),
        name,
        price,
        category,
        image,
        sizes,
        colors,
        createdAt: previousProduct?.createdAt || now,
        updatedAt: now
    };

    if (!isLocalDemoEnvironment()) {
        try {
            const body = {
                id: editingProductId || undefined,
                name,
                price,
                category,
                image,
                sizes,
                colors
            };
            await apiRequest("/api/admin/products", {
                method: editingProductId ? "PUT" : "POST",
                body
            });
            await loadRemoteAdminData();
            await loadSharedCatalog();
        } catch (error) {
            alert("Impossible d’enregistrer le produit : " + error.message);
            return;
        }
        form.reset();
        editingProductId = "";
        const submitButton = form.querySelector('button[type="submit"]');
        if (submitButton) submitButton.textContent = "ENREGISTRER LE PRODUIT";
        renderAdminProducts();
        renderCatalogProducts();
        renderAdminMetrics();
        alert("Produit enregistré dans l'administration et la boutique.");
        return;
    }

    if (editingProductId) {
        const index = adminProducts.findIndex(item => item.id === editingProductId);
        if (index < 0) {
            alert("Ce produit n'existe plus.");
            editingProductId = "";
            return;
        }
        adminProducts[index] = product;
    } else {
        adminProducts.push(product);
    }

    saveStorage("ddrky_products", adminProducts);

    form.reset();
    editingProductId = "";
    const submitButton = form.querySelector('button[type="submit"]');
    if (submitButton) submitButton.textContent = "ENREGISTRER LE PRODUIT";
    renderAdminProducts();
    if (localCatalogPreview) loadLocalPreviewCatalog();
    else renderCatalogProducts();
    renderAdminMetrics();

    alert("Produit enregistré dans l'administration et la boutique.");
}

function renderAdminProducts() {
    if (!isAdminAuthenticated()) return;

    const container = $("#admin-product-list");

    if (!container) return;

    if (adminProducts.length === 0) {
        container.innerHTML = "<p>Aucun produit ajouté.</p>";
        return;
    }

    container.innerHTML = adminProducts.map(product => `
        <div class="extra-card">
            <img
                src="${escapeHTML(product.image)}"
                alt="${escapeHTML(product.name)}"
                style="width:100px;height:100px;object-fit:contain;"
            >

            <h3>${escapeHTML(product.name)}</h3>
            <p>${formatPrice(product.price)}</p>
            <p>Catégorie : ${escapeHTML(product.category)}</p>
            <p>Tailles : ${escapeHTML((product.sizes || []).join(", "))}</p>
            <p>Couleurs : ${escapeHTML((product.colors || []).join(", "))}</p>
            <button
                class="extra-button blue"
                onclick="editAdminProduct('${escapeHTML(product.id)}')"
            >
                MODIFIER
            </button>

            <button
                class="extra-button"
                onclick="deleteAdminProduct('${escapeHTML(product.id)}')"
            >
                SUPPRIMER
            </button>
        </div>
    `).join("");
}

function editAdminProduct(id) {
    if (!requireAdminAccess()) return;

    const product = adminProducts.find(item => item.id === id);

    if (!product) {
        alert("Ce produit n'existe plus.");
        return;
    }

    $("#admin-product-name").value = product.name;
    $("#admin-product-price").value = product.price;
    $("#admin-product-category").value = product.category;
    $("#admin-product-image").value = product.image;
    $("#admin-product-sizes").value = (product.sizes || []).join(", ");
    $("#admin-product-colors").value = (product.colors || []).join(", ");
    editingProductId = id;
    const submitButton = $("#admin-product-form button[type='submit']");
    if (submitButton) submitButton.textContent = "MODIFIER LE PRODUIT";
    $("#admin-product-form").scrollIntoView({ behavior: "smooth", block: "center" });
}

async function deleteAdminProduct(id) {
    if (!requireAdminAccess()) return;

    if (!confirm("Supprimer ce produit ?")) return;

    if (!isLocalDemoEnvironment()) {
        try {
            await apiRequest(`/api/admin/products?id=${encodeURIComponent(id)}`, {
                method: "DELETE"
            });
            await loadRemoteAdminData();
            const wasInCart = cart.some(item => item.productId === id);
            cart = cart.filter(item => item.productId !== id);
            if (wasInCart) saveCart();
            renderAdminProducts();
            await loadSharedCatalog();
            renderAdminMetrics();
        } catch (error) {
            alert("Impossible de supprimer le produit : " + error.message);
        }
        return;
    }

    const wasInCart = cart.some(item => item.productId === id);
    cart = cart.filter(item => item.productId !== id);
    if (wasInCart) saveCart();

    adminProducts = adminProducts.filter(
        product => product.id !== id
    );

    saveStorage("ddrky_products", adminProducts);
    renderAdminProducts();
    if (localCatalogPreview) loadLocalPreviewCatalog();
    else renderCatalogProducts();
    renderAdminMetrics();
}

/* =========================================
   11. ADMINISTRATION : PANNEAUX
========================================= */

function filterAdminDashboard(value) {
    const query = String(value || "").trim().toLowerCase();
    if (!query) {
        showAdminPanel("admin-overview", null);
        return;
    }

    showAdminPanel("admin-orders", null);
    const searchInput = $("#admin-order-search");
    if (searchInput) {
        searchInput.value = value;
        filterAdminOrders(value);
    }
}

function filterAdminOrders(value) {
    renderAdminOrders(value);
}

function showAdminPanel(panelId, button) {
    if (!requireAdminAccess()) return;

    const panels = [
        "admin-overview",
        "admin-products",
        "admin-orders",
        "admin-clients",
        "admin-patterns"
    ];

    if (!panels.includes(panelId)) return;

    $("#admin-content")?.classList.toggle(
        "detail-panel",
        panelId !== "admin-overview"
    );

    panels.forEach(id => {
        const panel = document.getElementById(id);

        if (panel) {
            panel.hidden = id !== panelId;
        }
    });

    $$(".admin-sidebar-button").forEach(btn => {
        btn.classList.remove("active");
    });

    if (button) {
        button.classList.add("active");
    } else {
        const panelButtonIndex = {
            "admin-overview": 0,
            "admin-orders": 1,
            "admin-products": 2,
            "admin-clients": 3,
            "admin-patterns": 4
        }[panelId];
        $$(".admin-sidebar-button")[panelButtonIndex]?.classList.add("active");
    }

    if (panelId === "admin-orders") renderAdminOrders();
    if (panelId === "admin-clients") renderAdminClients();
    if (panelId === "admin-patterns") renderAdminPatterns();
}

/* =========================================
   12. ADMINISTRATION : COMMANDES
========================================= */

function renderAdminOrders(value = "") {
    if (!isAdminAuthenticated()) return;
    renderAdminMetrics();

    const container = $("#admin-order-list");

    if (!container) return;

    const orders = getStorage("ddrky_orders", []);
    const query = String(value || $("#admin-order-search")?.value || "")
        .trim()
        .toLowerCase();

    if (orders.length === 0) {
        container.innerHTML = "<p>Aucune commande enregistrée.</p>";
        return;
    }

    const filteredOrders = query
        ? orders.filter(order => [
            order.id,
            order.name,
            order.phone,
            order.address,
            order.payment
        ].some(field => String(field || "").toLowerCase().includes(query)))
        : orders;

    if (filteredOrders.length === 0) {
        container.innerHTML = "<p>Aucune commande ne correspond à cette recherche.</p>";
        return;
    }

    container.innerHTML = filteredOrders.map(order => `
        <div class="extra-card">
            <h3>${escapeHTML(order.id)}</h3>
            <p>Client : ${escapeHTML(order.name)}</p>
            <p>Téléphone : ${escapeHTML(order.phone)}</p>
            <p>Adresse : ${escapeHTML(order.address)}</p>
            ${Number.isFinite(Number(order.latitude)) &&
                Number.isFinite(Number(order.longitude)) &&
                order.latitude !== "" &&
                order.longitude !== ""
                ? `<p><a href="https://www.google.com/maps?q=${encodeURIComponent(
                    `${order.latitude},${order.longitude}`
                )}" rel="noopener noreferrer" target="_blank">
                    OUVRIR LA POSITION GPS
                </a></p>`
                : ""}
            <p>Paiement : ${escapeHTML(order.payment)}</p>
            <p>Articles : ${formatPrice(order.subtotal)} · Réduction : ${formatPrice(order.discount)}</p>
            ${Number.isFinite(order.delivery_estimate_distance_km) &&
                Number.isInteger(order.delivery_estimate_fee_fcfa)
                ? `<p>Estimation : ${formatDeliveryDistance(
                    order.delivery_estimate_distance_km
                )} km · ${formatPrice(order.delivery_estimate_fee_fcfa)}</p>`
                : ""}
            <p>Livraison : ${Number.isInteger(order.delivery_fee_fcfa)
                ? formatPrice(order.delivery_fee_fcfa)
                : "à confirmer"}</p>
            <p>Total à payer : ${Number.isInteger(order.delivery_fee_fcfa)
                ? formatPrice(order.total + order.delivery_fee_fcfa)
                : "en attente de confirmation des frais"}</p>
            <p>Statut du paiement : ${isPaidOrder(order)
                ? "Payé · vérifié"
                : order.paymentStatus === "rejected"
                    ? "Preuve refusée"
                    : order.paymentProofId
                        ? "Preuve reçue · à vérifier"
                        : Number.isInteger(order.delivery_fee_fcfa)
                            ? "À suivre sur WhatsApp"
                            : "Frais à confirmer"}</p>
            <p>Livraison : ${escapeHTML(order.status)}</p>
            <p>Date : ${escapeHTML(order.date)}</p>
            ${!isPaidOrder(order) &&
                order.status !== "Annulée" &&
                !Number.isInteger(order.delivery_fee_fcfa)
                ? `<form class="extra-card" onsubmit="setOrderDeliveryFee(event, '${escapeHTML(order.id)}')">
                    <label for="delivery-fee-${escapeHTML(order.id)}">Frais de livraison (FCFA)</label>
                    <input class="extra-input" type="number" min="0" step="1"
                           id="delivery-fee-${escapeHTML(order.id)}"
                           name="delivery_fee" required>
                    <button class="extra-button blue" type="submit">
                        CONFIRMER LES FRAIS
                    </button>
                </form>`
                : ""}
            ${Number.isInteger(order.delivery_fee_fcfa) &&
                !isPaidOrder(order) &&
                order.status !== "Annulée"
                ? (getAdminWhatsAppOrderUrl(order)
                    ? `<a class="extra-button blue"
                            href="${escapeHTML(getAdminWhatsAppOrderUrl(order))}"
                            rel="noopener noreferrer"
                            target="_blank">
                        ENVOYER LES FRAIS AU CLIENT SUR WHATSAPP
                    </a>`
                    : "<p>Numéro client non valide pour WhatsApp.</p>")
                : ""}
            ${order.paymentProofId
                ? `<button class="extra-button light" type="button"
                        onclick="openPaymentProof('${escapeHTML(order.paymentProofId)}')">
                    CONSULTER LA PREUVE
                </button>`
                : "<p>Capture et vérification du paiement à effectuer sur WhatsApp.</p>"}

            <h4>Articles commandés</h4>

            ${(order.products || []).map(product => `
                <p>
                    ${escapeHTML(product.name)}
                    — ${escapeHTML(product.size)}
                    — Quantité : ${Number(product.quantity)}
                </p>
            `).join("")}

            ${!isPaidOrder(order) &&
                order.status !== "Annulée" &&
                Number.isInteger(order.delivery_fee_fcfa) &&
                order.paymentStatus === "pending"
                ? `<button class="extra-button blue" type="button"
                        onclick="confirmOrder('${escapeHTML(order.id)}')">
                    CONFIRMER LE PAIEMENT REÇU SUR WHATSAPP
                </button>`
                : ""}
            ${!isPaidOrder(order) &&
                order.status !== "Annulée" &&
                order.paymentProofId
                ? `<button class="extra-button" type="button"
                        onclick="rejectOrderPayment('${escapeHTML(order.id)}')">
                    REFUSER LA PREUVE
                </button>`
                : ""}
            ${isPaidOrder(order)
                ? `<label for="order-status-${escapeHTML(order.id)}">Suivi de la livraison</label>
                   <select class="extra-select" id="order-status-${escapeHTML(order.id)}"
                           onchange="updateOrderStatus('${escapeHTML(order.id)}', this.value)">
                       ${[
                           "Commande confirmée",
                           "En préparation",
                           "Expédiée",
                           "Livrée"
                       ].map(status => `<option value="${escapeHTML(status)}"
                           ${order.status === status ? "selected" : ""}>${escapeHTML(status)}</option>`).join("")}
                   </select>`
                : ""}
            ${!isPaidOrder(order) && order.status !== "Annulée"
                ? `<button class="extra-button light" type="button"
                        onclick="updateOrderStatus('${escapeHTML(order.id)}', 'Annulée')">
                    ANNULER LA COMMANDE
                </button>`
                : ""}

            <button class="extra-button" type="button"
                    onclick="deleteOrder('${escapeHTML(order.id)}')">
                SUPPRIMER
            </button>
        </div>
    `).join("");
}

async function setOrderDeliveryFee(event, orderId) {
    if (!requireAdminAccess()) return;
    event.preventDefault();

    const form = event.currentTarget;
    const fee = Number(new FormData(form).get("delivery_fee"));
    if (!Number.isInteger(fee) || fee < 0) {
        alert("Les frais de livraison doivent être un nombre entier positif ou nul.");
        return;
    }

    const orders = getStorage("ddrky_orders", []);
    const order = orders.find(item => item.id === orderId);
    if (!order || isPaidOrder(order) || order.paymentProofId || order.status === "Annulée") {
        alert("Les frais ne peuvent plus être modifiés pour cette commande.");
        return;
    }

    if (!isLocalDemoEnvironment()) {
        try {
            await apiRequest("/api/admin/orders", {
                method: "PATCH",
                body: { id: orderId, action: "set_delivery_fee", deliveryFee: fee }
            });
            await loadRemoteAdminData();
            renderAdminOrders();
            alert("Frais confirmés. Envoyez le total au client par WhatsApp.");
        } catch (error) {
            alert("Impossible de confirmer les frais : " + error.message);
        }
        return;
    }

    order.delivery_fee_fcfa = fee;
    order.status = "En attente de paiement";
    saveStorage("ddrky_orders", orders);
    renderAdminOrders();
    alert("Frais confirmés. Envoyez le total au client par WhatsApp.");
}

async function confirmOrder(id) {
    if (!requireAdminAccess()) return;

    if (!isLocalDemoEnvironment()) {
        try {
            await apiRequest("/api/admin/orders", {
                method: "PATCH",
                body: { id, action: "confirm_payment" }
            });
            await loadRemoteAdminData();
            renderAdminOrders();
            renderAdminPatterns();
            renderClientDashboard();
            renderPatternDashboard();
            alert("Paiement confirmé. La livraison est en cours.");
        } catch (error) {
            alert("Impossible de confirmer le paiement : " + error.message);
        }
        return;
    }

    const orders = getStorage("ddrky_orders", []);
    const order = orders.find(item => item.id === id);
    if (
        !order ||
        isPaidOrder(order) ||
        order.status === "Annulée" ||
        !Number.isInteger(order.delivery_fee_fcfa)
    ) {
        alert("Cette commande n'est pas prête pour la confirmation du paiement.");
        return;
    }

    if (order.paymentProofId) {
        try {
            const proof = await getPaymentProof(order.paymentProofId);
            if (!proof) {
                alert("La preuve est introuvable sur cet appareil. Le paiement ne peut pas être confirmé.");
                return;
            }
        } catch (error) {
            alert("Impossible de vérifier la preuve : " + error.message);
            return;
        }
    }

    order.paymentStatus = "confirmed";
    order.paymentConfirmedAt = new Date().toISOString();
    order.status = "En préparation";
    saveStorage("ddrky_orders", orders);
    renderAdminOrders();
    renderAdminPatterns();
    renderClientDashboard();
    renderPatternDashboard();
    alert("Paiement confirmé. La livraison est en cours.");
}

async function rejectOrderPayment(id) {
    if (!requireAdminAccess()) return;

    if (!isLocalDemoEnvironment()) {
        try {
            await apiRequest("/api/admin/orders", {
                method: "PATCH",
                body: { id, action: "reject_payment" }
            });
            await loadRemoteAdminData();
            renderAdminOrders();
            renderClientDashboard();
            alert("Preuve refusée. Le client peut en envoyer une nouvelle.");
        } catch (error) {
            alert("Impossible de refuser le paiement : " + error.message);
        }
        return;
    }

    const orders = getStorage("ddrky_orders", []);
    const order = orders.find(item => item.id === id);
    if (
        !order ||
        isPaidOrder(order) ||
        order.status === "Annulée" ||
        !order.paymentProofId
    ) {
        alert("Cette preuve ne peut pas être refusée.");
        return;
    }

    order.paymentStatus = "rejected";
    order.status = "Paiement à corriger";
    saveStorage("ddrky_orders", orders);
    renderAdminOrders();
    renderClientDashboard();
    alert("Preuve refusée. Le client peut en envoyer une nouvelle.");
}

async function updateOrderStatus(id, status) {
    if (!requireAdminAccess()) return;

    const validStatuses = [
        "En préparation",
        "Expédiée",
        "Livrée",
        "Annulée"
    ];
    if (!validStatuses.includes(status)) {
        alert("Statut de commande invalide.");
        return;
    }

    if (!isLocalDemoEnvironment()) {
        try {
            await apiRequest("/api/admin/orders", {
                method: "PATCH",
                body: { id, action: "set_status", status }
            });
            await loadRemoteAdminData();
            renderAdminOrders();
            renderAdminPatterns();
            renderClientDashboard();
            renderPatternDashboard();
        } catch (error) {
            alert("Impossible de modifier le statut : " + error.message);
        }
        return;
    }

    const orders = getStorage("ddrky_orders", []);
    const order = orders.find(item => item.id === id);
    if (!order) {
        alert("Cette commande n'existe plus.");
        return;
    }

    if (status === "Annulée" && isPaidOrder(order)) {
        alert("Une commande payée ne peut pas être annulée depuis la démo.");
        renderAdminOrders();
        return;
    }
    if (status !== "Annulée" && !isPaidOrder(order)) {
        alert("Confirmez d'abord le paiement et sa preuve.");
        renderAdminOrders();
        return;
    }

    order.status = status;
    saveStorage("ddrky_orders", orders);
    renderAdminOrders();
    renderAdminPatterns();
    renderClientDashboard();
    renderPatternDashboard();
}

async function deleteOrder(id) {
    if (!requireAdminAccess()) return;

    if (!confirm("Supprimer cette commande ?")) return;

    if (!isLocalDemoEnvironment()) {
        try {
            await apiRequest(`/api/admin/orders?id=${encodeURIComponent(id)}`, {
                method: "DELETE"
            });
            await loadRemoteAdminData();
            renderAdminOrders();
            renderAdminPatterns();
        } catch (error) {
            alert("Impossible de supprimer la commande : " + error.message);
        }
        return;
    }

    const orders = getStorage("ddrky_orders", []);
    const remainingOrders = orders.filter(item => item.id !== id);
    const order = orders.find(item => item.id === id);

    if (order?.paymentProofId) {
        try {
            await deletePaymentProof(order.paymentProofId);
        } catch (error) {
            alert("La commande n'a pas été supprimée car sa capture n'a pas pu être retirée : " + error.message);
            return;
        }
    }

    saveStorage("ddrky_orders", remainingOrders);
    renderAdminOrders();
    renderAdminPatterns();
    renderClientDashboard();
    renderPatternDashboard();
}

/* =========================================
   13. ADMINISTRATION : CLIENTS
========================================= */

function renderAdminClients() {
    if (!isAdminAuthenticated()) return;

    const container = $("#admin-client-list");

    if (!container) return;

    const orders = getStorage("ddrky_orders", []);
    const accounts = getStorage("ddrky_accounts", []);
    const clients = new Map();

    accounts.filter(account => account.type === "client").forEach(account => {
        clients.set(account.phone, {
            name: account.name,
            phone: account.phone,
            email: account.email,
            orders: []
        });
    });

    orders.forEach(order => {
        const client = clients.get(order.phone) || {
            name: order.name,
            phone: order.phone,
            email: "",
            orders: []
        };
        client.orders.push(order);
        clients.set(order.phone, client);
    });

    if (clients.size === 0) {
        container.innerHTML = "<p>Aucun client enregistré.</p>";
        return;
    }

    container.innerHTML = [...clients.values()].map(client => `
        <div class="extra-card">
            <strong>${escapeHTML(client.name)}</strong>
            <p>${escapeHTML(client.phone)}</p>
            <p>${escapeHTML(client.email)}</p>
            <p>Commandes : ${client.orders.length}</p>
            ${client.orders.length ? `
                <details>
                    <summary>Historique des commandes</summary>
                    ${client.orders.map(order => `
                        <p>${escapeHTML(order.id)} — ${escapeHTML(order.status)}
                            — ${formatPrice(order.total)}</p>
                    `).join("")}
                </details>
            ` : ""}
        </div>
    `).join("");
}

function renderAdminPatterns() {
    if (!isAdminAuthenticated()) return;

    const requestContainer = $("#admin-pattern-request-list");
    const patternContainer = $("#admin-pattern-list");
    const rankingContainer = $("#admin-pattern-monthly-ranking");
    const withdrawalContainer = $("#admin-pattern-withdrawal-list");
    if (
        !requestContainer ||
        !patternContainer ||
        !rankingContainer ||
        !withdrawalContainer
    ) return;

    const accounts = getStorage("ddrky_accounts", []);
    const codes = getStorage("ddrky_codes", []);
    const orders = getStorage("ddrky_orders", []);
    const requests = accounts.filter(account =>
        account.type === "pattern" && account.patternStatus === "pending"
    );
    const patterns = accounts.filter(account =>
        account.type === "pattern" &&
        (account.patternStatus === "approved" ||
            (!account.patternStatus && Boolean(account.code)))
    );
    const pendingWithdrawals = getStorage("ddrky_pattern_withdrawals", [])
        .filter(withdrawal => withdrawal.status === "pending").length;
    $("#admin-pattern-pending-count").textContent = String(requests.length);
    $("#admin-pattern-active-count").textContent = String(patterns.length);
    $("#admin-pattern-withdrawal-count").textContent =
        String(pendingWithdrawals);

    requestContainer.innerHTML = requests.length
        ? requests.map(account => `
            <article class="extra-card">
                <strong>${escapeHTML(account.name)}</strong>
                <p>${escapeHTML(account.phone)} · ${escapeHTML(account.email)}</p>
                <p>Code généré à l'inscription : ${escapeHTML(account.requestedPatternCode)}</p>
                <p>Réduction proposée : ${formatPrice(account.requestedPatternDiscount)} par article</p>
                <button class="extra-button blue" type="button"
                        onclick="reviewPatternRequest('${escapeHTML(account.id)}', 'approved')">
                    ACCEPTER LA DEMANDE
                </button>
                <button class="extra-button" type="button"
                        onclick="reviewPatternRequest('${escapeHTML(account.id)}', 'rejected')">
                    REFUSER
                </button>
            </article>
        `).join("")
        : "<p>Aucune demande Pattern en attente.</p>";

    patternContainer.innerHTML = patterns.length
        ? patterns.map(account => {
            const promo = codes.find(code =>
                code.patternAccountId === account.id
            );
            const code = promo?.code || account.code || "";
            const paidOrders = promo
                ? orders.filter(order =>
                    order.promoCode === code && isPaidOrder(order)
                )
                : [];
            const itemsSold = paidOrders.reduce(
                (total, order) => total + (order.products || []).reduce(
                    (orderTotal, item) =>
                        orderTotal + Math.max(0, Number(item.quantity) || 0),
                    0
                ),
                0
            );
            const commissions = paidOrders.reduce(
                (total, order) =>
                    total + Math.max(0, Number(order.patternCommission) || 0),
                0
            );
            return `
                <article class="extra-card">
                    <strong>${escapeHTML(account.name)}</strong>
                    <p>${escapeHTML(account.phone)} · ${escapeHTML(account.email)}</p>
                    <p>Code : ${escapeHTML(code || "Aucun")}</p>
                    <p>Réduction : ${promo
                        ? formatPrice(promo.discount) + " par article"
                        : "Aucun code actif"}</p>
                    <p>Commandes payées : ${paidOrders.length} · Articles vendus : ${itemsSold}</p>
                    <p>Commissions générées : ${formatPrice(commissions)}</p>
                </article>
            `;
        }).join("")
        : "<p>Aucun compte Pattern accepté.</p>";

    renderAdminPatternMonthlyRanking(rankingContainer);
    renderAdminPatternWithdrawals(withdrawalContainer);
}

async function reviewPatternRequest(accountId, decision) {
    if (!requireAdminAccess()) return;
    if (!["approved", "rejected"].includes(decision)) {
        alert("Décision de demande invalide.");
        return;
    }

    if (!isLocalDemoEnvironment()) {
        try {
            await apiRequest("/api/admin/accounts", {
                method: "PATCH",
                body: { id: accountId, decision }
            });
            await loadRemoteAdminData();
            renderAdminPatterns();
            renderPatternDashboard();
            alert(decision === "approved"
                ? "Compte Pattern accepté et code activé."
                : "Demande Pattern refusée.");
        } catch (error) {
            alert("Impossible de traiter la demande Pattern : " + error.message);
        }
        return;
    }

    const accounts = getStorage("ddrky_accounts", []);
    const account = accounts.find(item =>
        item.id === accountId &&
        item.type === "pattern" &&
        item.patternStatus === "pending"
    );
    if (!account) {
        alert("Cette demande Pattern n'est plus en attente.");
        renderAdminPatterns();
        return;
    }

    if (decision === "approved") {
        const code = String(account.requestedPatternCode || "").trim().toUpperCase();
        const discount = Number(account.requestedPatternDiscount);
        const codes = getStorage("ddrky_codes", []);
        const duplicateCode = codes.some(item => item.code === code) ||
            accounts.some(item =>
                item.id !== account.id &&
                item.type === "pattern" &&
                item.patternStatus !== "rejected" &&
                String(item.requestedPatternCode || item.code || "")
                    .trim().toUpperCase() === code
            );
        if (
            !/^[A-Z0-9_-]{3,40}$/.test(code) ||
            !Number.isInteger(discount) ||
            discount < 0 ||
            discount > patternDiscountPool ||
            duplicateCode
        ) {
            alert("Le code ou la réduction est invalide, ou le code est déjà utilisé.");
            return;
        }

        account.code = code;
        account.discount = discount;
        account.patternStatus = "approved";
        codes.push({
            code,
            discount,
            active: true,
            patternAccountId: account.id
        });
        saveStorage("ddrky_codes", codes);
    } else {
        account.patternStatus = "rejected";
    }

    saveStorage("ddrky_accounts", accounts);
    renderAdminPatterns();
    renderPatternDashboard();
    alert(decision === "approved"
        ? "Compte Pattern accepté et code activé."
        : "Demande Pattern refusée.");
}

function generateUniquePatternCode(codes, accounts = []) {
    for (let attempt = 0; attempt < 10; attempt += 1) {
        const bytes = new Uint8Array(16);
        window.crypto.getRandomValues(bytes);
        const suffix = Array.from(bytes, byte =>
            byte.toString(16).padStart(2, "0")
        ).join("").toUpperCase();
        const code = "DDRKY-" + suffix;
        const usedByCode = codes.some(item =>
            String(item.code).toUpperCase() === code
        );
        const usedByPatternRequest = accounts.some(item =>
            item.type === "pattern" &&
            String(item.requestedPatternCode || item.code || "")
                .toUpperCase() === code
        );
        if (!usedByCode && !usedByPatternRequest) return code;
    }

    throw new Error("Plusieurs tentatives de génération ont échoué.");
}

/* =========================================
   15. INSCRIPTIONS
========================================= */

function getAccountSessionKey(type) {
    return type === "client"
        ? "ddrky_client_session"
        : "ddrky_pattern_session";
}

function getSessionAccount(type) {
    if (!isLocalDemoEnvironment()) {
        return remoteAccountSessions[type] || null;
    }

    const accountId = localStorage.getItem(getAccountSessionKey(type));

    if (!accountId) return null;

    return getStorage("ddrky_accounts", []).find(account =>
        account.id === accountId && account.type === type
    ) || null;
}

async function loadRemoteAccountData() {
    const data = await apiRequest("/api/account-data");
    const account = data.account;
    remoteAccountSessions.client = account?.type === "client" ? account : null;
    remoteAccountSessions.pattern = account?.type === "pattern" ? account : null;
    saveStorage("ddrky_accounts", [account]);
    saveStorage("ddrky_orders", data.orders || []);
    saveStorage("ddrky_codes", data.codes || []);
    saveStorage("ddrky_pattern_withdrawals", data.withdrawals || []);
    saveStorage("ddrky_commission_pool", data.commissionPool);
    return data;
}

async function restoreAccountSession() {
    if (isLocalDemoEnvironment()) return;
    try {
        const session = await apiRequest("/api/accounts?action=session");
        if (!session.authenticated) return;
        const data = await loadRemoteAccountData();
        if (data.account.type === "client") renderClientDashboard();
        if (data.account.type === "pattern") renderPatternDashboard();
    } catch (error) {
        console.error("Impossible de restaurer la session du compte:", error);
    }
}

async function handleAuthCallback() {
    if (isLocalDemoEnvironment()) return;
    const params = new URLSearchParams(window.location.hash.slice(1));
    const accessToken = params.get("access_token");
    const refreshToken = params.get("refresh_token");
    const authType = params.get("type");
    if (!accessToken || !refreshToken || !["signup", "recovery"].includes(authType)) {
        return;
    }
    try {
        const result = await apiRequest("/api/accounts?action=callback", {
            method: "POST",
            body: { accessToken, refreshToken }
        });
        if (!result.account) throw new Error("Profil de compte introuvable.");
        await loadRemoteAccountData();
        if (authType === "recovery") {
            const panel = $("#password-reset-panel");
            if (panel) panel.hidden = false;
            showPage("espace-client");
            $("#client-account-status").textContent =
                "Définissez votre nouveau mot de passe.";
        } else {
            alert("Adresse e-mail confirmée. Votre compte DDRKY est activé.");
            showPage(result.account.type === "pattern"
                ? "espace-mannequin"
                : "espace-client");
        }
    } catch (error) {
        alert("Impossible de valider le lien : " + error.message);
    } finally {
        history.replaceState(null, "", window.location.pathname + window.location.search);
    }
}

async function loginAccount(event, type) {
    event.preventDefault();

    const form = event.target;
    if (!form.reportValidity()) return;

    const formData = new FormData(form);
    if (!isLocalDemoEnvironment()) {
        const status = type === "client"
            ? $("#client-account-status")
            : $("#pattern-account-status");
        try {
            const result = await apiRequest("/api/accounts?action=login", {
                method: "POST",
                body: {
                    email: String(formData.get("email") || "").trim().toLowerCase(),
                    password: String(formData.get("password") || ""),
                    type
                }
            });
            await loadRemoteAccountData();
            if (type === "client") renderClientDashboard();
            else renderPatternDashboard();
            if (status) status.textContent = "Connecté(e) : " + result.account.name;
        } catch (error) {
            if (status) status.textContent = "Connexion impossible : " + error.message;
        }
        return;
    }

    const phone = String(formData.get("phone") || "").trim();
    const email = String(formData.get("email") || "").trim().toLowerCase();
    const account = getStorage("ddrky_accounts", []).find(item =>
        item.type === type &&
        (!phone || String(item.phone).trim() === phone) &&
        String(item.email).trim().toLowerCase() === email
    );

    if (!account) {
        const status = type === "client"
            ? $("#client-account-status")
            : $("#pattern-account-status");
        if (status) {
            status.textContent =
                "Aucun compte ne correspond à ces coordonnées. Vérifiez-les ou créez un compte.";
        }
        return;
    }

    if (type === "pattern" && account.patternStatus === "rejected") {
        const status = $("#pattern-account-status");
        if (status) {
            status.textContent =
                "Votre demande Pattern a été refusée. Contactez DDRKY pour plus d'informations.";
        }
    }

    localStorage.setItem(getAccountSessionKey(type), account.id);
    if (type === "client") renderClientDashboard();
    else renderPatternDashboard();
}

async function logoutAccount(type) {
    if (!isLocalDemoEnvironment()) {
        try {
            const result = await apiRequest("/api/accounts?action=logout", {
                method: "POST"
            });
            if (result.warning) alert(result.warning);
        } catch (error) {
            alert("Déconnexion impossible : " + error.message);
            return;
        }
        remoteAccountSessions.client = null;
        remoteAccountSessions.pattern = null;
        [
            "ddrky_accounts",
            "ddrky_orders",
            "ddrky_codes",
            "ddrky_pattern_withdrawals"
        ].forEach(key => localStorage.removeItem(key));
    }
    localStorage.removeItem(getAccountSessionKey(type));
    if (type === "client") renderClientDashboard();
    else renderPatternDashboard();
}

async function requestPasswordReset(type) {
    const email = $(`#${type}-login-email`)?.value.trim().toLowerCase() || "";
    const status = type === "client"
        ? $("#client-account-status")
        : $("#pattern-account-status");
    if (!email) {
        if (status) status.textContent = "Saisissez d’abord votre adresse e-mail.";
        return;
    }
    try {
        const result = await apiRequest("/api/accounts?action=reset", {
            method: "POST",
            body: { email }
        });
        if (status) status.textContent = result.message;
    } catch (error) {
        if (status) status.textContent = "Envoi impossible : " + error.message;
    }
}

async function updateAccountPassword(event) {
    event.preventDefault();
    const form = event.currentTarget;
    if (!form.reportValidity()) return;
    const password = $("#password-reset-new")?.value || "";
    try {
        await apiRequest("/api/accounts?action=update-password", {
            method: "POST",
            body: { password }
        });
        form.reset();
        $("#password-reset-panel").hidden = true;
        alert("Votre mot de passe a été modifié.");
    } catch (error) {
        alert("Modification impossible : " + error.message);
    }
}

function getPaymentAccountNumber(method) {
    if (method === "Orange Money") return "54074365";
    if (method === "Moov Money") return "02984160";
    return "—";
}

function getWhatsAppOrderUrl(order) {
    const items = (order.products || []).map(item =>
        `${item.name} (${item.size || "taille unique"}) x${Number(item.quantity) || 0}`
    ).join(", ");
    const message = [
        "Bonjour DDRKY, je viens de passer une commande.",
        `Commande : ${order.id}`,
        `Nom : ${order.name}`,
        `Téléphone : ${order.phone}`,
        `Adresse : ${order.address}`,
        `Montant des articles : ${formatPrice(order.total)}`,
        `Paiement : ${order.payment}`,
        `Articles : ${items}`,
        ...(Number.isFinite(order.delivery_latitude) &&
            Number.isFinite(order.delivery_longitude)
            ? [
                `Position GPS : ${order.delivery_latitude}, ${order.delivery_longitude}`,
                `Carte : https://maps.google.com/?q=${order.delivery_latitude},${order.delivery_longitude}`
            ]
            : []),
        ...(Number.isFinite(order.delivery_estimate_distance_km) &&
            Number.isInteger(order.delivery_estimate_fee_fcfa)
            ? [`Estimation de livraison : ${formatDeliveryDistance(
                order.delivery_estimate_distance_km
            )} km · ${formatPrice(order.delivery_estimate_fee_fcfa)}.`]
            : []),
        "Merci de me confirmer les frais de livraison et les instructions de paiement ici sur WhatsApp. Je n'effectuerai le paiement qu'après votre confirmation."
    ].join("\n");
    return `https://wa.me/22672490275?text=${encodeURIComponent(message)}`;
}

function getAdminWhatsAppOrderUrl(order) {
    const rawPhone = String(order.phone || "").replace(/\D/g, "");
    const phone = rawPhone.startsWith("226")
        ? rawPhone
        : rawPhone.length === 8
            ? "226" + rawPhone
            : rawPhone.length === 9 && rawPhone.startsWith("0")
                ? "226" + rawPhone.slice(1)
                : rawPhone;
    if (!/^\d{8,15}$/.test(phone)) return null;

    const total = order.total + order.delivery_fee_fcfa;
    const message = [
        `Bonjour ${order.name},`,
        `Les frais de livraison de votre commande ${order.id} sont de ${formatPrice(order.delivery_fee_fcfa)}.`,
        `Total à payer : ${formatPrice(total)}.`,
        `Paiement par ${order.payment} au ${getPaymentAccountNumber(order.payment)}.`,
        "Après le paiement, répondez à ce message avec la capture. N'envoyez pas d'argent avant de vérifier ces informations."
    ].join("\n");
    return `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
}

function renderClientDashboard() {
    const account = getSessionAccount("client");
    const status = $("#client-account-status");
    const loginForm = $("#client-login-form");
    const logoutButton = $("#client-logout-button");

    if (!account) {
        if (status) {
            status.textContent = "Le compte client est facultatif pour commander.";
        }
        if (loginForm) {
            loginForm.hidden = false;
            loginForm.querySelectorAll(
                "label, input, button[type='submit'], button[onclick^='requestPasswordReset']"
            )
                .forEach(element => { element.hidden = false; });
        }
        if (logoutButton) logoutButton.hidden = true;
        return;
    }

    if (status) status.textContent = "Connecté(e) : " + account.name;
    if (loginForm) {
        loginForm.hidden = false;
        loginForm.querySelectorAll(
            "label, input, button[type='submit'], button[onclick^='requestPasswordReset']"
        )
            .forEach(element => { element.hidden = true; });
    }
    if (logoutButton) logoutButton.hidden = false;
}

function renderPatternDashboard() {
    const codeContainer = $("#model-code");
    if (!codeContainer) return;

    const account = getSessionAccount("pattern");
    const form = $("#pattern-login-form");
    const status = $("#pattern-account-status");
    const logoutButton = $("#pattern-logout-button");
    const discountControls = $("#pattern-discount-controls");
    const copyCodeButton = $("#pattern-copy-code-button");
    const copyCodeStatus = $("#pattern-copy-code-status");
    const monthlyRanking = $("#pattern-monthly-ranking");
    const withdrawalCard = $("#pattern-withdrawal-card");

    if (!account) {
        codeContainer.textContent = "Connectez-vous pour afficher votre code DDRKY.";
        if (copyCodeButton) copyCodeButton.hidden = true;
        if (copyCodeStatus) {
            copyCodeStatus.hidden = true;
            copyCodeStatus.textContent = "";
        }
        if (monthlyRanking) monthlyRanking.hidden = true;
        if (withdrawalCard) withdrawalCard.hidden = true;
        if (discountControls) discountControls.hidden = true;
        if (form) {
            form.hidden = false;
            form.querySelectorAll(
                "label, input, button[type='submit'], button[onclick^='requestPasswordReset']"
            )
                .forEach(element => { element.hidden = false; });
        }
        if (logoutButton) logoutButton.hidden = true;
        if (status) {
            status.textContent =
                "Connectez-vous avec les coordonnées utilisées à l'inscription.";
        }
        $("#model-sales").textContent = "0";
        $("#model-commissions").textContent = "À définir";
        $("#model-discounts").textContent = "Aucune réduction disponible.";
        return;
    }

    if (form) {
        form.hidden = false;
        form.querySelectorAll(
            "label, input, button[type='submit'], button[onclick^='requestPasswordReset']"
        )
            .forEach(element => { element.hidden = true; });
    }
    if (logoutButton) logoutButton.hidden = false;
    if (status) status.textContent = "Connecté(e) : " + account.name;
    const accountCode = account.code || account.requestedPatternCode || "";
    codeContainer.textContent = accountCode || "Aucun code DDRKY renseigné.";
    const canCopyCode = Boolean(accountCode) &&
        account.patternStatus !== "pending" &&
        account.patternStatus !== "rejected";
    if (copyCodeButton) copyCodeButton.hidden = !canCopyCode;
    if (copyCodeStatus) {
        copyCodeStatus.hidden = true;
        copyCodeStatus.textContent = "";
    }

    if (account.patternStatus === "pending") {
        if (status) {
            status.textContent =
                "Votre demande est en attente de validation par DDRKY.";
        }
        if (discountControls) discountControls.hidden = true;
        if (monthlyRanking) monthlyRanking.hidden = true;
        if (withdrawalCard) withdrawalCard.hidden = true;
        $("#model-sales").textContent = "0";
        $("#model-commissions").textContent = "En attente de validation";
        $("#model-discounts").textContent =
            "Réduction proposée : " +
            formatPrice(account.requestedPatternDiscount) +
            " par article. Elle sera active après validation.";
        return;
    }

    if (account.patternStatus === "rejected") {
        if (status) {
            status.textContent =
                "Votre demande Pattern a été refusée. Contactez DDRKY pour plus d'informations.";
        }
        if (discountControls) discountControls.hidden = true;
        if (monthlyRanking) monthlyRanking.hidden = true;
        if (withdrawalCard) withdrawalCard.hidden = true;
        $("#model-sales").textContent = "0";
        $("#model-commissions").textContent = "—";
        $("#model-discounts").textContent = "Aucun code actif.";
        return;
    }

    const orders = getStorage("ddrky_orders", [])
        .filter(order =>
            order.promoCode === accountCode && isPaidOrder(order)
        );
    const commission = getPatternCommission(orders);
    const availableBalance = getPatternAvailableBalance(account, commission);
    const itemsSold = orders.reduce(
        (total, order) => total + (order.products || []).reduce(
            (orderTotal, item) =>
                orderTotal + Math.max(0, Number(item.quantity) || 0),
            0
        ),
        0
    );
    $("#model-sales").textContent =
        `${itemsSold} articles · ${orders.length} commandes`;
    $("#model-commissions").textContent = formatPrice(Math.round(commission));
    if (withdrawalCard) withdrawalCard.hidden = false;
    const withdrawalBalance = $("#pattern-withdrawal-balance");
    const withdrawalAmount = $("#pattern-withdrawal-amount");
    const withdrawalButton = $("#pattern-withdrawal-form button[type='submit']");
    if (withdrawalBalance) {
        withdrawalBalance.textContent = formatPrice(availableBalance);
    }
    if (withdrawalAmount) {
        withdrawalAmount.max = String(availableBalance);
        withdrawalAmount.disabled = availableBalance <= 0;
    }
    if (withdrawalButton) {
        withdrawalButton.disabled = availableBalance <= 0;
    }
    const withdrawalPhone = $("#pattern-withdrawal-phone");
    if (withdrawalPhone && account.phone && !withdrawalPhone.value) {
        withdrawalPhone.value = account.phone;
    }
    renderPatternWithdrawalHistory(account);
    const promo = getStorage("ddrky_codes", [])
        .find(item => item.code === accountCode && item.patternAccountId === account.id);
    if (discountControls) discountControls.hidden = !promo;
    if (promo) {
        const discount = Math.min(
            patternDiscountPool,
            Math.max(0, Number(promo.discount) || 0)
        );
        const discountInput = $("#pattern-discount-per-item");
        const discountStatus = $("#pattern-discount-status");
        if (discountInput) discountInput.value = String(discount);
        if (discountStatus) {
            discountStatus.textContent = "Réduction actuelle : " +
                formatPrice(discount) + " par article. La commission correspond " +
                "au solde des 1 000 FCFA après la réduction appliquée.";
        }
        $("#model-discounts").textContent = "Réduction client : " +
            formatPrice(discount) + " par article.";
    } else {
        $("#model-discounts").textContent =
            "Aucun code promotionnel associé à ce profil.";
    }

    renderPatternMonthlyRanking(accountCode, monthlyRanking);
}

async function copyPatternCode() {
    const status = $("#pattern-copy-code-status");
    const account = getSessionAccount("pattern");
    const code = account && (account.code || account.requestedPatternCode);

    if (!status) return;
    if (!code || !account ||
        account.patternStatus === "pending" ||
        account.patternStatus === "rejected") {
        status.textContent = "Aucun code actif à copier.";
        status.hidden = false;
        return;
    }

    try {
        let copied = false;
        if (navigator.clipboard &&
            typeof navigator.clipboard.writeText === "function") {
            try {
                await navigator.clipboard.writeText(code);
                copied = true;
            } catch (error) {
                console.warn(
                    "La copie via l’API presse-papiers a échoué.",
                    error
                );
            }
        }

        if (!copied) {
            const field = document.createElement("textarea");
            field.value = code;
            field.setAttribute("readonly", "");
            field.style.position = "fixed";
            field.style.left = "-9999px";
            document.body.appendChild(field);
            try {
                field.focus();
                field.select();
                copied = document.execCommand("copy");
            } finally {
                field.remove();
            }
        }

        if (!copied) {
            throw new Error("Le navigateur n’a pas confirmé la copie.");
        }
        status.textContent = "Code copié dans le presse-papiers.";
    } catch (error) {
        console.error("Impossible de copier le code Pattern :", error);
        status.textContent =
            "Copie impossible. Sélectionnez votre code pour le copier manuellement.";
    }
    status.hidden = false;
}

function renderPatternMonthlyRanking(currentCode, container) {
    if (!container) return;

    const monthEntries = getPatternMonthlyLeaderboard();
    container.hidden = false;
    if (monthEntries.length === 0) {
        container.innerHTML = `
            <h3>CLASSEMENT DES PATTERNS PAR MOIS</h3>
            <p>Aucune commande payée avec un code Pattern pour le moment.</p>
        `;
        return;
    }

    const monthLabelFormatter = new Intl.DateTimeFormat("fr-FR", {
        month: "long",
        timeZone: "UTC",
        year: "numeric",
    });
    container.innerHTML = `
        <h3>CLASSEMENT DES PATTERNS PAR MOIS</h3>
        <p>Classement par nombre de commandes payées. Les ex æquo partagent le même rang.</p>
        ${monthEntries.map(({ monthKey, patterns: monthlyPatterns }) => {
            const monthLabel = monthLabelFormatter.format(
                new Date(`${monthKey}-01T00:00:00Z`)
            );
            let rankingPosition = 0;
            let previousOrderCount = null;
            const rows = monthlyPatterns.map(pattern => {
                if (pattern.orderCount !== previousOrderCount) {
                    rankingPosition += 1;
                    previousOrderCount = pattern.orderCount;
                }
                const isCurrentPattern = pattern.code === currentCode;

                return `
                    <li class="pattern-ranking-row${isCurrentPattern ? " is-current-pattern" : ""}">
                        <span class="pattern-ranking-position">${rankingPosition}</span>
                        <span class="pattern-ranking-code">
                            ${escapeHTML(pattern.code)}
                            ${isCurrentPattern ? '<span class="pattern-ranking-you">Votre code</span>' : ""}
                        </span>
                        <strong>${pattern.orderCount} ${pattern.orderCount === 1 ? "commande" : "commandes"}</strong>
                    </li>
                `;
            }).join("");

            return `
                <section class="pattern-ranking-month">
                    <h4>${escapeHTML(monthLabel)}</h4>
                    <ol>${rows}</ol>
                </section>
            `;
        }).join("")}
    `;
}

function renderAdminPatternMonthlyRanking(container) {
    const monthEntries = getPatternMonthlyLeaderboard();
    if (monthEntries.length === 0) {
        container.innerHTML =
            "<p>Aucune commande payée avec un code Pattern pour le moment.</p>";
        return;
    }

    const monthLabelFormatter = new Intl.DateTimeFormat("fr-FR", {
        month: "long",
        timeZone: "UTC",
        year: "numeric",
    });
    container.innerHTML = monthEntries.map(
        ({ monthKey, patterns: monthlyPatterns }) => {
            const monthLabel = monthLabelFormatter.format(
                new Date(`${monthKey}-01T00:00:00Z`)
            );
            let rankingPosition = 0;
            let previousOrderCount = null;
            const rows = monthlyPatterns.map(pattern => {
                if (pattern.orderCount !== previousOrderCount) {
                    rankingPosition += 1;
                    previousOrderCount = pattern.orderCount;
                }

                return `
                    <li class="pattern-ranking-row">
                        <span class="pattern-ranking-position">${rankingPosition}</span>
                        <span class="pattern-ranking-code">
                            ${escapeHTML(pattern.name)}
                            <small class="pattern-ranking-admin-code">${escapeHTML(pattern.code)}</small>
                        </span>
                        <strong>${pattern.orderCount} ${pattern.orderCount === 1 ? "commande" : "commandes"}</strong>
                    </li>
                `;
            }).join("");

            return `
                <section class="pattern-ranking-month">
                    <h4>${escapeHTML(monthLabel)}</h4>
                    <ol>${rows}</ol>
                </section>
            `;
        }
    ).join("");
}

function getPatternCommission(orders) {
    const commissionRate = getStorage("ddrky_pattern_commission_rate", null);
    return orders.reduce((total, order) => {
        if (Number.isFinite(Number(order.patternCommission))) {
            return total + Number(order.patternCommission);
        }
        return total + (commissionRate === null
            ? 0
            : Number(order.total || 0) * commissionRate / 100);
    }, 0);
}

function getPatternAvailableBalance(account, commission = null) {
    const accountCode = account.code || account.requestedPatternCode || "";
    const paidOrders = getStorage("ddrky_orders", []).filter(order =>
        order.promoCode === accountCode && isPaidOrder(order)
    );
    const earned = commission === null
        ? getPatternCommission(paidOrders)
        : commission;
    const reserved = getStorage("ddrky_pattern_withdrawals", [])
        .filter(withdrawal =>
            withdrawal.patternAccountId === account.id &&
            ["pending", "paid"].includes(withdrawal.status)
        )
        .reduce(
            (total, withdrawal) =>
                total + Math.max(0, Number(withdrawal.amount) || 0),
            0
        );
    return Math.max(0, Math.round(earned) - reserved);
}

function formatPatternWithdrawalDate(timestamp) {
    const date = new Date(timestamp);
    if (Number.isNaN(date.getTime())) return "Date inconnue";
    return new Intl.DateTimeFormat("fr-FR", {
        dateStyle: "medium",
        timeZone: "Africa/Ouagadougou",
    }).format(date);
}

function getPatternPayoutMethodLabel(method) {
    return method === "moov_money" ? "Moov Money" : "Orange Money";
}

function renderPatternWithdrawalHistory(account) {
    const container = $("#pattern-withdrawal-history");
    if (!container) return;

    const withdrawals = getStorage("ddrky_pattern_withdrawals", [])
        .filter(withdrawal => withdrawal.patternAccountId === account.id)
        .sort((first, second) =>
            new Date(second.requestedAt).getTime() -
            new Date(first.requestedAt).getTime()
        );
    if (withdrawals.length === 0) {
        container.textContent = "Aucun retrait demandé.";
        return;
    }

    container.innerHTML = withdrawals.map(withdrawal => {
        const status = withdrawal.status === "paid"
            ? "Payé"
            : withdrawal.status === "rejected"
                ? "Refusé"
                : "En attente de paiement";
        return `
            <article class="pattern-withdrawal-entry">
                <strong>${formatPrice(Number(withdrawal.amount) || 0)}</strong>
                <span>${escapeHTML(getPatternPayoutMethodLabel(withdrawal.method))} · ${escapeHTML(withdrawal.phone)}</span>
                <span>Demandé le ${escapeHTML(formatPatternWithdrawalDate(withdrawal.requestedAt))} · ${status}</span>
                ${withdrawal.paidAt
                    ? `<span>Payé le ${escapeHTML(formatPatternWithdrawalDate(withdrawal.paidAt))}</span>`
                    : ""}
            </article>
        `;
    }).join("");
}

function renderAdminPatternWithdrawals(container) {
    const accounts = getStorage("ddrky_accounts", []);
    const withdrawals = getStorage("ddrky_pattern_withdrawals", [])
        .slice()
        .sort((first, second) =>
            new Date(second.requestedAt).getTime() -
            new Date(first.requestedAt).getTime()
        );
    if (withdrawals.length === 0) {
        container.textContent = "Aucune demande de retrait.";
        return;
    }

    container.innerHTML = withdrawals.map(withdrawal => {
        const account = accounts.find(item =>
            item.id === withdrawal.patternAccountId
        );
        const isPending = withdrawal.status === "pending";
        const status = withdrawal.status === "paid"
            ? "Payé"
            : withdrawal.status === "rejected"
                ? "Refusé"
                : "En attente";
        return `
            <article class="pattern-withdrawal-entry">
                <strong>${escapeHTML(account?.name || "Compte Pattern")}</strong>
                <span>${formatPrice(Number(withdrawal.amount) || 0)} · ${escapeHTML(getPatternPayoutMethodLabel(withdrawal.method))} · ${escapeHTML(withdrawal.phone)}</span>
                <span>Demande du ${escapeHTML(formatPatternWithdrawalDate(withdrawal.requestedAt))} · ${status}</span>
                ${isPending ? `
                    <div class="pattern-withdrawal-actions">
                        <button class="extra-button blue" type="button"
                                onclick="updatePatternWithdrawal('${escapeHTML(withdrawal.id)}', 'paid')">
                            MARQUER COMME PAYÉ
                        </button>
                        <button class="extra-button" type="button"
                                onclick="updatePatternWithdrawal('${escapeHTML(withdrawal.id)}', 'rejected')">
                            REFUSER
                        </button>
                    </div>
                ` : ""}
            </article>
        `;
    }).join("");
}

async function requestPatternWithdrawal(event) {
    event.preventDefault();
    const account = getSessionAccount("pattern");
    const form = event.currentTarget;
    const status = $("#pattern-withdrawal-status");
    if (!account || !form || !status) return;
    if (
        account.patternStatus === "pending" ||
        account.patternStatus === "rejected" ||
        (!account.patternStatus && !account.code)
    ) {
        status.textContent =
            "Seuls les comptes Pattern acceptés peuvent demander un retrait.";
        return;
    }

    const formData = new FormData(form);
    const amountRaw = String(formData.get("amount") || "").trim();
    const amount = Number(amountRaw);
    const method = String(formData.get("method") || "");
    const phone = String(formData.get("phone") || "").trim();
    const phoneDigits = phone.replace(/\D/g, "");
    const availableBalance = getPatternAvailableBalance(account);

    if (
        !amountRaw ||
        !Number.isInteger(amount) ||
        amount < 1 ||
        amount > availableBalance
    ) {
        status.textContent =
            `Saisissez un montant entier entre 1 et ${formatPrice(availableBalance)}.`;
        return;
    }
    if (!["orange_money", "moov_money"].includes(method)) {
        status.textContent = "Choisissez Orange Money ou Moov Money.";
        return;
    }
    if (phoneDigits.length < 8 || phoneDigits.length > 15) {
        status.textContent = "Saisissez un numéro de téléphone valide.";
        return;
    }

    if (!isLocalDemoEnvironment()) {
        try {
            await apiRequest("/api/pattern-withdrawals", {
                method: "POST",
                body: { amount, method, phone: phoneDigits }
            });
            await loadRemoteAccountData();
            form.reset();
            renderPatternDashboard();
            renderAdminPatterns();
            status.textContent =
                "Demande envoyée. L’administration effectuera le transfert et mettra son statut à jour.";
        } catch (error) {
            status.textContent = "Demande impossible : " + error.message;
        }
        return;
    }

    const withdrawals = getStorage("ddrky_pattern_withdrawals", []);
    const randomBytes = new Uint8Array(16);
    window.crypto.getRandomValues(randomBytes);
    const withdrawal = {
        id: Array.from(randomBytes, byte =>
            byte.toString(16).padStart(2, "0")
        ).join(""),
        patternAccountId: account.id,
        amount,
        method,
        phone: phoneDigits,
        status: "pending",
        requestedAt: new Date().toISOString(),
    };
    saveStorage("ddrky_pattern_withdrawals", [...withdrawals, withdrawal]);
    if (!getStorage("ddrky_pattern_withdrawals", []).some(item =>
        item.id === withdrawal.id
    )) return;

    form.reset();
    renderPatternDashboard();
    renderAdminPatterns();
    status.textContent =
        "Demande envoyée. L’administration effectuera le transfert et mettra son statut à jour.";
}

async function updatePatternWithdrawal(withdrawalId, status) {
    if (!requireAdminAccess()) return;
    if (!["paid", "rejected"].includes(status)) {
        alert("Statut de retrait invalide.");
        return;
    }

    if (!isLocalDemoEnvironment()) {
        try {
            await apiRequest("/api/admin/withdrawals", {
                method: "PATCH",
                body: { id: withdrawalId, status }
            });
            await loadRemoteAdminData();
            renderAdminPatterns();
            renderPatternDashboard();
        } catch (error) {
            alert("Impossible de mettre à jour le retrait : " + error.message);
        }
        return;
    }

    const withdrawals = getStorage("ddrky_pattern_withdrawals", []);
    const withdrawal = withdrawals.find(item =>
        item.id === withdrawalId && item.status === "pending"
    );
    if (!withdrawal) {
        alert("Cette demande de retrait n'est plus en attente.");
        renderAdminPatterns();
        return;
    }

    withdrawal.status = status;
    if (status === "paid") withdrawal.paidAt = new Date().toISOString();
    saveStorage("ddrky_pattern_withdrawals", withdrawals);
    renderAdminPatterns();
    renderPatternDashboard();
}

function getPatternMonthlyLeaderboard() {
    const accounts = getStorage("ddrky_accounts", []).filter(account =>
        account.type === "pattern" &&
        (account.patternStatus === "approved" ||
            (!account.patternStatus && Boolean(account.code)))
    );
    const codes = getStorage("ddrky_codes", []);
    const patterns = accounts.map(account => {
        const promo = codes.find(code =>
            code.patternAccountId === account.id
        );
        return {
            code: promo?.code || account.code || "",
            name: account.name || "Sans nom",
        };
    }).filter(pattern => pattern.code);
    const patternsByCode = new Map(
        patterns.map(pattern => [pattern.code, pattern])
    );
    const monthCounts = new Map();
    const monthFormatter = new Intl.DateTimeFormat("en", {
        month: "2-digit",
        timeZone: "Africa/Ouagadougou",
        year: "numeric",
    });

    getStorage("ddrky_orders", []).forEach(order => {
        if (!patternsByCode.has(order.promoCode) || !isPaidOrder(order)) return;

        const date = getOrderDate(order);
        if (!date) return;

        const dateParts = monthFormatter.formatToParts(date);
        const year = dateParts.find(part => part.type === "year")?.value;
        const month = dateParts.find(part => part.type === "month")?.value;
        if (!year || !month) return;

        const monthKey = `${year}-${month}`;
        if (!monthCounts.has(monthKey)) monthCounts.set(monthKey, new Map());
        const patternCounts = monthCounts.get(monthKey);
        patternCounts.set(
            order.promoCode,
            (patternCounts.get(order.promoCode) || 0) + 1
        );
    });

    const monthEntries = [...monthCounts.entries()]
        .sort(([firstMonth], [secondMonth]) =>
            secondMonth.localeCompare(firstMonth)
        )
        .map(([monthKey, patternCounts]) => ({
            monthKey,
            patterns: [...patternCounts.entries()]
                .map(([code, orderCount]) => ({
                    ...patternsByCode.get(code),
                    orderCount,
                }))
                .sort((first, second) =>
                    second.orderCount - first.orderCount ||
                    first.code.localeCompare(second.code)
                ),
        }));
    return monthEntries;
}

async function savePatternDiscount() {
    const account = getSessionAccount("pattern");
    if (!account) {
        alert("Connectez-vous à votre espace pattern pour définir votre réduction.");
        return;
    }

    const rawDiscount = $("#pattern-discount-per-item")?.value.trim() || "";
    const discount = Number(rawDiscount);
    if (
        !rawDiscount ||
        !Number.isInteger(discount) ||
        discount < 0 ||
        discount > patternDiscountPool
    ) {
        alert("Saisissez une réduction entière entre 0 et 1 000 FCFA par article.");
        return;
    }

    if (!isLocalDemoEnvironment()) {
        try {
            await apiRequest("/api/accounts?action=set-pattern-discount", {
                method: "POST",
                body: { discount }
            });
            await loadRemoteAccountData();
            renderPatternDashboard();
            remotePromo = null;
            if (appliedPromoCode) await applyPromoCode();
            else renderCheckoutSummary();
        } catch (error) {
            alert("Impossible de modifier la réduction : " + error.message);
        }
        return;
    }

    const codes = getStorage("ddrky_codes", []);
    const promo = codes.find(item =>
        item.code === account.code && item.patternAccountId === account.id
    );
    if (!promo) {
        alert("Votre code promotionnel n'a pas été trouvé.");
        return;
    }

    promo.discount = discount;
    promo.active = true;
    saveStorage("ddrky_codes", codes);
    renderPatternDashboard();
    renderCheckoutSummary();
}

async function registerAccount(event, type) {
    event.preventDefault();

    const form = event.target;

    if (!form.reportValidity()) return;

    const formData = new FormData(form);

    const name = String(formData.get("name") || "").trim();
    const phone = String(formData.get("phone") || "").trim();
    const email = String(formData.get("email") || "").trim().toLowerCase();
    if (!isLocalDemoEnvironment()) {
        const status = type === "client"
            ? $("#client-register-status")
            : $("#pattern-register-status");
        try {
            const result = await apiRequest("/api/accounts?action=register", {
                method: "POST",
                body: {
                    name,
                    phone,
                    email,
                    password: String(formData.get("password") || ""),
                    type,
                    requestedPatternDiscount: type === "pattern"
                        ? Number(formData.get("pattern_discount"))
                        : null
                }
            });
            form.reset();
            if (result.authenticated) {
                await loadRemoteAccountData();
                if (type === "client") renderClientDashboard();
                else renderPatternDashboard();
                showPage(type === "client" ? "espace-client" : "espace-mannequin");
            }
            if (status) {
                status.textContent = result.message ||
                    (type === "pattern"
                        ? "Demande Pattern enregistrée. Elle sera visible après validation."
                        : "Compte créé.");
            }
            return;
        } catch (error) {
            if (status) status.textContent = "Inscription impossible : " + error.message;
            return;
        }
    }

    const account = {
        id: "DDRKY-" + Date.now(),
        type,
        name,
        phone,
        email,
        date: new Date().toLocaleString("fr-FR")
    };

    const accounts = getStorage("ddrky_accounts", []);

    const alreadyExists = accounts.some(item =>
        item.type === type &&
        (String(item.phone).trim() === phone ||
            String(item.email).trim().toLowerCase() === email)
    );

    if (alreadyExists) {
        alert("Un compte de ce type existe déjà avec ce téléphone ou cette adresse e-mail.");
        return;
    }

    if (type === "pattern") {
        const requestedDiscount = Number(formData.get("pattern_discount"));
        if (!Number.isInteger(requestedDiscount) ||
            requestedDiscount < 0 ||
            requestedDiscount > patternDiscountPool
        ) {
            alert("La réduction doit être un nombre entier de 0 à 1 000 FCFA par article.");
            return;
        }

        try {
            account.requestedPatternCode = generateUniquePatternCode(
                getStorage("ddrky_codes", []),
                accounts
            );
        } catch (error) {
            alert("Impossible de générer votre code Pattern : " + error.message);
            return;
        }
        account.requestedPatternDiscount = requestedDiscount;
        account.patternStatus = "pending";
    }

    accounts.push(account);
    saveStorage("ddrky_accounts", accounts);
    localStorage.setItem(getAccountSessionKey(type), account.id);

    form.reset();

    alert(
        type === "pattern"
            ? "Demande Pattern enregistrée. Votre code et votre réduction seront activés après validation par DDRKY."
            : "Inscription enregistrée sur cet appareil."
    );

    if (type === "pattern") {
        renderPatternDashboard();
    }

    showPage(
        type === "client"
            ? "espace-client"
            : "espace-mannequin"
    );
}

/* =========================================
   16. INITIALISATION
========================================= */

document.addEventListener("DOMContentLoaded", function() {
    updateAdminAccess();
    void restoreAdminSession();
    void handleAuthCallback().then(() => restoreAccountSession());
    window.addEventListener("storage", event => {
        if (event.key !== null && ![
            "ddrky_orders",
            "ddrky_accounts",
            "ddrky_codes",
            "ddrky_products"
        ].includes(event.key)) {
            return;
        }

        const storedProducts = getStorage("ddrky_products", []);
        adminProducts = Array.isArray(storedProducts) ? storedProducts : [];
        if (localCatalogPreview) loadLocalPreviewCatalog();
        else renderCatalogProducts();
        renderAdminDashboard();
        renderClientDashboard();
        renderPatternDashboard();
    });

    // Fermer le menu au démarrage
    closeMenu();

    // Recherche avec la touche Entrée
    $("#site-search")?.addEventListener("keydown", event => {
        if (event.key === "Enter") {
            searchProducts();
        }
    });

    // Inscriptions si les formulaires existent
    $("#client-register-form")?.addEventListener("submit", event => {
        registerAccount(event, "client");
    });

    $("#pattern-register-form")?.addEventListener("submit", event => {
        registerAccount(event, "pattern");
    });
    $("#client-login-form")?.addEventListener("submit", event => {
        loginAccount(event, "client");
    });
    $("#pattern-login-form")?.addEventListener("submit", event => {
        loginAccount(event, "pattern");
    });
    $("#pattern-withdrawal-form")?.addEventListener(
        "submit",
        requestPatternWithdrawal
    );
    $("#order-promo-code")?.addEventListener("input", () => {
        appliedPromoCode = "";
        remotePromo = null;
        const status = $("#promo-status");
        if (status) status.textContent = "";
        renderCheckoutSummary();
    });

    // Affichage initial des données
    renderCart();
    renderAdminProducts();
    loadSharedCatalog();
    renderAdminOrders();
    renderAdminClients();
    renderClientDashboard();
    renderPatternDashboard();

    window.addEventListener("hashchange", () => showPageFromHash());
    showPageFromHash(true);

    console.log("DDRKY : site initialisé avec succès.");
});
