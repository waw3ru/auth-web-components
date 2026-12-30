// Package main is a Fiber example backend for the white-labeled auth platform.
//
// Routes
//
//	GET  /health          public liveness probe
//	GET  /api/me          protected — bearer JWT (verified locally against the
//	                      auth server's JWKS) or the Better Auth session
//	                      cookie; 401 otherwise
//	GET  /me-fragment     htmx fragment: formatted /api/me result (?mode=)
//	GET  /session-state   htmx fragment: signed-in marker for the demo page
//	POST /auth/sign-out   htmx fragment: proxies sign-out to the auth server
//	GET  /auth-ui.js      the built Web Component bundle (packages/auth-ui)
//	GET  /demo.css|js     demo assets (CSS compiled from SCSS, behaviour)
//	GET  /htmx.js         vendored htmx
//	GET  /sw.js           service worker (+ /sw-register.js)
//	GET  /                demo page mounting <auth-sign-in>
//
// The same contract as the Echo, FastAPI, Flask and Bun examples — swap the
// framework, keep the endpoint.
package main

import (
	"crypto/ed25519"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/gofiber/fiber/v3"
	"github.com/gofiber/fiber/v3/middleware/cors"
	"github.com/golang-jwt/jwt/v5"
)

var (
	authURL  = strings.TrimRight(env("BETTER_AUTH_URL", "http://localhost:3000"), "/")
	appPort  = env("APP_PORT", "5000")
	appName  = env("APP_NAME", "Fiber example")
	cookie   = "better-auth.session_token"
	repoRoot = findRepoRoot()
)

func env(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

// findRepoRoot walks up to the monorepo root (package.json marker).
func findRepoRoot() string {
	wd, err := os.Getwd()
	if err != nil {
		return "."
	}
	dir := wd
	for i := 0; i < 6; i++ {
		if _, err := os.Stat(filepath.Join(dir, "package.json")); err == nil {
			return dir
		}
		if filepath.Dir(dir) == dir {
			break
		}
		dir = filepath.Dir(dir)
	}
	return "."
}

// --------------------------------------------------------------------- *
// Branding (JWT issuer + audience)
// --------------------------------------------------------------------- *

type branding struct {
	BaseURL string `json:"baseURL"`
	AppName string `json:"appName"`
}

func loadBranding() branding {
	var b branding
	client := &http.Client{Timeout: 5 * time.Second}
	resp, err := client.Get(authURL + "/api/config/branding")
	if err != nil {
		log.Printf("[fiber] branding unavailable (%v); using defaults", err)
		return b
	}
	defer resp.Body.Close()
	_ = json.NewDecoder(resp.Body).Decode(&b)
	return b
}

var (
	brand  = loadBranding()
	issuer = firstNonEmpty(brand.BaseURL, authURL)
	aud    = firstNonEmpty(brand.AppName, "Acme ID")
)

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if v != "" {
			return v
		}
	}
	return ""
}

// --------------------------------------------------------------------- *
// JWKS cache + EdDSA verification
// --------------------------------------------------------------------- *

const jwksTTL = 5 * time.Minute

type jwk struct {
	Kid string `json:"kid"`
	X   string `json:"x"`
}

type jwksDocument struct {
	Keys []jwk `json:"keys"`
}

var (
	jwksMu           sync.Mutex
	jwksCache        jwksDocument
	jwksFetched      time.Time
	httpClient       = &http.Client{Timeout: 5 * time.Second}
	errNoMatchingKey = errors.New("no matching signing key")
)

func fetchJWKS() (jwksDocument, error) {
	resp, err := httpClient.Get(authURL + "/.well-known/jwks.json")
	if err != nil {
		return jwksDocument{}, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return jwksDocument{}, fmt.Errorf("jwks returned %d", resp.StatusCode)
	}
	var doc jwksDocument
	if err := json.NewDecoder(resp.Body).Decode(&doc); err != nil {
		return jwksDocument{}, err
	}
	return doc, nil
}

func getJWKS(force bool) (jwksDocument, error) {
	jwksMu.Lock()
	defer jwksMu.Unlock()
	if !force && time.Since(jwksFetched) < jwksTTL && jwksCache.Keys != nil {
		return jwksCache, nil
	}
	doc, err := fetchJWKS()
	if err != nil {
		if jwksCache.Keys != nil {
			return jwksCache, nil // serve stale rather than failing outright
		}
		return jwksDocument{}, err
	}
	jwksCache, jwksFetched = doc, time.Now()
	return doc, nil
}

