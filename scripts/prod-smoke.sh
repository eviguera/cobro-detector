#!/usr/bin/env bash
# Smoke HTTP de producción de CobroDetector.
# Ver docs/runbooks/produccion.md (Script de smoke).
#
# Uso:
#   bash scripts/prod-smoke.sh
#   bash scripts/prod-smoke.sh --help
#
# Variables de entorno:
#   FRONTEND_URL  URL pública del frontend (default: https://project-qtyiz.vercel.app)
#   API_URL       URL pública de api-svc (default: https://api-svc-ten.vercel.app)
#   TIMEOUT       Timeout por petición en segundos (default: 45)
#
# Códigos de salida:
#   0  todos los checks PASS o SKIP (0 failures)
#   1  al menos un check FAIL
#   2  error de uso

set -u

FRONTEND_URL="${FRONTEND_URL:-https://project-qtyiz.vercel.app}"
API_URL="${API_URL:-https://api-svc-ten.vercel.app}"
TIMEOUT="${TIMEOUT:-45}"
# El health de api-svc puede tardar ~7 s contra Supabase; exigimos al menos 45 s.
HEALTH_TIMEOUT="$TIMEOUT"
case "$HEALTH_TIMEOUT" in
  ''|*[!0-9]*) HEALTH_TIMEOUT=45 ;;
  *)
    if [ "$HEALTH_TIMEOUT" -lt 45 ]; then
      HEALTH_TIMEOUT=45
    fi
    ;;
esac

usage() {
  cat <<EOF
Uso: bash scripts/prod-smoke.sh [--help]

Chequea por HTTP (solo GET/OPTIONS de lectura) la producción de CobroDetector.

Variables de entorno:
  FRONTEND_URL  URL pública del frontend (default: https://project-qtyiz.vercel.app)
  API_URL       URL pública de api-svc (default: https://api-svc-ten.vercel.app)
  TIMEOUT       Timeout por petición en segundos (default: 45; api_health usa mínimo 45)

Checks:
  1. frontend_root              GET  \${FRONTEND_URL}/            -> 200 y body con "CobroDetector"
  2. frontend_login             GET  \${FRONTEND_URL}/login       -> 200
  3. frontend_dashboard_redirect GET \${FRONTEND_URL}/dashboard   -> 307/302 con location .../login
  4. api_root                   GET  \${API_URL}/                -> 200 y body con "service":"api-svc"
  5. api_health                 GET  \${API_URL}/health          -> 200 y status == "ok"
  6. api_cors                   OPTIONS \${API_URL}/v1/keys/probe con Origin: \${FRONTEND_URL}
                                 -> access-control-allow-origin == \${FRONTEND_URL}
  7. frontend_supabase_dns     host *.supabase.co del bundle del frontend resuelve por DNS
                                 (SKIP si no hay host o no hay dig/host)

Salida: una línea por check (PASS/FAIL/SKIP + nombre + http/time + detalle) y
resumen final "N passed, M failed, K skipped".
Códigos de salida: 0 si 0 failures, 1 si hay algún FAIL, 2 si se invoca mal.
EOF
}

case "${1:-}" in
  --help|-h)
    usage
    exit 0
    ;;
  '')
    ;;
  *)
    echo "Argumento desconocido: $1" >&2
    usage >&2
    exit 2
    ;;
esac

if ! command -v curl >/dev/null 2>&1; then
  echo "ERROR: curl no está disponible" >&2
  exit 2
fi

TMPDIR_SMOKE="$(mktemp -d "${TMPDIR:-/tmp}/prod-smoke.XXXXXX")"
trap 'rm -rf "$TMPDIR_SMOKE"' EXIT

PASS_COUNT=0
FAIL_COUNT=0
SKIP_COUNT=0

HTTP_CODE="000"
HTTP_TIME="0.000"
CURL_RC=1

# request <METHOD> <URL> <timeout> <body_file> <headers_file> [extra curl args...]
request() {
  local method="$1"
  local url="$2"
  local timeout="$3"
  local body_file="$4"
  local headers_file="$5"
  shift 5
  local meta

  if meta=$(curl -sS -m "$timeout" -X "$method" -o "$body_file" -D "$headers_file" \
      -w '%{http_code} %{time_total}' "$@" "$url" 2>"$TMPDIR_SMOKE/curl.err"); then
    CURL_RC=0
  else
    CURL_RC=$?
    meta="000 0.000"
  fi
  HTTP_CODE="${meta%% *}"
  HTTP_TIME="${meta##* }"
}

