#!/usr/bin/env bash
# Builds the static site into _site (same steps as .github/workflows/deploy-pages.yml).
# Used by Cloudflare Pages: build command "bash scripts/build-site.sh", output dir "_site".
set -euo pipefail
(cd app && npm install --no-audit --no-fund)
rm -rf _site && mkdir -p _site
find . -maxdepth 1 -type f \( -name "*.html" -o -name "*.js" -o -name "*.png" -o -name "*.jpg" -o -name "*.jpeg" -o -name "*.svg" -o -name "*.ico" -o -name "*.webmanifest" -o -name "*.json" \) \
  ! -path "./app/*" -exec cp {} _site/ \;
node app/build-tools/build-tailwind.js --dir=_site
# Light minify/obfuscate the deployed copy (repo sources stay readable)
node app/build-tools/minify-site.js --dir=_site
if grep -l "cdn.tailwindcss.com" _site/*.html; then echo "pages still load the Tailwind CDN"; exit 1; fi
touch _site/.nojekyll
# Cloudflare: the bare domain opens the start page (html_handling "none" keeps every .html URL as is)
printf "/ /index.html 302\n" > _site/_redirects
# short download links on our own domain
printf "/download/android https://github.com/eng-bashar-asad/goldmind-downloads/releases/download/app-latest/GoldMind.apk 302\n/download/windows https://github.com/eng-bashar-asad/goldmind-downloads/releases/download/desktop-latest/CalculatorPro-Setup.exe 302\n" >> _site/_redirects