func signingKey(kid string, force bool) (any, error) {
	doc, err := getJWKS(force)
	if err != nil {
		return nil, err
	}
	for _, k := range doc.Keys {
		if k.Kid != kid {
			continue
		}
		raw, err := base64.RawURLEncoding.DecodeString(k.X)
		if err != nil {
			return nil, err
		}
		if len(raw) != ed25519.PublicKeySize {
			return nil, fmt.Errorf("unexpected Ed25519 key size %d", len(raw))
		}
		return ed25519.PublicKey(raw), nil
	}
	return nil, errNoMatchingKey
}

func verifyBearer(token string) (map[string]any, error) {
	claims := jwt.MapClaims{}
	parsed, err := jwt.ParseWithClaims(token, claims, func(t *jwt.Token) (any, error) {
		if _, ok := t.Method.(*jwt.SigningMethodEd25519); !ok {
			return nil, fmt.Errorf("unexpected signing method %v", t.Header["alg"])
		}
		kid, _ := t.Header["kid"].(string)
		key, err := signingKey(kid, false)
		if errors.Is(err, errNoMatchingKey) {
			return signingKey(kid, true)
		}
		return key, err
	},
		jwt.WithIssuer(issuer),
		jwt.WithAudience(aud),
		jwt.WithValidMethods([]string{"EdDSA"}),
		jwt.WithExpirationRequired(),
		jwt.WithLeeway(30*time.Second),
	)
	if err != nil || !parsed.Valid {
		return nil, err
	}
	return map[string]any(claims), nil
}

// --------------------------------------------------------------------- *
// Session introspection + token minting (forward the caller's cookie)
// --------------------------------------------------------------------- *

func sessionCookie(c fiber.Ctx) string { return c.Cookies(cookie) }

func sessionUser(c fiber.Ctx) (map[string]any, error) {
	token := sessionCookie(c)
	if token == "" || token == "undefined" {
		return nil, nil
	}
	req, err := http.NewRequest(http.MethodGet, authURL+"/api/auth/get-session", nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Cookie", cookie+"="+token)
	req.Header.Set("Origin", authURL)
	resp, err := httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, nil
	}
	var body struct {
		User map[string]any `json:"user"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
		return nil, err
	}
	return body.User, nil
}

func mintToken(c fiber.Ctx) (string, error) {
	req, err := http.NewRequest(http.MethodGet, authURL+"/api/auth/token", nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("Cookie", cookie+"="+sessionCookie(c))
	req.Header.Set("Accept", "application/json")
	resp, err := httpClient.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("token endpoint returned %d", resp.StatusCode)
	}
	var body struct {
		Token string `json:"token"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
		return "", err
	}
	return body.Token, nil
}

func publicUser(user map[string]any, verifiedVia string) map[string]any {
	roles := []any{}
	if r, ok := user["roles"].([]any); ok && r != nil {
		roles = r
	}
	return map[string]any{
		"id":            user["id"],
		"email":         user["email"],
		"phone":         user["phoneNumber"],
		"roles":         roles,
		"name":          user["name"],
		"emailVerified": user["emailVerified"] == true,
		"verifiedVia":   verifiedVia,
	}
}

// resolveUser mirrors the JSON contract: bearer JWT first, then cookie.
func resolveUser(c fiber.Ctx) (map[string]any, string) {
	if header := c.Get("Authorization"); strings.HasPrefix(strings.ToLower(header), "bearer ") {
		if claims, err := verifyBearer(strings.TrimSpace(header[7:])); err == nil {
			return claims, "jwt"
		}
	}
	if user, err := sessionUser(c); err == nil && user != nil {
		return user, "session"
	}
	return nil, ""
}

// --------------------------------------------------------------------- *
// htmx fragments
// --------------------------------------------------------------------- *

func sessionStateFragment(c fiber.Ctx) error {
	user, _ := sessionUser(c)
	c.Set("Content-Type", "text/html; charset=utf-8")
	if user == nil {
		return c.SendString(`<span data-signed-in="false"></span>`)
	}
	return c.SendString(fmt.Sprintf(
		`<span data-signed-in="true" data-email="%s" data-id="%s"></span>`,
		html.EscapeString(fmt.Sprint(user["email"])),
		html.EscapeString(fmt.Sprint(user["id"])),
	))
}

func meFragment(c fiber.Ctx) error {
	mode := c.Query("mode", "cookie")
	c.Set("Content-Type", "text/plain; charset=utf-8")

	var user map[string]any
	var verifiedVia, label string
	switch mode {
	case "jwt":
		label, verifiedVia = "Bearer JWT", "jwt"
		token, err := mintToken(c)
		if err != nil {
			return c.SendString("Bearer JWT → HTTP 401\n\n" + `{"error":"unauthorized"}`)
		}
		claims, err := verifyBearer(token)
		if err != nil {
			return c.SendString("Bearer JWT → HTTP 401\n\n" + `{"error":"unauthorized"}`)
		}
		user = claims
	default:
		label, verifiedVia = "Session cookie", "session"
		u, err := sessionUser(c)
		if err != nil || u == nil {
			return c.SendString("Session cookie → HTTP 401\n\n" + `{"error":"unauthorized"}`)
		}
		user = u
	}

	pretty, err := json.MarshalIndent(publicUser(user, verifiedVia), "", "  ")
	if err != nil {
		return c.SendString(label + " → HTTP 500\n\n" + err.Error())
	}
	return c.SendString(fmt.Sprintf("%s → HTTP 200\n\n%s", label, pretty))
}