# header_value <headers_file> <header_name>  (case-insensitive en el nombre)
header_value() {
  awk -v wanted="$2" '
    BEGIN { w = tolower(wanted) }
    {
      line = $0
      sub(/\r$/, "", line)
      idx = index(line, ":")
      if (idx > 0) {
        k = tolower(substr(line, 1, idx - 1))
        v = substr(line, idx + 1)
        sub(/^[ \t]+/, "", v)
        sub(/[ \t]+$/, "", v)
        if (k == w) val = v
      }
    }
    END { if (val != "") print val }
  ' "$1"
}

# json_string_field <body_file> <field>
json_string_field() {
  grep -o "\"$2\"[[:space:]]*:[[:space:]]*\"[^\"]*\"" "$1" 2>/dev/null \
    | head -n 1 \
    | sed -E "s/^\"$2\"[[:space:]]*:[[:space:]]*\"//; s/\"$//"
}

record() {
  local status="$1"
  local name="$2"
  local code="$3"
  local time="$4"
  local detail="$5"
  printf '%s %s http=%s time=%ss - %s\n' "$status" "$name" "$code" "$time" "$detail"
  case "$status" in
    PASS) PASS_COUNT=$((PASS_COUNT + 1)) ;;
    FAIL) FAIL_COUNT=$((FAIL_COUNT + 1)) ;;
    SKIP) SKIP_COUNT=$((SKIP_COUNT + 1)) ;;
  esac
}

short_body() {
  head -c 300 "$1" 2>/dev/null | tr '\n\r' '  '
}

# ---------------------------------------------------------------------------
# 1. frontend_root
# ---------------------------------------------------------------------------
BODY="$TMPDIR_SMOKE/frontend_root.body"
HDR="$TMPDIR_SMOKE/frontend_root.hdr"
request GET "$FRONTEND_URL/" "$TIMEOUT" "$BODY" "$HDR"
FRONT_CODE="$HTTP_CODE"
FRONT_TIME="$HTTP_TIME"
LOC=$(header_value "$HDR" "location")
if [ "$CURL_RC" -ne 0 ]; then
  record FAIL frontend_root "$HTTP_CODE" "$HTTP_TIME" "curl error rc=$CURL_RC: $(head -c 200 "$TMPDIR_SMOKE/curl.err" | tr '\n' ' ')"
elif printf '%s' "$LOC" | grep -q 'vercel\.com/sso-api'; then
  record FAIL frontend_root "$HTTP_CODE" "$HTTP_TIME" "protegido por Vercel Authentication (SSO); location=$LOC"
elif [ "$HTTP_CODE" != "200" ]; then
  record FAIL frontend_root "$HTTP_CODE" "$HTTP_TIME" "esperaba HTTP 200; location=${LOC:-<none>} body=$(short_body "$BODY")"
elif ! grep -q 'CobroDetector' "$BODY"; then
  record FAIL frontend_root "$HTTP_CODE" "$HTTP_TIME" "HTTP 200 pero el body no contiene CobroDetector"
else
  record PASS frontend_root "$HTTP_CODE" "$HTTP_TIME" "HTTP 200 y body contiene CobroDetector"
fi

# ---------------------------------------------------------------------------
# 2. frontend_login
# ---------------------------------------------------------------------------
BODY="$TMPDIR_SMOKE/frontend_login.body"
HDR="$TMPDIR_SMOKE/frontend_login.hdr"
request GET "$FRONTEND_URL/login" "$TIMEOUT" "$BODY" "$HDR"
LOC=$(header_value "$HDR" "location")
if [ "$CURL_RC" -ne 0 ]; then
  record FAIL frontend_login "$HTTP_CODE" "$HTTP_TIME" "curl error rc=$CURL_RC: $(head -c 200 "$TMPDIR_SMOKE/curl.err" | tr '\n' ' ')"
elif printf '%s' "$LOC" | grep -q 'vercel\.com/sso-api'; then
  record FAIL frontend_login "$HTTP_CODE" "$HTTP_TIME" "protegido por Vercel Authentication (SSO); location=$LOC"
elif [ "$HTTP_CODE" != "200" ]; then
  record FAIL frontend_login "$HTTP_CODE" "$HTTP_TIME" "esperaba HTTP 200; location=${LOC:-<none>}"
else
  record PASS frontend_login "$HTTP_CODE" "$HTTP_TIME" "HTTP 200"
