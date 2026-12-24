#!/bin/bash
cd "$(dirname "$0")"
command -v node >/dev/null || { echo "EROARE: Node.js nu este instalat: https://nodejs.org"; exit 1; }
node online.js --local