func signOutFragment(c fiber.Ctx) error {
	req, err := http.NewRequest(http.MethodPost, authURL+"/api/auth/sign-out", nil)
	if err == nil {
		req.Header.Set("Cookie", cookie+"="+sessionCookie(c))
		req.Header.Set("Origin", authURL)
		req.Header.Set("Content-Type", "application/json")
		if resp, err := httpClient.Do(req); err == nil {
			defer resp.Body.Close()
			_, _ = io.Copy(io.Discard, resp.Body)
			// Forward any Set-Cookie (session clearing) to the browser.
			for _, v := range resp.Header.Values("Set-Cookie") {
				c.Response().Header.Add("Set-Cookie", v)
			}
		}
	}
	c.Set("Content-Type", "text/html; charset=utf-8")
	return c.SendString(`<span data-signed-in="false"></span>`)
}

// --------------------------------------------------------------------- *
// Static assets
// --------------------------------------------------------------------- *

func serveFile(c fiber.Ctx, path, contentType string) error {
	data, err := os.ReadFile(path)
	if err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "not_found", "message": path})
	}
	c.Set("Content-Type", contentType)
	c.Set("Cache-Control", "no-cache")
	return c.Send(data)
}

// --------------------------------------------------------------------- *
// Application
// --------------------------------------------------------------------- *

func main() {
	app := fiber.New()

	origins := strings.Split(env("CORS_ORIGINS",
		"http://localhost:3000,http://localhost:5000,http://localhost:5001"), ",")
	app.Use(cors.New(cors.Config{
		AllowOrigins:     origins,
		AllowCredentials: true,
		AllowHeaders:     []string{"Content-Type", "Authorization"},
		ExposeHeaders:    []string{"Authorization", "Content-Type"},
	}))

	staticDir := filepath.Join(repoRoot, "examples/go-fiber/static")
	uiDir := filepath.Join(repoRoot, "packages/auth-ui/dist")

	app.Get("/health", func(c fiber.Ctx) error {
		return c.JSON(fiber.Map{"status": "ok", "app": appName, "framework": "fiber"})
	})

	app.Get("/api/me", func(c fiber.Ctx) error {
		user, verifiedVia := resolveUser(c)
		if user == nil {
			return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{
				"error":   "unauthorized",
				"message": "Missing or invalid credentials",
			})
		}
		return c.JSON(publicUser(user, verifiedVia))
	})

	// htmx fragments driving the demo page.
	app.Get("/session-state", sessionStateFragment)
	app.Get("/me-fragment", meFragment)
	app.Post("/auth/sign-out", signOutFragment)

	app.Get("/auth-ui.js", func(c fiber.Ctx) error {
		return serveFile(c, filepath.Join(uiDir, "auth-ui.js"), "text/javascript; charset=utf-8")
	})
	app.Get("/demo.css", func(c fiber.Ctx) error {
		return serveFile(c, filepath.Join(staticDir, "demo.css"), "text/css; charset=utf-8")
	})
	app.Get("/demo.js", func(c fiber.Ctx) error {
		return serveFile(c, filepath.Join(staticDir, "demo.js"), "text/javascript; charset=utf-8")
	})
	app.Get("/htmx.js", func(c fiber.Ctx) error {
		return serveFile(c, filepath.Join(staticDir, "htmx.js"), "text/javascript; charset=utf-8")
	})
	app.Get("/sw.js", func(c fiber.Ctx) error {
		return serveFile(c, filepath.Join(uiDir, "sw.js"), "text/javascript; charset=utf-8")
	})
	app.Get("/sw-register.js", func(c fiber.Ctx) error {
		return serveFile(c, filepath.Join(uiDir, "sw-register.js"), "text/javascript; charset=utf-8")
	})

	app.Get("/", func(c fiber.Ctx) error {
		return serveFile(c, filepath.Join(staticDir, "index.html"), "text/html; charset=utf-8")
	})

	// Uniform JSON 404, matching the other examples.
	app.Use(func(c fiber.Ctx) error {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{
			"error":   "not_found",
			"message": c.Path(),
		})
	})

	log.Printf("[fiber] listening on http://localhost:%s (auth: %s)", appPort, authURL)
	if err := app.Listen(":" + appPort, fiber.ListenConfig{DisableStartupMessage: true}); err != nil {
		log.Fatal(err)
	}
}
