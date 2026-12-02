#!/bin/sh
# Builds public/app.html and public/sitio.html from src/. Run from the repo root.
set -e
cd "$(dirname "$0")/.."
H='<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="theme-color" content="#161A22"><link rel="icon" href="/img/favicon.svg"></head><body>'
F='</body></html>'
{ echo "$H"; cat src/head.html src/app-body.html; echo "$F"; } > public/app.html
{ echo "$H"; cat src/site.html; echo "$F"; } > public/sitio.html
echo "built public/app.html public/sitio.html"
