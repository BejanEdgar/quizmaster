#!/bin/bash
cd "$(dirname "$0")"
if ! command -v node &> /dev/null; then
    echo "EROARE: Node.js nu este instalat! Descarca de la: https://nodejs.org"
    exit 1
fi
node online.js --zrok
