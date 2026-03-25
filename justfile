build:
    node scripts/build.mjs

serve-dev:
    python3 -m http.server 8000

serve-prod: build
    python3 -m http.server 8001 --directory dist
