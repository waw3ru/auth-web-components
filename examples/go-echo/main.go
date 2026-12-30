// Package main is an Echo example backend for the white-labeled auth platform.
//
// Routes
//
//	GET /health      public liveness probe
//	GET /api/me      protected — bearer JWT (verified locally against the auth
//	                 server's JWKS) or the Better Auth session cookie; 401 otherwise
//	GET /auth-ui.js  the built Web Component bundle (from packages/auth-ui)
//	GET /            demo page mounting <auth-sign-in>
//
// This is the same contract as the Fiber, FastAPI, Flask and Bun examples —
// swap the framework, keep the endpoint.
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

	"github.com/golang-jwt/jwt/v5"
	"github.com/labstack/echo/v5"
	"github.com/labstack/echo/v5/middleware"
)

// --------------------------------------------------------------------- *
// Configuration
// --------------------------------------------------------------------- *

var (
	authURL  = strings.TrimRight(env("BETTER_AUTH_URL", "http://localhost:3000"), "/")
	appPort  = env("APP_PORT", "5001")
	appName  = env("APP_NAME", "Echo example")
	cookie   = "better-auth.session_token"
	repoRoot = findRepoRoot()
)

func env(key, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}

// findRepoRoot walks up from the working directory to the monorepo root
// (examples/go-echo → repo root), independent of where the binary is started.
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
		parent := filepath.Dir(dir)
		if parent == dir {
			break
		}
		dir = parent
	}
	return "."
}

// --------------------------------------------------------------------- *
// Public branding (issuer + audience for the JWT)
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
		log.Printf("[echo] branding unavailable (%v); using defaults", err)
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
// JWKS cache
// --------------------------------------------------------------------- *

const jwksTTL = 5 * time.Minute

type jwk struct {
	Kty string `json:"kty"`
	Crv string `json:"crv"`
	X   string `json:"x"`
	Alg string `json:"alg"`
	Kid string `json:"kid"`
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

// getJWKS returns the cached document, refreshing it when stale or forced.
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
	jwksCache = doc
	jwksFetched = time.Now()
	return doc, nil
}