fi

# ---------------------------------------------------------------------------
# 3. frontend_dashboard_redirect
# ---------------------------------------------------------------------------
BODY="$TMPDIR_SMOKE/frontend_dashboard.body"
HDR="$TMPDIR_SMOKE/frontend_dashboard.hdr"
request GET "$FRONTEND_URL/dashboard" "$TIMEOUT" "$BODY" "$HDR"
LOC=$(header_value "$HDR" "location")
if [ "$CURL_RC" -ne 0 ]; then
  record FAIL frontend_dashboard_redirect "$HTTP_CODE" "$HTTP_TIME" "curl error rc=$CURL_RC: $(head -c 200 "$TMPDIR_SMOKE/curl.err" | tr '\n' ' ')"
elif [ "$HTTP_CODE" != "307" ] && [ "$HTTP_CODE" != "302" ]; then
  record FAIL frontend_dashboard_redirect "$HTTP_CODE" "$HTTP_TIME" "esperaba 307/302; location=${LOC:-<none>}"
elif [ -z "$LOC" ]; then
  record FAIL frontend_dashboard_redirect "$HTTP_CODE" "$HTTP_TIME" "sin header location"
else
  case "$LOC" in
    */login)
      record PASS frontend_dashboard_redirect "$HTTP_CODE" "$HTTP_TIME" "location=$LOC"
      ;;
    *)
      record FAIL frontend_dashboard_redirect "$HTTP_CODE" "$HTTP_TIME" "location no termina en /login: $LOC"
      ;;
  esac
fi

# ---------------------------------------------------------------------------
# 4. api_root
# ---------------------------------------------------------------------------
BODY="$TMPDIR_SMOKE/api_root.body"
HDR="$TMPDIR_SMOKE/api_root.hdr"
request GET "$API_URL/" "$TIMEOUT" "$BODY" "$HDR"
LOC=$(header_value "$HDR" "location")
if [ "$CURL_RC" -ne 0 ]; then
  record FAIL api_root "$HTTP_CODE" "$HTTP_TIME" "curl error rc=$CURL_RC: $(head -c 200 "$TMPDIR_SMOKE/curl.err" | tr '\n' ' ')"
elif printf '%s' "$LOC" | grep -q 'vercel\.com/sso-api'; then
  record FAIL api_root "$HTTP_CODE" "$HTTP_TIME" "protegido por Vercel Authentication (SSO); location=$LOC"
elif [ "$HTTP_CODE" != "200" ]; then
  record FAIL api_root "$HTTP_CODE" "$HTTP_TIME" "esperaba HTTP 200; body=$(short_body "$BODY")"
elif ! grep -q '"service":"api-svc"' "$BODY"; then
  record FAIL api_root "$HTTP_CODE" "$HTTP_TIME" "HTTP 200 pero body no contiene \"service\":\"api-svc\"; body=$(short_body "$BODY")"
else
  record PASS api_root "$HTTP_CODE" "$HTTP_TIME" "HTTP 200 y body contiene \"service\":\"api-svc\""
fi

# ---------------------------------------------------------------------------
# 5. api_health
# ---------------------------------------------------------------------------
BODY="$TMPDIR_SMOKE/api_health.body"
HDR="$TMPDIR_SMOKE/api_health.hdr"
request GET "$API_URL/health" "$HEALTH_TIMEOUT" "$BODY" "$HDR"
HEALTH_STATUS=$(json_string_field "$BODY" "status")
if [ "$CURL_RC" -ne 0 ]; then
  record FAIL api_health "$HTTP_CODE" "$HTTP_TIME" "curl error rc=$CURL_RC (timeout=${HEALTH_TIMEOUT}s): $(head -c 200 "$TMPDIR_SMOKE/curl.err" | tr '\n' ' ')"
elif [ "$HTTP_CODE" != "200" ]; then
  record FAIL api_health "$HTTP_CODE" "$HTTP_TIME" "esperaba HTTP 200; status=${HEALTH_STATUS:-<none>} body=$(short_body "$BODY")"
elif [ "$HEALTH_STATUS" != "ok" ]; then
  record FAIL api_health "$HTTP_CODE" "$HTTP_TIME" "status=${HEALTH_STATUS:-<none>} (esperado ok); body=$(short_body "$BODY")"
else
  record PASS api_health "$HTTP_CODE" "$HTTP_TIME" "HTTP 200 y status=ok"
fi