func signingKey(kid string, force bool) (any, error) {
	doc, err := getJWKS(force)
	if err != nil {
		return nil, err
	}
	for _, key := range doc.Keys {
		if key.Kid != kid {
			continue
		}
		raw, err := base64.RawURLEncoding.DecodeString(key.X)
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

// verifyBearer validates an EdDSA JWT locally and returns its claims.
func verifyBearer(token string) (map[string]any, error) {
	claims := jwt.MapClaims{}
	parsed, err := jwt.ParseWithClaims(token, claims, func(t *jwt.Token) (any, error) {
		if _, ok := t.Method.(*jwt.SigningMethodEd25519); !ok {
			return nil, fmt.Errorf("unexpected signing method %v", t.Header["alg"])
		}
		kid, _ := t.Header["kid"].(string)
		key, err := signingKey(kid, false)
		if errors.Is(err, errNoMatchingKey) {
			return signingKey(kid, true) // rotated key — refresh once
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

// sessionUser introspects the Better Auth session cookie.
func sessionUser(c *echo.Context) (map[string]any, error) {
	cookieValue, err := c.Cookie(cookie)
	if err != nil || cookieValue == nil || cookieValue.Value == "" {
		return nil, nil
	}
	req, err := http.NewRequest(http.MethodGet, authURL+"/api/auth/get-session", nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Cookie", cookie+"="+cookieValue.Value)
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

// publicUser normalises the user shape every example in this repo returns.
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

// sessionCookieValue returns the caller's Better Auth session cookie.
func sessionCookieValue(c *echo.Context) string {
	v, err := c.Cookie(cookie)
	if err != nil || v == nil {
		return ""
	}
	return v.Value
}

// mintToken asks the auth server for a short-lived JWT for this caller.
func mintToken(c *echo.Context) (string, error) {
	req, err := http.NewRequest(http.MethodGet, authURL+"/api/auth/token", nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("Cookie", cookie+"="+sessionCookieValue(c))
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

// sessionStateFragment is the htmx fragment the demo page polls on load and
// after every `auth-success` event; it carries the signed-in marker the
// page's JS turns into panel visibility.
func sessionStateFragment(c *echo.Context) error {
	user, _ := sessionUser(c)
	c.Response().Header().Set(echo.HeaderContentType, "text/html; charset=utf-8")
	if user == nil {
		return c.HTML(http.StatusOK, `<span data-signed-in="false"></span>`)
	}
	return c.HTML(http.StatusOK, fmt.Sprintf(
		`<span data-signed-in="true" data-email="%s" data-id="%s"></span>`,
		html.EscapeString(fmt.Sprint(user["email"])),
		html.EscapeString(fmt.Sprint(user["id"])),
	))
}

// meFragment is the htmx fragment behind the "Call …" buttons: it resolves
// the caller exactly like GET /api/me and returns the formatted result the
// E2E suite (and humans) read in the <pre> panel.
func meFragment(c *echo.Context) error {
	mode := c.QueryParam("mode")
	c.Response().Header().Set(echo.HeaderContentType, "text/plain; charset=utf-8")

	var user map[string]any
	var verifiedVia, label string
	switch mode {
	case "jwt":
		label, verifiedVia = "Bearer JWT", "jwt"
		token, err := mintToken(c)
		if err != nil {
			return c.String(http.StatusOK, "Bearer JWT → HTTP 401\n\n"+`{"error":"unauthorized"}`)
		}
		claims, err := verifyBearer(token)
		if err != nil {
			return c.String(http.StatusOK, "Bearer JWT → HTTP 401\n\n"+`{"error":"unauthorized"}`)
		}
		user = claims
	default:
		label, verifiedVia = "Session cookie", "session"
		u, err := sessionUser(c)
		if err != nil || u == nil {
			return c.String(http.StatusOK, "Session cookie → HTTP 401\n\n"+`{"error":"unauthorized"}`)
		}
		user = u
	}

	pretty, err := json.MarshalIndent(publicUser(user, verifiedVia), "", "  ")
	if err != nil {
		return c.String(http.StatusOK, label+" → HTTP 500\n\n"+err.Error())
	}
	return c.String(http.StatusOK, fmt.Sprintf("%s → HTTP 200\n\n%s", label, pretty))
}

// signOutFragment proxies sign-out to the auth server (forwarding the
// caller's cookie and any Set-Cookie clearing it returns), then reports the
// signed-out fragment the htmx swap renders.
func signOutFragment(c *echo.Context) error {
	req, err := http.NewRequest(http.MethodPost, authURL+"/api/auth/sign-out", nil)
	if err == nil {
		req.Header.Set("Cookie", cookie+"="+sessionCookieValue(c))
		req.Header.Set("Origin", authURL)
		req.Header.Set("Content-Type", "application/json")
		if resp, err := httpClient.Do(req); err == nil {
			defer resp.Body.Close()
			_, _ = io.Copy(io.Discard, resp.Body)
			for _, v := range resp.Header.Values("Set-Cookie") {
				c.Response().Header().Add("Set-Cookie", v)
			}
		}
	}
	c.Response().Header().Set(echo.HeaderContentType, "text/html; charset=utf-8")
	return c.HTML(http.StatusOK, `<span data-signed-in="false"></span>`)
}

// serveStaticFile serves a demo asset (CSS compiled from SCSS, JS, htmx, SW).
func serveStaticFile(c *echo.Context, path, contentType string) error {
	data, err := os.ReadFile(path)
	if err != nil {
		return c.JSON(http.StatusNotFound, map[string]string{"error": "not_found", "message": path})
	}
	c.Response().Header().Set("Cache-Control", "no-cache")
	return c.Blob(http.StatusOK, contentType, data)
}

// --------------------------------------------------------------------- *
// Application
// --------------------------------------------------------------------- *

func main() {
	e := echo.New()

	allowOrigins := env("CORS_ORIGINS",
		"http://localhost:3000,http://localhost:5000,http://localhost:5001")
	e.Use(middleware.CORSWithConfig(middleware.CORSConfig{
		AllowOrigins:     strings.Split(allowOrigins, ","),
		AllowCredentials: true,
		AllowMethods:     []string{http.MethodGet, http.MethodPost, http.MethodOptions},
		AllowHeaders:     []string{"Content-Type", "Authorization"},
		ExposeHeaders:    []string{"Authorization", "Content-Type"},
	}))

	e.GET("/health", func(c *echo.Context) error {
		return c.JSON(http.StatusOK, map[string]string{
			"status":    "ok",
			"app":       appName,
			"framework": "echo",
		})
	})

	e.GET("/api/me", func(c *echo.Context) error {
		var user map[string]any
		verifiedVia := ""

		header := c.Request().Header.Get("Authorization")
		if strings.HasPrefix(strings.ToLower(header), "bearer ") {
			if claims, err := verifyBearer(strings.TrimSpace(header[7:])); err == nil {
				user, verifiedVia = claims, "jwt"
			}
		}
		if user == nil {
			if session, err := sessionUser(c); err == nil && session != nil {
				user, verifiedVia = session, "session"
			}
		}
		if user == nil {
			return c.JSON(http.StatusUnauthorized, map[string]string{
				"error":   "unauthorized",
				"message": "Missing or invalid credentials",
			})
		}
		return c.JSON(http.StatusOK, publicUser(user, verifiedVia))
	})

	e.GET("/auth-ui.js", func(c *echo.Context) error {
		path := filepath.Join(repoRoot, "packages", "auth-ui", "dist", "auth-ui.js")
		data, err := os.ReadFile(path)
		if err != nil {
			return c.JSON(http.StatusNotFound, map[string]string{
				"error":   "not_found",
				"message": "Web Component bundle missing — run `npm run build:ui` first.",
			})
		}
		c.Response().Header().Set(echo.HeaderContentType, echo.MIMEApplicationJavaScriptCharsetUTF8)
		c.Response().Header().Set("Cache-Control", "no-cache")
		return c.Blob(http.StatusOK, echo.MIMEApplicationJavaScriptCharsetUTF8, data)
	})

	e.GET("/session-state", sessionStateFragment)
	e.GET("/me-fragment", meFragment)
	e.POST("/auth/sign-out", signOutFragment)

	staticDir := filepath.Join(repoRoot, "examples", "go-echo", "static")
	uiDir := filepath.Join(repoRoot, "packages", "auth-ui", "dist")
	e.GET("/demo.css", func(c *echo.Context) error {
		return serveStaticFile(c, filepath.Join(staticDir, "demo.css"), "text/css; charset=utf-8")
	})
	e.GET("/demo.js", func(c *echo.Context) error {
		return serveStaticFile(c, filepath.Join(staticDir, "demo.js"), echo.MIMEApplicationJavaScriptCharsetUTF8)
	})
	e.GET("/htmx.js", func(c *echo.Context) error {
		return serveStaticFile(c, filepath.Join(staticDir, "htmx.js"), echo.MIMEApplicationJavaScriptCharsetUTF8)
	})
	e.GET("/sw.js", func(c *echo.Context) error {
		return serveStaticFile(c, filepath.Join(uiDir, "sw.js"), echo.MIMEApplicationJavaScriptCharsetUTF8)
	})
	e.GET("/sw-register.js", func(c *echo.Context) error {
		return serveStaticFile(c, filepath.Join(uiDir, "sw-register.js"), echo.MIMEApplicationJavaScriptCharsetUTF8)
	})

	e.GET("/", func(c *echo.Context) error {
		data, err := os.ReadFile(filepath.Join(repoRoot, "examples", "go-echo", "static", "index.html"))
		if err != nil {
			return c.JSON(http.StatusNotFound, map[string]string{"error": "not_found"})
		}
		return c.Blob(http.StatusOK, "text/html; charset=utf-8", data)
	})

	e.RouteNotFound("/*", func(c *echo.Context) error {
		return c.JSON(http.StatusNotFound, map[string]string{
			"error":   "not_found",
			"message": c.Request().URL.Path,
		})
	})

	log.Printf("[echo] listening on http://localhost:%s (auth: %s)", appPort, authURL)
	if err := e.Start(":" + appPort); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
}