# ---------------------------------------------------------------------------
# 6. api_cors
# ---------------------------------------------------------------------------
BODY="$TMPDIR_SMOKE/api_cors.body"
HDR="$TMPDIR_SMOKE/api_cors.hdr"
request OPTIONS "$API_URL/v1/keys/probe" "$TIMEOUT" "$BODY" "$HDR" \
  -H "Origin: $FRONTEND_URL" \
  -H "Access-Control-Request-Method: GET" \
  -H "Access-Control-Request-Headers: authorization,content-type"
ACAO=$(header_value "$HDR" "access-control-allow-origin")
if [ "$CURL_RC" -ne 0 ]; then
  record FAIL api_cors "$HTTP_CODE" "$HTTP_TIME" "curl error rc=$CURL_RC: $(head -c 200 "$TMPDIR_SMOKE/curl.err" | tr '\n' ' ')"
elif [ -z "$ACAO" ]; then
  record FAIL api_cors "$HTTP_CODE" "$HTTP_TIME" "falta header access-control-allow-origin para Origin: $FRONTEND_URL"
elif [ "$ACAO" != "$FRONTEND_URL" ]; then
  record FAIL api_cors "$HTTP_CODE" "$HTTP_TIME" "access-control-allow-origin=$ACAO (esperado $FRONTEND_URL)"
else
  record PASS api_cors "$HTTP_CODE" "$HTTP_TIME" "access-control-allow-origin=$ACAO"
fi

# ---------------------------------------------------------------------------
# 7. frontend_supabase_dns (opcional)
# ---------------------------------------------------------------------------
BODY="$TMPDIR_SMOKE/frontend_root.body"
HDR="$TMPDIR_SMOKE/frontend_root.hdr"
SUPA_URL=""
if [ -f "$BODY" ]; then
  SUPA_URL=$(cat "$HDR" "$BODY" 2>/dev/null | grep -Eo 'https://[a-z0-9-]+\.supabase\.co' | head -n 1)
fi
if [ -z "$SUPA_URL" ]; then
  record SKIP frontend_supabase_dns "$FRONT_CODE" "$FRONT_TIME" "no se encontró host https://*.supabase.co en la respuesta de $FRONTEND_URL/"
else
  SUPA_HOST="${SUPA_URL#https://}"
  if command -v dig >/dev/null 2>&1; then
    DNS_OUT=$(dig +short "$SUPA_HOST" A 2>&1)
    DNS_RC=$?
    if [ "$DNS_RC" -ne 0 ]; then
      record FAIL frontend_supabase_dns "$FRONT_CODE" "$FRONT_TIME" "host=$SUPA_HOST dig falló rc=$DNS_RC: $(printf '%s' "$DNS_OUT" | tr '\n' ' ' | head -c 200)"
    elif [ -z "$DNS_OUT" ]; then
      record FAIL frontend_supabase_dns "$FRONT_CODE" "$FRONT_TIME" "host=$SUPA_HOST no resuelve (dig +short vacío / NXDOMAIN)"
    else
      record PASS frontend_supabase_dns "$FRONT_CODE" "$FRONT_TIME" "host=$SUPA_HOST resuelve: $(printf '%s' "$DNS_OUT" | tr '\n' ' ')"
    fi
  elif command -v host >/dev/null 2>&1; then
    DNS_OUT=$(host -t A "$SUPA_HOST" 2>&1)
    DNS_RC=$?
    if [ "$DNS_RC" -ne 0 ] || printf '%s' "$DNS_OUT" | grep -qiE 'not found|NXDOMAIN|has no A record'; then
      record FAIL frontend_supabase_dns "$FRONT_CODE" "$FRONT_TIME" "host=$SUPA_HOST no resuelve: $(printf '%s' "$DNS_OUT" | tr '\n' ' ' | head -c 200)"
    else
      record PASS frontend_supabase_dns "$FRONT_CODE" "$FRONT_TIME" "host=$SUPA_HOST resuelve: $(printf '%s' "$DNS_OUT" | tr '\n' ' ' | head -c 200)"
    fi
  else
    record SKIP frontend_supabase_dns "$FRONT_CODE" "$FRONT_TIME" "host=$SUPA_HOST pero no hay dig ni host disponibles"
  fi
fi

echo ""
echo "${PASS_COUNT} passed, ${FAIL_COUNT} failed, ${SKIP_COUNT} skipped"

if [ "$FAIL_COUNT" -gt 0 ]; then
  exit 1
fi
exit 0
